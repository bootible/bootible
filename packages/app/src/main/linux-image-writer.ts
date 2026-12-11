/**
 * The Linux writer, for image files: carries out a media plan
 * (packages/core/src/media-plan.ts) on an image file with loop devices.
 *
 * L1 in CI writes every stick with it, so the layout CI checks is the one the
 * plans give. It decides nothing about the layout itself. Roadmap stage 3 extends
 * it to real block devices as the shipped Linux writer; until then it refuses
 * anything that is not a regular file.
 *
 * Needs util-linux (losetup, mount), gdisk (sgdisk), dosfstools and exfatprogs.
 * Runs the privileged steps through sudo unless it is already root. No Electron:
 * L1 runs it under tsx.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  type BundleFile,
  gptEntrySectors,
  type MediaPlan,
  planGptRelocation,
} from "@bootible/core";

export type Runner = (cmd: string, args: string[], privileged?: boolean) => string;

export const runCommand: Runner = (cmd, args, privileged = false) => {
  const sudo = privileged && process.getuid?.() !== 0;
  return execFileSync(sudo ? "sudo" : cmd, sudo ? [cmd, ...args] : args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
};

export interface ImageWriteOptions {
  plan: MediaPlan;
  /** The image file to write. It must exist and be the size of the stick. */
  image: string;
  /** The base image the plan writes raw first (the SteamOS recovery image). */
  baseImage?: string;
  run?: Runner;
}

export interface ImageWriteReport {
  /** The BOOTIBLE partition: its number in the table and its sectors. */
  partition: { index: number; firstLba: number; lastLba: number };
  /** Contents the plan names that this writer did not write, in words. */
  notWritten: string[];
}

const SECTOR = 512;
const MiB = 1024 * 1024;

const MKFS: Readonly<
  Record<MediaPlan["partition"]["filesystem"], (label: string) => [string, string[]]>
> = {
  fat32: (label) => ["mkfs.vfat", ["-F", "32", "-n", label]],
  exfat: (label) => ["mkfs.exfat", ["-L", label]],
};

interface GptPart {
  index: number;
  first: number;
  last: number;
  name: string;
}

export function gptParts(image: string, run: Runner = runCommand): GptPart[] {
  const out = run("sgdisk", ["--print", image]);
  return [...out.matchAll(/^\s+(\d+)\s+(\d+)\s+(\d+)\s+\S+\s+\S+\s+\S+\s+(.*)$/gm)].map((m) => ({
    index: Number(m[1]),
    first: Number(m[2]),
    last: Number(m[3]),
    name: (m[4] ?? "").trim(),
  }));
}

function readAt(fd: number, offset: number, length: number): Uint8Array {
  const bytes = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const n = readSync(fd, bytes, done, length - done, offset + done);
    if (n <= 0) throw new Error(`Short read at byte ${offset + done}.`);
    done += n;
  }
  return bytes;
}

/** Write the base image raw from the first sector, leaving the rest of the image as it is. */
function writeBase(base: string, fd: number): void {
  const src = openSync(base, "r");
  try {
    const buf = Buffer.alloc(4 * MiB);
    let at = 0;
    for (;;) {
      const n = readSync(src, buf, 0, buf.length, at);
      if (n <= 0) break;
      writeSync(fd, buf, 0, n, at);
      at += n;
    }
  } finally {
    closeSync(src);
  }
}

