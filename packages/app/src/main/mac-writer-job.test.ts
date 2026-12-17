import {
  allyExecutor,
  allyUsbMediaPlan,
  deckReimageMediaPlan,
  type MediaPlan,
} from "@bootible/core";
import { describe, expect, it } from "vitest";
import {
  type MacWriterDeps,
  type MacWriterJob,
  READY_TO_WRITE,
  runMacWriterJob,
  type WindowsMediaDeps,
} from "./mac-writer-job";
import type { ExtraContents } from "./plan-table";
import type { VolumeDir } from "./volume-files";
import type { InstallImage } from "./windows-media";
import { WriteCancelled } from "./writer-monitor";

const GiB = 1024 ** 3;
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
      onBytes(GiB, 2 * GiB);
      onBytes(2 * GiB, 2 * GiB);
      fs.set(to, "zip");
    },
    unzipImage: async (zip, into, onBytes) => {
      calls.push(`unzip ${zip} -> ${into}`);
      onBytes(4 * GiB, 8 * GiB);
      onBytes(8 * GiB, 8 * GiB);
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
    // Every long step counts up in GB, so none looks stuck.
    expect(h.lines.map((l) => l.message)).toEqual(
      expect.arrayContaining([
        "Downloading the image: 1.0 of 2.0 GB",
        "Unzipping the image: 4.0 of 8.0 GB",
        expect.stringMatching(/^Writing SteamOS to the USB drive: .+ of .+ GB$/),
      ]),
    );
  });

  describe("waiting to ask for the password", () => {
    const waiting = { pct: 46, message: READY_TO_WRITE, status: "waiting" };

    it("writes nothing until the person says to go on", async () => {
      let looks = 0;
      const h = harness({
        asksBeforeErasing: true,
        pause: async () => {
          expect(h.writes).toEqual([]);
          looks++;
          if (looks === 3) h.fs.set("/run/g.go", "");
        },
      });
      await runMacWriterJob(job({ image: { path: "/img" }, goFile: "/run/g.go" }), h.deps);
      expect(looks).toBe(3);
      expect(h.lines).toContainEqual(waiting);
      expect(h.writes).toHaveLength(1);
      expect(h.fs.has("/run/g.go")).toBe(false);
      expect(h.lines.at(-1)?.status).toBe("done");
    });

    it("stops without asking when cancelled there", async () => {
      const h = harness({
        pause: async () => {
          h.fs.set("/run/c.cancel", "");
        },
      });
      await runMacWriterJob(job({ image: { path: "/img" }, goFile: "/run/g.go" }), h.deps);
      expect(h.writes).toEqual([]);
      expect(h.lines.at(-1)?.status).toBe("cancelled");
    });
  });

  it("shows the check after writing, and is done only once it has passed", async () => {
    const h = harness({
      writePlanToDisk: (o) => {
        o.onProgress?.(2, 2);
        for (const done of [0, 1, 2, 3, 4]) o.onCheck?.(done, 4);
        return { notWritten: [] } as never;
      },
    });
    await runMacWriterJob(job({ image: { path: "/keep/steamos.img" } }), h.deps);
    const checks = h.lines.filter((l) => /Checking the USB drive/.test(l.message));
    expect(checks.map((l) => l.message)).toEqual(
      [0, 25, 50, 75, 100].map((n) => `Checking the USB drive: ${n}%`),
    );
    expect(checks.map((l) => l.pct)).toEqual([95, 96, 97, 98, 99]);
    expect(h.lines.at(-1)).toMatchObject({ pct: 100, status: "done" });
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

  const UNFINISHED =
    "Cancelled. The USB drive was erased and is not finished, so write it again before you use it.";

  it.each([
    "onProgress",
    "onFiles",
    "onCheck",
  ] as const)("stops part-way through the write when cancelled, seen by %s", async (step) => {
    let finished = false;
    const h = harness({
      writePlanToDisk: (o) => {
        h.fs.set("/run/c.cancel", "");
        o[step]?.(1, 2);
        finished = true;
        return { notWritten: [] } as never;
      },
    });
    await runMacWriterJob(job({ image: { path: "/img" } }), h.deps);
    expect(finished).toBe(false);
    expect(h.lines.at(-1)).toEqual({ pct: 0, message: UNFINISHED, status: "cancelled" });
    expect(h.fs.has("/run/l.lock")).toBe(false);
  });

  it("says the drive is untouched when the writer stopped before erasing it", async () => {
    const h = harness({
      writePlanToDisk: () => {
        throw new WriteCancelled(false);
      },
    });
    await runMacWriterJob(job({ image: { path: "/img" } }), h.deps);
    expect(h.lines.at(-1)).toEqual({
      pct: 0,
      message: "Cancelled. Nothing on the USB drive was changed.",
      status: "cancelled",
    });
  });

  it("leaves saying it is erasing to a writer that asks for the password first", async () => {
    const h = harness({
      asksBeforeErasing: true,
      writePlanToDisk: () => ({ notWritten: [] }) as never,
    });
    await runMacWriterJob(job({ image: { path: "/img" } }), h.deps);
    expect(h.lines.some((l) => l.message === "Erasing the USB drive")).toBe(false);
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

const allyPlan = (): MediaPlan =>
  allyUsbMediaPlan(
    {
      device: { id: "rog-ally", name: "ROG Ally", provisioning_models: ["on-device"] },
      config: { schema: 2, device: "rog-ally", groups: ["system"] },
      account: { mode: "microsoft" },
      edition: "Windows 11 Home",
    },
    allyExecutor,
  );

/** The Windows steps, faked, recording what they were asked to do. */
function windowsHarness(
  over: Partial<WindowsMediaDeps> = {},
  image: InstallImage = { kind: "wim", path: "/mnt/iso/sources/install.wim", size: 6e9 },
) {
  const steps: string[] = [];
  const deps: WindowsMediaDeps = {
    isoLink: async (choice) => {
      steps.push(`link ${choice.lang} ${choice.arch}`);
      return "https://software.download.example/win.iso";
    },
    attach: async (iso) => {
      steps.push(`attach ${iso}`);
      return { mountPoint: "/mnt/iso", detach: () => steps.push("detach") };
    },
    installImage: (sources) => {
      steps.push(`image ${sources}`);
      return image;
    },
    convertEsd: async (_image, dir, _wimlib, onPercent) => {
      steps.push(`convert into ${dir}`);
      onPercent(40);
      return `${dir}/install.wim`;
    },
    driverUrl: async (query) => {
      steps.push(`driver ${query}`);
      return "https://catalog.example/driver.cab";
    },
    unpackCab: async (cab, into) => {
      steps.push(`unpack ${cab} -> ${into}`);
    },
    stageMedia: async (o) => {
      steps.push(
        `stage ${o.iso} split ${o.convertedWim ?? o.image.path} ${o.splitMb} -> ${o.into}`,
      );
      o.onSplit?.(0, 6 * GiB);
      o.onSplit?.(3 * GiB, 6 * GiB);
      o.onSplit?.(6 * GiB, 6 * GiB);
      return { kind: "dir", name: "", entries: [] };
    },
    folder: (path) => {
      steps.push(`driver ${path}`);
      return {
        kind: "dir",
        name: "",
        entries: [{ kind: "file", name: "a.inf", size: 1, source: `${path}/a.inf` }],
      };
    },
    ...over,
  };
  return { deps, steps };
}

/** writePlanToDisk, faked: records what it was given to put on the stick, and copies it. */
function filling(
  fills: ExtraContents[],
  trees: VolumeDir[] = [],
): MacWriterDeps["writePlanToDisk"] {
  return (o) => {
    fills.push(o.extra?.contents ?? {});
    if (o.extra) trees.push(o.extra.root);
    o.onFiles?.(1, 2);
    o.onFiles?.(2, 2);
    return { notWritten: [] } as never;
  };
}

const windows = (over: Partial<NonNullable<MacWriterJob["windows"]>> = {}) => ({
  iso: {
    choice: { rel: "Latest", ed: "Home/Pro", lang: "English (United Kingdom)", arch: "x64" },
    keepAt: "/keep/win11.iso",
  },
  driver: { query: "MediaTek Wi-Fi 6E MT7922" },
  wimlib: "/app/wimlib/wimlib-imagex",
  ...over,
});

describe("runMacWriterJob with the Windows installer", () => {
  it("downloads Microsoft's ISO to where it's kept, splits it and adds the driver, then erases and copies", async () => {
    const w = windowsHarness();
    const fills: ExtraContents[] = [];
    const trees: VolumeDir[] = [];
    const h = harness({ windows: w.deps, writePlanToDisk: filling(fills, trees) });
    await runMacWriterJob(job({ plan: allyPlan(), eraseFromPct: 50, windows: windows() }), h.deps);

    expect(h.calls).toEqual(
      expect.arrayContaining([
        "download https://software.download.example/win.iso -> /keep/win11.iso.part",
        "rename /keep/win11.iso.part -> /keep/win11.iso",
        "chown /keep/win11.iso 501:20",
        "download https://catalog.example/driver.cab -> /tmp/work/driver.cab",
      ]),
    );
    expect(w.steps).toEqual([
      "link English (United Kingdom) x64",
      "attach /keep/win11.iso",
      "image /mnt/iso/sources",
      "driver MediaTek Wi-Fi 6E MT7922",
      "unpack /tmp/work/driver.cab -> /tmp/work/driver",
      "stage /mnt/iso split /mnt/iso/sources/install.wim 3800 -> /tmp/work",
      "driver /tmp/work/driver",
      "detach",
    ]);
    expect(fills).toEqual([{ windowsInstaller: true, wifiDriver: true }]);
    expect(trees[0]?.entries).toEqual([
      {
        kind: "dir",
        name: "$WinPEDriver$",
        entries: [
          {
            kind: "dir",
            name: "WiFi",
            entries: [{ kind: "file", name: "a.inf", size: 1, source: "/tmp/work/driver/a.inf" }],
          },
        ],
      },
    ]);
    const pcts = h.lines.map((l) => l.pct);
    expect(pcts).toEqual([...pcts].sort((a, b) => a - b));
    const at = (pattern: RegExp) => h.lines.findIndex((l) => pattern.test(l.message));
    expect(at(/Splitting the Windows image/)).toBeLessThan(at(/Erasing/));
    expect(h.lines.map((l) => l.message)).toContain(
      "Splitting the Windows image so it fits on the USB drive: 3.0 of 6.0 GB",
    );
    expect(h.lines.find((l) => l.pct === 50)?.message).toMatch(/Erasing/);
    expect(h.lines.find((l) => l.pct === 95)?.message).toMatch(/Copying Windows media/);
    expect(h.lines.at(-1)).toMatchObject({ pct: 100, status: "done" });
  });

  it("writes without the driver when the catalog has none, and says so", async () => {
    const w = windowsHarness({
      driverUrl: async () => {
        throw new Error("no catalog result parsed");
      },
    });
    const fills: ExtraContents[] = [];
    const h = harness({ windows: w.deps, writePlanToDisk: filling(fills) });
    await runMacWriterJob(
      job({ plan: allyPlan(), windows: windows({ iso: { path: "/isos/win.iso" } }) }),
      h.deps,
    );
    expect(w.steps[0]).toBe("attach /isos/win.iso");
    expect(fills).toEqual([{ windowsInstaller: true, wifiDriver: false }]);
    expect(h.lines.map((l) => l.message)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^WiFi driver not fetched.*no catalog result parsed/),
        expect.stringMatching(/^Skipping the WiFi driver/),
      ]),
    );
    expect(h.lines.at(-1)?.status).toBe("done");
  });

  it("converts a large install.esd before erasing the stick", async () => {
    const w = windowsHarness(
      {},
      { kind: "esd-convert", path: "/mnt/iso/sources/install.esd", size: 5e9 },
    );
    const fills: ExtraContents[] = [];
    const h = harness({ windows: w.deps, writePlanToDisk: filling(fills) });
    await runMacWriterJob(
      job({ plan: allyPlan(), windows: windows({ iso: { path: "/isos/win.iso" } }) }),
      h.deps,
    );
    expect(w.steps.indexOf("convert into /tmp/work")).toBeLessThan(
      w.steps.findIndex((s) => s.startsWith("stage")),
    );
    expect(w.steps).toContain("stage /mnt/iso split /tmp/work/install.wim 3800 -> /tmp/work");
    expect(h.lines.map((l) => l.message)).toContain(
      "Converting the Windows image so it fits on the USB drive: 40%",
    );
  });

  it("detaches the ISO when the write fails", async () => {
    const w = windowsHarness();
    const h = harness({
      windows: w.deps,
      writePlanToDisk: () => {
        throw new Error("Nothing was written: /dev/disk0 is the startup disk.");
      },
    });
    await runMacWriterJob(
      job({ plan: allyPlan(), windows: windows({ iso: { path: "/isos/win.iso" } }) }),
      h.deps,
    );
    expect(w.steps.at(-1)).toBe("detach");
    expect(h.lines.at(-1)?.status).toBe("error");
  });

  it("refuses an ISO that isn't a Windows installer before erasing, and detaches it", async () => {
    const w = windowsHarness({
      installImage: () => {
        throw new Error("This file is not a Windows install ISO.");
      },
    });
    const h = harness({ windows: w.deps });
    await runMacWriterJob(
      job({ plan: allyPlan(), windows: windows({ iso: { path: "/isos/other.iso" } }) }),
      h.deps,
    );
    expect(h.writes).toEqual([]);
    expect(w.steps.at(-1)).toBe("detach");
    expect(h.lines.at(-1)).toMatchObject({
      status: "error",
      message: "Failed: This file is not a Windows install ISO.",
    });
  });

  it("stops during the ISO download when cancelled, and drops the part downloaded", async () => {
    const w = windowsHarness();
    const h = harness({
      windows: w.deps,
      download: async (_url, to, onBytes) => {
        h.fs.set(to, "part");
        h.fs.set("/run/c.cancel", "");
        onBytes(10, 100);
      },
    });
    await runMacWriterJob(job({ plan: allyPlan(), windows: windows() }), h.deps);
    expect(h.writes).toEqual([]);
    expect(h.fs.has("/keep/win11.iso.part")).toBe(false);
    expect(h.lines.at(-1)?.status).toBe("cancelled");
  });

  it("explains a refused download link as it does on Windows", async () => {
    const w = windowsHarness({
      isoLink: async () => {
        throw new Error("Couldn't get a download link from Microsoft: Sentinel rejected it");
      },
    });
    const h = harness({ windows: w.deps });
    await runMacWriterJob(job({ plan: allyPlan(), windows: windows() }), h.deps);
    expect(h.lines.at(-1)?.message).toBe(
      "Failed: Couldn't get a download link from Microsoft: Sentinel rejected it",
    );
  });
});
