import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Runner } from "./plan-table";
import {
  convertEsd,
  copyFolder,
  copyWindowsMedia,
  FAT32_MAX_FILE_BYTES,
  type InstallImage,
  installImageOf,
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

const files = (dir: string) =>
  readdirSync(dir, { recursive: true })
    .map((f) => String(f).split("\\").join("/"))
    .sort();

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

describe("copyWindowsMedia", () => {
  it("copies everything but install.wim, then splits it onto the stick", () => {
    const iso = isoTree("install.wim");
    const usb = mkdtempSync(join(tmpdir(), "bootible-usb-"));
    const calls: string[][] = [];
    const progress: number[] = [];
    let splitSaid = false;
    copyWindowsMedia({
      iso,
      usb,
      image: { kind: "wim", path: join(iso, "sources", "install.wim"), size: 5 },
      splitMb: 3800,
      wimlib: "/app/wimlib-imagex",
      run: (cmd, args) => {
        calls.push([cmd, ...args]);
        return "";
      },
      onCopy: (done, total) => progress.push(done / total),
      onSplit: () => {
        splitSaid = true;
      },
    });
    expect(files(usb)).toEqual([
      "efi",
      "efi/boot",
      "efi/boot/bootx64.efi",
      "setup.exe",
      "sources",
      "sources/boot.wim",
    ]);
    expect(calls).toEqual([
      [
        "/app/wimlib-imagex",
        "split",
        join(iso, "sources", "install.wim"),
        join(usb, "sources", "install.swm"),
        "3800",
      ],
    ]);
    expect(splitSaid).toBe(true);
    expect(progress.at(-1)).toBe(1);
  });

  it("copies a small install.esd as it is, with nothing to split", () => {
    const iso = isoTree("install.esd");
    const usb = mkdtempSync(join(tmpdir(), "bootible-usb-"));
    const calls: string[][] = [];
    copyWindowsMedia({
      iso,
      usb,
      image: { kind: "esd-copy", path: join(iso, "sources", "install.esd"), size: 5 },
      splitMb: 3800,
      wimlib: "wimlib-imagex",
      run: (cmd, args) => {
        calls.push([cmd, ...args]);
        return "";
      },
    });
    expect(files(usb)).toContain("sources/install.esd");
    expect(calls).toEqual([]);
  });

  it("leaves a converted install.esd behind and splits the .wim made from it", () => {
    const iso = isoTree("install.esd");
    const usb = mkdtempSync(join(tmpdir(), "bootible-usb-"));
    const calls: string[][] = [];
    copyWindowsMedia({
      iso,
      usb,
      image: { kind: "esd-convert", path: join(iso, "sources", "install.esd"), size: 5 * GiB },
      convertedWim: "/tmp/work/install.wim",
      splitMb: 3800,
      wimlib: "wimlib-imagex",
      run: (cmd, args) => {
        calls.push([cmd, ...args]);
        return "";
      },
    });
    expect(files(usb)).not.toContain("sources/install.esd");
    expect(calls[0]?.slice(1, 3)).toEqual(["split", "/tmp/work/install.wim"]);
  });

  it("says the split failed, with wimlib's own last line", () => {
    const iso = isoTree("install.wim");
    const usb = mkdtempSync(join(tmpdir(), "bootible-usb-"));
    const failing: Runner = () => {
      throw Object.assign(new Error("Command failed"), {
        stderr: "Writing data\nERROR: Write error: No space left on device\n",
      });
    };
    expect(() =>
      copyWindowsMedia({
        iso,
        usb,
        image: { kind: "wim", path: join(iso, "sources", "install.wim"), size: 5 },
        splitMb: 3800,
        wimlib: "wimlib-imagex",
        run: failing,
      }),
    ).toThrow(
      "Splitting the Windows image onto the USB drive failed: ERROR: Write error: No space left on device",
    );
  });
});

describe("convertEsd", () => {
  const esd: InstallImage = {
    kind: "esd-convert",
    path: "/iso/sources/install.esd",
    size: 5 * GiB,
  };

  it("exports every edition, in order, into a non-solid .wim", () => {
    const calls: string[][] = [];
    const wim = convertEsd(
      esd,
      "/tmp/work",
      "wimlib-imagex",
      (cmd, args) => {
        calls.push([cmd, ...args]);
        return "";
      },
      () => 20 * GiB,
    );
    expect(wim).toBe(join("/tmp/work", "install.wim"));
    expect(calls).toEqual([["wimlib-imagex", "export", esd.path, "all", wim, "--compress=LZX"]]);
  });

  it("refuses before starting when there isn't room for the .wim", () => {
    let ran = false;
    expect(() =>
      convertEsd(
        esd,
        "/tmp/work",
        "wimlib-imagex",
        () => {
          ran = true;
          return "";
        },
        () => 6 * GiB,
      ),
    ).toThrow("Not enough free space on this Mac to prepare this ISO: 10 GB needed, 6 GB free");
    expect(ran).toBe(false);
  });
});

describe("copyFolder", () => {
  it("copies a folder's files, keeping the folders under it", () => {
    const from = mkdtempSync(join(tmpdir(), "bootible-drv-"));
    mkdirSync(join(from, "x64"));
    writeFileSync(join(from, "mtkwl.inf"), "inf");
    writeFileSync(join(from, "x64", "mtkwl.sys"), "sys");
    const into = join(mkdtempSync(join(tmpdir(), "bootible-usb-")), "$WinPEDriver$", "WiFi");
    copyFolder(from, into);
    expect(files(into)).toEqual(["mtkwl.inf", "x64", "x64/mtkwl.sys"]);
  });
});
