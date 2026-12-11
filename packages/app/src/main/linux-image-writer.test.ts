import { mkdtempSync, readdirSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allyExecutor,
  allyUsbMediaPlan,
  deckReimageMediaPlan,
  type MediaPlan,
} from "@bootible/core";
import { describe, expect, it } from "vitest";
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

function image(bytes: number): string {
  const path = join(mkdtempSync(join(tmpdir(), "img-")), "stick.img");
  writeFileSync(path, "");
  truncateSync(path, bytes);
  return path;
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
    const dir = mkdtempSync(join(tmpdir(), "img-"));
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
    const report = writePlanToImage({
      plan,
      image: image(256 * MiB),
      run: fakeRunner(calls, mounted),
    });
    const sgdisk = calls.find((c) => c[0] === "sgdisk" && c[1] === "--clear");
    expect(sgdisk).toContain("--typecode=1:0700");
    expect(sgdisk).toContain("--change-name=1:BOOTIBLE");
    expect(calls).toContainEqual(["mkfs.vfat", "-F", "32", "-n", "BOOTIBLE", "/dev/loop7p1"]);
    expect(calls.at(-1)).toEqual(["losetup", "--detach", "/dev/loop7"]);
    expect(report.partition).toEqual({ index: 1, firstLba: 2048, lastLba: 131071 });
    expect(report.notWritten).toEqual(["the Windows installer files", "the WiFi driver"]);
    expect(mounted).toHaveLength(1);
  });

  it("caps the partition at the plan's size only when the stick is larger", () => {
    const capped = (bytes: number) => {
      const calls: string[][] = [];
      const plan = {
        ...allyPlan(),
        files: [],
        partition: { ...allyPlan().partition, maxBytes: 64 * MiB },
      };
      writePlanToImage({ plan, image: image(bytes), run: fakeRunner(calls, []) });
      return calls.find((c) => c[1] === "--clear")?.find((a) => a.startsWith("--new="));
    };
    expect(capped(256 * MiB)).toBe("--new=1:0:+65536K");
    expect(capped(32 * MiB)).toBe("--new=1:0:0");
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
        image: image(64 * MiB),
        run: failing,
      }),
    ).toThrow(/mkfs failed/);
    expect(calls.at(-1)).toEqual(["losetup", "--detach", "/dev/loop7"]);
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith("bootible-mnt-")).length).toBe(before);
  });
});
