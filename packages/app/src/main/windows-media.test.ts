import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { LongRunner } from "./long-command";
import type { VolumeDir } from "./volume-files";
import {
  convertEsd,
  FAT32_MAX_FILE_BYTES,
  type InstallImage,
  installImageOf,
  stageWindowsMedia,
} from "./windows-media";

const GiB = 1024 ** 3;

/** A Windows ISO's layout, small. */
function isoTree(image: "install.wim" | "install.esd"): string {
  const iso = mkdtempSync(join(tmpdir(), "bootible-iso-"));
  mkdirSync(join(iso, "sources"), { recursive: true });
  mkdirSync(join(iso, "efi", "boot"), { recursive: true });
  writeFileSync(join(iso, "setup.exe"), "setup");
  writeFileSync(join(iso, "sources", "boot.wim"), "boot");
  writeFileSync(join(iso, "sources", image), "image");
  writeFileSync(join(iso, "efi", "boot", "bootx64.efi"), "efi");
  return iso;
}

describe("installImageOf", () => {
  const sizes = (map: Record<string, number>) => (p: string) =>
    map[p.split("\\").join("/").split("/").pop() ?? ""];

  it("splits a .wim, copies a small .esd and converts a large one", () => {
    expect(installImageOf("/iso/sources", sizes({ "install.wim": 6 * GiB }))).toMatchObject({
      kind: "wim",
      size: 6 * GiB,
    });
    expect(installImageOf("/iso/sources", sizes({ "install.esd": 3 * GiB }))).toMatchObject({
      kind: "esd-copy",
    });
    expect(
      installImageOf("/iso/sources", sizes({ "install.esd": FAT32_MAX_FILE_BYTES + 1 })),
    ).toMatchObject({ kind: "esd-convert" });
  });

  it("refuses an ISO that isn't a Windows installer", () => {
    expect(() => installImageOf("/iso/sources", () => undefined)).toThrow(
      /not a Windows install ISO/,
    );
  });
});

