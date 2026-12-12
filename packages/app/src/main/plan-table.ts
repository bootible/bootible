/**
 * The raw-sector part of carrying out a media plan, shared by the writers that
 * are not Windows (linux-image-writer.ts, macos-disk-writer.ts): the base image
 * written from the first sector, then the partition table the plan asks for,
 * from core. Each writer then makes the file system and copies the files with
 * its own host's tools.
 *
 * Windows gets the same layout from its own disk tools (prepare-usb.ps1 and
 * prepare-deck-usb.ps1); the plans pin all three.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  type BundleFile,
  gptEntrySectors,
  type MediaPlan,
  planGptRelocation,
  planNewGpt,
} from "@bootible/core";

/** Runs a host tool and returns its output. Privileged steps go through sudo unless already root. */
export type Runner = (cmd: string, args: string[], privileged?: boolean) => string;

export const runCommand: Runner = (cmd, args, privileged = false) => {
  const sudo = privileged && process.getuid?.() !== 0;
  return execFileSync(sudo ? "sudo" : cmd, sudo ? [cmd, ...args] : args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
};

/** What a writer did: where BOOTIBLE is, and what the plan names that it did not write. */
export interface PlanWriteReport {
  /** The BOOTIBLE partition: its number in the table and its sectors. */
  partition: { index: number; firstLba: number; lastLba: number };
  /** Contents the plan names that this writer did not write, in words. */
  notWritten: string[];
}

/** A disk or image file opened for raw access, in whole sectors. */
export interface RawDisk {
  sectorSize: number;
  sectors: bigint;
  read(offset: number, length: number): Uint8Array;
  write(offset: number, bytes: Uint8Array): void;
}

/** Raw access through a file descriptor: an image file, or a disk device opened by root. */
export function rawDiskOf(fd: number, sizeBytes: number, sectorSize: number): RawDisk {
  return {
    sectorSize,
    sectors: BigInt(Math.floor(sizeBytes / sectorSize)),
    read(offset, length) {
      const bytes = Buffer.alloc(length);
      let done = 0;
      while (done < length) {
        const n = readSync(fd, bytes, done, length - done, offset + done);
        if (n <= 0) throw new Error(`Short read at byte ${offset + done}.`);
        done += n;
      }
      return bytes;
    },
    write(offset, bytes) {
      let done = 0;
      while (done < bytes.length) {
        done += writeSync(fd, bytes, done, bytes.length - done, offset + done);
      }
    },
  };
}

/** A random version 4 GUID in GPT's on-disk byte order, as Windows makes. */
export function randomGuid(): Uint8Array {
  const guid = randomBytes(16);
  guid[7] = ((guid[7] ?? 0) & 0x0f) | 0x40;
  guid[8] = ((guid[8] ?? 0) & 0x3f) | 0x80;
  return guid;
}

const CHUNK = 4 * 1024 * 1024;

/** Write the base image raw from the first sector. A short last piece is padded to a whole sector. */
function writeBase(base: string, disk: RawDisk, onProgress?: WriteProgress): void {
  const src = openSync(base, "r");
  const total = fstatSync(src).size;
  try {
    const buf = Buffer.alloc(CHUNK);
    let at = 0;
    for (;;) {
      const n = readSync(src, buf, 0, buf.length, at);
      if (n <= 0) break;
      const whole = Math.ceil(n / disk.sectorSize) * disk.sectorSize;
      buf.fill(0, n, whole);
      disk.write(at, buf.subarray(0, whole));
      at += n;
      onProgress?.(at, total);
    }
  } finally {
    closeSync(src);
  }
}

/** Bytes of the base image written so far, and its size. */
export type WriteProgress = (done: number, total: number) => void;

export interface PlannedPartition {
  /** The partition's number in the table, from 1. */
  index: number;
  firstLba: number;
  lastLba: number;
}

/** The free entry the relocation fills is the first empty one, so its number is that slot plus one. */
function firstEmptyEntry(entries: Uint8Array, entrySize = 128): number {
  for (let o = 0; o < entries.length; o += entrySize) {
    if (entries.subarray(o, o + 16).every((b) => b === 0)) return o / entrySize + 1;
  }
  throw new Error("No free GPT entry.");
}

/**
 * Write the plan's base image and partition table. Returns where the BOOTIBLE
 * partition is, or null for a plan that keeps the stick's table (the writer
 * then formats the stick's first partition).
 */
export function writePlanTable(
  plan: MediaPlan,
  disk: RawDisk,
  baseImage?: string,
  onProgress?: WriteProgress,
): PlannedPartition | null {
  if (plan.base && !baseImage) throw new Error(`The ${plan.media} plan needs its base image.`);
  if (plan.base && plan.base.sectorSize !== disk.sectorSize) {
    throw new Error(
      `The ${plan.base.kind} image is for ${plan.base.sectorSize}-byte sectors; this disk has ${disk.sectorSize}-byte sectors.`,
    );
  }
  const s = disk.sectorSize;
  switch (plan.table) {
    case "keep":
      return null;
    case "new-gpt": {
      const table = planNewGpt({
        diskSectors: disk.sectors,
        sectorSize: s,
        label: plan.partition.label,
        maxBytes: plan.partition.maxBytes,
        diskGuid: randomGuid(),
        partitionGuid: randomGuid(),
      });
      for (const w of table.writes) disk.write(Number(w.lba) * s, w.bytes);
      return {
        index: 1,
        firstLba: Number(table.partitionStartLba),
        lastLba: Number(table.partitionEndLba),
      };
    }
    case "base-gpt-extended": {
      if (!plan.base || !baseImage) {
        throw new Error("A plan that extends the base image's GPT needs a base image.");
      }
      writeBase(baseImage, disk, onProgress);
      const primaryHeader = disk.read(s, s);
      const entries = disk.read(2 * s, gptEntrySectors(primaryHeader, s) * s);
      const relocation = planGptRelocation({
        mbr: disk.read(0, s),
        primaryHeader,
        entries,
        diskSectors: disk.sectors,
        sectorSize: s,
        label: plan.partition.label,
        partitionGuid: randomGuid(),
      });
      for (const w of relocation.writes) disk.write(Number(w.lba) * s, w.bytes);
      return {
        index: firstEmptyEntry(entries),
        firstLba: Number(relocation.partitionStartLba),
        lastLba: Number(relocation.partitionEndLba),
      };
    }
  }
}

/** Copy the plan's files onto the mounted BOOTIBLE file system. */
export function copyPlanFiles(files: BundleFile[], into: string): void {
  for (const f of files) {
    const dest = join(into, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    if (f.copyFrom) copyFileSync(f.copyFrom, dest);
    else writeFileSync(dest, f.content, "utf8");
  }
}

/** What a writer put on the stick besides the plan's files. */
export interface ExtraContents {
  windowsInstaller?: boolean;
  wifiDriver?: boolean;
}

/** What a plan names that the writer did not put on the stick, in words. */
export function notWrittenHere(plan: MediaPlan, wrote: ExtraContents = {}): string[] {
  const notWritten: string[] = [];
  if (plan.windowsInstaller && !wrote.windowsInstaller)
    notWritten.push("the Windows installer files");
  if (plan.wifiDriver && !wrote.wifiDriver) notWritten.push("the WiFi driver");
  return notWritten;
}
