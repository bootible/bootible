import { deckReimageMediaPlan, type MediaPlan } from "@bootible/core";
import { describe, expect, it } from "vitest";
import { type MacWriterDeps, type MacWriterJob, runMacWriterJob } from "./mac-writer-job";

const plan = (): MediaPlan => deckReimageMediaPlan({ hostname: "deck" });

function harness(over: Partial<MacWriterDeps> = {}, files: Record<string, string> = {}) {
  const fs = new Map(Object.entries(files));
  const lines: Array<{ pct: number; message: string; status: string }> = [];
  const calls: string[] = [];
  const writes: Array<{ disk: string; baseImage?: string }> = [];
  const deps: MacWriterDeps = {
    exists: (p) => fs.has(p),
    appendLine: (_p, line) => lines.push(JSON.parse(line)),
    writeFile: (p, text) => fs.set(p, text),
    download: async (url, to, onBytes) => {
      calls.push(`download ${url} -> ${to}`);
      onBytes(50, 100);
      onBytes(100, 100);
      fs.set(to, "zip");
    },
    unzipImage: async (zip, into) => {
      calls.push(`unzip ${zip} -> ${into}`);
      return `${into}/steamdeck-recovery.img`;
    },
    rename: (from, to) => calls.push(`rename ${from} -> ${to}`),
    remove: (p) => {
      calls.push(`remove ${p}`);
      fs.delete(p);
    },
    chown: (p, uid, gid) => calls.push(`chown ${p} ${uid}:${gid}`),
    tempDir: () => "/tmp/work",
    writePlanToDisk: (o) => {
      writes.push({ disk: o.disk, baseImage: o.baseImage });
      o.onProgress?.(1, 2);
      o.onProgress?.(2, 2);
      return { notWritten: [] } as never;
    },
    pid: 4242,
    ...over,
  };
  return { deps, fs, lines, calls, writes };
}

const job = (over: Partial<MacWriterJob> = {}): MacWriterJob => ({
  disk: "/dev/disk4",
  plan: plan(),
  ownerUid: 501,
  ownerGid: 20,
  progressFile: "/run/p.ndjson",
  cancelFile: "/run/c.cancel",
  lockFile: "/run/l.lock",
  eraseFromPct: 47,
  ...over,
});

describe("runMacWriterJob", () => {
  it("downloads, keeps the unzipped image for next time, then writes it", async () => {
    const h = harness();
    await runMacWriterJob(
      job({ image: { url: "https://example.test/steamos.img.zip", keepAt: "/keep/steamos.img" } }),
      h.deps,
    );
    expect(h.calls).toEqual(
      expect.arrayContaining([
        "download https://example.test/steamos.img.zip -> /keep/steamos.img.zip",
        "unzip /keep/steamos.img.zip -> /keep/steamos.img.extract",
        "rename /keep/steamos.img.extract/steamdeck-recovery.img -> /keep/steamos.img",
        "chown /keep/steamos.img 501:20",
        "remove /keep/steamos.img.extract",
      ]),
    );
    expect(h.writes).toEqual([{ disk: "/dev/disk4", baseImage: "/keep/steamos.img" }]);
    const last = h.lines.at(-1);
    expect(last).toMatchObject({ pct: 100, status: "done" });
    const pcts = h.lines.map((l) => l.pct);
    expect(pcts).toEqual([...pcts].sort((a, b) => a - b));
    expect(pcts).toContain(47);
  });

  it("writes a kept image without downloading", async () => {
    const h = harness();
    await runMacWriterJob(job({ image: { path: "/keep/steamos.img" } }), h.deps);
    expect(h.calls.some((c) => c.startsWith("download"))).toBe(false);
    expect(h.writes[0]?.baseImage).toBe("/keep/steamos.img");
  });

  it("holds its process id in the lock file while it runs, then removes it", async () => {
    let held = "";
    const h = harness({
      writePlanToDisk: () => {
        held = h.fs.get("/run/l.lock") ?? "";
        return { notWritten: [] } as never;
      },
    });
    await runMacWriterJob(job({ image: { path: "/img" } }), h.deps);
    expect(held).toBe("pid 4242\n");
    expect(h.fs.has("/run/l.lock")).toBe(false);
  });

  it("stops during the download when cancelled, before the disk is touched", async () => {
    const h = harness({
      download: async (_url, to, onBytes) => {
        h.fs.set("/run/c.cancel", "");
        onBytes(10, 100);
        h.fs.set(to, "zip");
      },
    });
    await runMacWriterJob(job({ image: { url: "https://example.test/a.img.zip" } }), h.deps);
    expect(h.writes).toEqual([]);
    expect(h.lines.at(-1)).toMatchObject({ status: "cancelled" });
  });

  it("does nothing when cancelled before it starts", async () => {
    const h = harness({}, { "/run/c.cancel": "" });
    await runMacWriterJob(job(), h.deps);
    expect(h.lines).toEqual([{ pct: 0, message: expect.any(String), status: "cancelled" }]);
    expect(h.fs.has("/run/l.lock")).toBe(false);
  });

  it("refuses a plan it can't carry out before erasing anything", async () => {
    const h = harness();
    const installer: MediaPlan = { ...plan(), windowsInstaller: { splitMb: 3800 } };
    await runMacWriterJob(job({ plan: installer }), h.deps);
    expect(h.writes).toEqual([]);
    expect(h.lines.at(-1)?.status).toBe("error");
    expect(h.lines.at(-1)?.message).toMatch(
      /^Failed: The Mac writer can't yet write .*nothing was written/,
    );
  });

  it("reports a failed write as an error", async () => {
    const h = harness({
      writePlanToDisk: () => {
        throw new Error("Nothing was written: /dev/disk0 is the startup disk.");
      },
    });
    await runMacWriterJob(job({ image: { path: "/img" } }), h.deps);
    expect(h.lines.at(-1)).toEqual({
      pct: 0,
      message: "Failed: Nothing was written: /dev/disk0 is the startup disk.",
      status: "error",
    });
  });
});