/** Move the base image's GPT to the end of the image and add BOOTIBLE after it. */
function extendBaseGpt(fd: number, plan: MediaPlan): number {
  const sectorSize = plan.base?.sectorSize ?? SECTOR;
  const diskSectors = BigInt(fstatSync(fd).size / sectorSize);
  const primaryHeader = readAt(fd, sectorSize, sectorSize);
  const entries = readAt(
    fd,
    2 * sectorSize,
    gptEntrySectors(primaryHeader, sectorSize) * sectorSize,
  );
  const guid = randomBytes(16);
  guid[7] = ((guid[7] ?? 0) & 0x0f) | 0x40; // a version 4 GUID, as Windows makes
  guid[8] = ((guid[8] ?? 0) & 0x3f) | 0x80;
  const relocation = planGptRelocation({
    mbr: readAt(fd, 0, sectorSize),
    primaryHeader,
    entries,
    diskSectors,
    sectorSize,
    label: plan.partition.label,
    partitionGuid: guid,
  });
  for (const w of relocation.writes)
    writeSync(fd, w.bytes, 0, w.bytes.length, Number(w.lba) * sectorSize);
  return Number(relocation.partitionStartLba);
}

function makeTable(plan: MediaPlan, image: string, run: Runner): void {
  if (plan.table !== "new-gpt") return;
  const size = statSync(image).size;
  // A capped partition is that size when the stick is larger, else the rest of it.
  const cap = plan.partition.maxBytes;
  const end = cap !== null && size > cap + 2 * MiB ? `+${cap / 1024}K` : "0";
  run("sgdisk", [
    "--clear",
    `--new=1:0:${end}`,
    "--typecode=1:0700",
    `--change-name=1:${plan.partition.label}`,
    image,
  ]);
}

function copyFiles(files: BundleFile[], into: string): void {
  for (const f of files) {
    const dest = join(into, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    if (f.copyFrom) copyFileSync(f.copyFrom, dest);
    else writeFileSync(dest, f.content, "utf8");
  }
}

/** Carry out a plan on an image file. Throws before touching it if the plan can't be written here. */
export function writePlanToImage(opts: ImageWriteOptions): ImageWriteReport {
  const { plan, image } = opts;
  const run = opts.run ?? runCommand;
  const kind = statSync(image);
  if (!kind.isFile()) {
    throw new Error(`${image} is not an image file. This writer only writes image files.`);
  }
  if (plan.base && !opts.baseImage) throw new Error(`The ${plan.media} plan needs its base image.`);
  if (plan.table === "base-gpt-extended" && !plan.base) {
    throw new Error("A plan that extends the base image's GPT needs a base image.");
  }

  let startLba: number | null = null;
  const fd = openSync(image, "r+");
  try {
    if (plan.base && opts.baseImage) writeBase(opts.baseImage, fd);
    if (plan.table === "base-gpt-extended") startLba = extendBaseGpt(fd, plan);
  } finally {
    closeSync(fd);
  }
  makeTable(plan, image, run);

  const parts = gptParts(image, run);
  const part =
    startLba !== null
      ? parts.find((p) => p.first === startLba)
      : plan.table === "keep"
        ? parts.find((p) => p.index === 1)
        : parts.find((p) => p.name === plan.partition.label);
  if (!part)
    throw new Error(`No ${plan.partition.label} partition in ${image} after making the table.`);

  const dev = run("losetup", ["--find", "--show", "--partscan", image], true).trim();
  const mnt = mkdtempSync(join(tmpdir(), "bootible-mnt-"));
  try {
    run("udevadm", ["settle"], true);
    const node = `${dev}p${part.index}`;
    const [mkfs, args] = MKFS[plan.partition.filesystem](plan.partition.label);
    run(mkfs, [...args, node], true);
    run("mount", ["-o", `uid=${process.getuid?.()},gid=${process.getgid?.()}`, node, mnt], true);
    try {
      copyFiles(plan.files, mnt);
      run("sync", []);
    } finally {
      run("umount", [mnt], true);
    }
  } finally {
    run("losetup", ["--detach", dev], true);
    rmSync(mnt, { recursive: true, force: true });
  }

  const notWritten: string[] = [];
  if (plan.windowsInstaller) notWritten.push("the Windows installer files");
  if (plan.wifiDriver) notWritten.push("the WiFi driver");
  return { partition: { index: part.index, firstLba: part.first, lastLba: part.last }, notWritten };
}