/** Every file in a staged tree, by its path. */
function treeFiles(dir: VolumeDir, prefix = ""): string[] {
  return dir.entries.flatMap((e) =>
    e.kind === "dir" ? treeFiles(e, `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}

describe("stageWindowsMedia", () => {
  /** wimlib, faked: records the call and writes the parts it would make. */
  const wimlib =
    (calls: string[][]): LongRunner =>
    async (cmd, args, onTick) => {
      calls.push([cmd, ...args]);
      const into = String(args[2]).replace(/install\.swm$/, "");
      writeFileSync(join(into, "install.swm"), "part1");
      writeFileSync(join(into, "install2.swm"), "part2");
      onTick?.("");
    };
  const room = () => 100 * GiB;

  it("takes the ISO's files where they are, all but install.wim, and splits it into parts", async () => {
    const iso = isoTree("install.wim");
    const into = mkdtempSync(join(tmpdir(), "bootible-swm-"));
    const calls: string[][] = [];
    const split: number[][] = [];
    const tree = await stageWindowsMedia({
      iso,
      image: { kind: "wim", path: join(iso, "sources", "install.wim"), size: 20 },
      splitMb: 3800,
      wimlib: "/app/wimlib-imagex",
      run: wimlib(calls),
      into,
      freeBytes: room,
      onSplit: (done, total) => split.push([done, total]),
    });
    expect(treeFiles(tree).sort()).toEqual([
      "efi/boot/bootx64.efi",
      "setup.exe",
      "sources/boot.wim",
      "sources/install.swm",
      "sources/install2.swm",
    ]);
    expect(calls).toEqual([
      [
        "/app/wimlib-imagex",
        "split",
        join(iso, "sources", "install.wim"),
        join(into, "install.swm"),
        "3800",
      ],
    ]);
    // How much of the image is in parts so far, for the progress line.
    expect(split).toEqual([
      [0, 20],
      [10, 20],
    ]);
  });

  it("keeps a small install.esd as it is, with nothing to split", async () => {
    const iso = isoTree("install.esd");
    const calls: string[][] = [];
    const tree = await stageWindowsMedia({
      iso,
      image: { kind: "esd-copy", path: join(iso, "sources", "install.esd"), size: 5 },
      splitMb: 3800,
      wimlib: "wimlib-imagex",
      run: wimlib(calls),
      into: mkdtempSync(join(tmpdir(), "bootible-swm-")),
      freeBytes: room,
    });
    expect(treeFiles(tree)).toContain("sources/install.esd");
    expect(calls).toEqual([]);
  });

  it("leaves a converted install.esd behind and splits the .wim made from it", async () => {
    const iso = isoTree("install.esd");
    const work = mkdtempSync(join(tmpdir(), "bootible-work-"));
    writeFileSync(join(work, "install.wim"), "converted");
    const calls: string[][] = [];
    const tree = await stageWindowsMedia({
      iso,
      image: { kind: "esd-convert", path: join(iso, "sources", "install.esd"), size: 5 * GiB },
      convertedWim: join(work, "install.wim"),
      splitMb: 3800,
      wimlib: "wimlib-imagex",
      run: wimlib(calls),
      into: mkdtempSync(join(tmpdir(), "bootible-swm-")),
      freeBytes: room,
    });
    expect(treeFiles(tree)).not.toContain("sources/install.esd");
    expect(calls[0]?.slice(1, 3)).toEqual(["split", join(work, "install.wim")]);
  });

  it("refuses before splitting when this computer hasn't room for the parts", async () => {
    const iso = isoTree("install.wim");
    const calls: string[][] = [];
    await expect(
      stageWindowsMedia({
        iso,
        image: { kind: "wim", path: join(iso, "sources", "install.wim"), size: 6 * GiB },
        splitMb: 3800,
        wimlib: "wimlib-imagex",
        run: wimlib(calls),
        into: mkdtempSync(join(tmpdir(), "bootible-swm-")),
        freeBytes: () => 2 * GiB,
      }),
    ).rejects.toThrow(
      /Not enough free space on this computer to split the Windows image: 6 GB needed, 2 GB free/,
    );
    expect(calls).toEqual([]);
  });

  it("says the split failed, with wimlib's own last line", async () => {
    const iso = isoTree("install.wim");
    const failing: LongRunner = async () => {
      throw Object.assign(new Error("Command failed"), {
        stderr: "Writing data\nERROR: Write error: No space left on device\n",
      });
    };
    await expect(
      stageWindowsMedia({
        iso,
        image: { kind: "wim", path: join(iso, "sources", "install.wim"), size: 5 },
        splitMb: 3800,
        wimlib: "wimlib-imagex",
        run: failing,
        into: mkdtempSync(join(tmpdir(), "bootible-swm-")),
        freeBytes: room,
      }),
    ).rejects.toThrow(
      "Splitting the Windows image failed: ERROR: Write error: No space left on device",
    );
  });
});

describe("convertEsd", () => {
  const esd: InstallImage = {
    kind: "esd-convert",
    path: "/iso/sources/install.esd",
    size: 5 * GiB,
  };

  it("exports every edition, in order, into a non-solid .wim, and says how far it is", async () => {
    const calls: string[][] = [];
    const percents: number[] = [];
    const wim = await convertEsd(
      esd,
      "/tmp/work",
      "wimlib-imagex",
      async (cmd, args, onTick) => {
        calls.push([cmd, ...args]);
        onTick?.("Using LZX compression");
        onTick?.(
          "Archiving file data: 10 MiB of 100 MiB (10%) done\rArchiving file data: 21 MiB of 100 MiB (21%) done",
        );
      },
      { freeBytes: () => 20 * GiB, onPercent: (p) => percents.push(p) },
    );
    expect(percents).toEqual([21]);
    expect(wim).toBe(join("/tmp/work", "install.wim"));
    expect(calls).toEqual([["wimlib-imagex", "export", esd.path, "all", wim, "--compress=LZX"]]);
  });

  it("refuses before starting when there isn't room for the .wim", async () => {
    let ran = false;
    await expect(
      convertEsd(
        esd,
        "/tmp/work",
        "wimlib-imagex",
        async () => {
          ran = true;
        },
        { freeBytes: () => 6 * GiB },
      ),
    ).rejects.toThrow(
      "Not enough free space on this Mac to prepare this ISO: 10 GB needed, 6 GB free",
    );
    expect(ran).toBe(false);
  });
});
