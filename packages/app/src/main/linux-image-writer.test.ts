import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allyExecutor,
  allyUsbMediaPlan,
  deckReimageMediaPlan,
  type MediaPlan,
  readGptHeader,
} from "@bootible/core";
import { afterEach, describe, expect, it } from "vitest";
import { type Runner, writePlanToImage } from "./linux-image-writer";

const MiB = 1024 * 1024;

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

/** Every folder a test makes. A stick image takes its full size on Windows, so each goes after its test. */
const made: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "img-"));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function image(bytes: number): string {
  const path = join(tempDir(), "stick.img");
  writeFileSync(path, "");
  truncateSync(path, bytes);
  return path;
}

/** The BOOTIBLE entry the image's GPT holds: its first and last sector and its name. */
function bootibleEntry(path: string) {
  const disk = readFileSync(path);
  const header = readGptHeader(disk.subarray(512, 1024));
  const at = Number(header.entriesLba) * 512;
  const v = new DataView(disk.buffer, disk.byteOffset + at);
  return {
    first: Number(v.getBigUint64(32, true)),
    last: Number(v.getBigUint64(40, true)),
    name: new TextDecoder("utf-16le").decode(disk.subarray(at + 56, at + 128)).replace(/\0+$/, ""),
  };
}

/** Records each command, answers sgdisk --print with one partition and losetup with a loop device. */
function fakeRunner(calls: string[][], mounted: string[]): Runner {
  return (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "sgdisk" && args[0] === "--print") {
      return "Number  Start (sector)    End (sector)  Size       Code  Name\n   1            2048          131071   63.0 MiB    0700  BOOTIBLE\n";
    }
    if (cmd === "losetup" && args[0] === "--find") return "/dev/loop7\n";
    if (cmd === "mount") mounted.push(args.at(-1) ?? "");
    return "";
  };
}

describe("writePlanToImage", () => {
  it("refuses anything that is not an image file", () => {
    const dir = tempDir();
    expect(() => writePlanToImage({ plan: allyPlan(), image: dir, run: () => "" })).toThrow(
      /not an image file/,
    );
  });

  it("refuses a plan with a base image when it is not given one", () => {
    expect(() =>
      writePlanToImage({ plan: deckReimageMediaPlan({}), image: image(MiB), run: () => "" }),
    ).toThrow(/needs its base image/);
  });

  it("makes the table, file system and label the plan names, then copies its files", () => {
    const calls: string[][] = [];
    const mounted: string[] = [];
    const plan = { ...allyPlan(), files: [{ path: "a/b.txt", content: "hello" }] };
    const stick = image(256 * MiB);
    const report = writePlanToImage({ plan, image: stick, run: fakeRunner(calls, mounted) });
    expect(bootibleEntry(stick)).toEqual({ first: 2048, last: 256 * 2048 - 34, name: "BOOTIBLE" });
    expect(calls).toContainEqual(["mkfs.vfat", "-F", "32", "-n", "BOOTIBLE", "/dev/loop7p1"]);
    expect(calls.at(-1)).toEqual(["losetup", "--detach", "/dev/loop7"]);
    expect(report.partition).toEqual({ index: 1, firstLba: 2048, lastLba: 256 * 2048 - 34 });
    expect(report.notWritten).toEqual(["the Windows installer files", "the WiFi driver"]);
    expect(mounted).toHaveLength(1);
  });

  it("caps the partition at the plan's size only when the stick is larger", () => {
    const sectors = (bytes: number) => {
      const plan = {
        ...allyPlan(),
        files: [],
        partition: { ...allyPlan().partition, maxBytes: 80 * MiB },
      };
      const stick = image(bytes);
      writePlanToImage({ plan, image: stick, run: fakeRunner([], []) });
      const entry = bootibleEntry(stick);
      return entry.last - entry.first + 1;
    };
    expect(sectors(256 * MiB)).toBe(80 * 2048);
    expect(sectors(72 * MiB)).toBe(72 * 2048 - 34 - 2048 + 1);
  });

  it("formats exFAT with mkfs.exfat and leaves the table alone for a setup-only stick", () => {
    const calls: string[][] = [];
    const plan: MediaPlan = {
      ...deckReimageMediaPlan({}),
      media: "deck-provision-usb",
      base: null,
      table: "keep",
      files: [],
    };
    writePlanToImage({ plan, image: image(64 * MiB), run: fakeRunner(calls, []) });
    expect(calls.some((c) => c[1] === "--clear")).toBe(false);
    expect(calls).toContainEqual(["mkfs.exfat", "-L", "BOOTIBLE", "/dev/loop7p1"]);
  });

  it("detaches the loop device and removes its mount folder when a step fails", () => {
    const calls: string[][] = [];
    const base = fakeRunner(calls, []);
    const before = readdirSync(tmpdir()).filter((n) => n.startsWith("bootible-mnt-")).length;
    const failing: Runner = (cmd, args, privileged) => {
      if (cmd.startsWith("mkfs")) throw new Error("mkfs failed");
      return base(cmd, args, privileged);
    };
    expect(() =>
      writePlanToImage({
        plan: { ...allyPlan(), files: [] },
        image: image(96 * MiB),
        run: failing,
      }),
    ).toThrow(/mkfs failed/);
    expect(calls.at(-1)).toEqual(["losetup", "--detach", "/dev/loop7"]);
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith("bootible-mnt-")).length).toBe(before);
  });
});
