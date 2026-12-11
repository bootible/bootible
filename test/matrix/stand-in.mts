// Helpers the writer checks share (test/matrix/l1/run.mts on Linux,
// test/matrix/hosts/mac-writer.mts on macOS): image files, and a small stand-in
// for the SteamOS recovery image. Needs sgdisk (gdisk on Linux, gptfdisk from
// Homebrew on macOS).
import { createHash, randomBytes } from "node:crypto";
import { closeSync, openSync, readSync, truncateSync, writeFileSync, writeSync } from "node:fs";
import { gptParts, runCommand as run } from "../../packages/app/src/main/linux-image-writer.ts";

export const MiB = 1024 * 1024;
export const SECTOR = 512;

/** A sparse image file of this size. */
export function sparseFile(path: string, bytes: number): void {
  writeFileSync(path, "");
  truncateSync(path, bytes);
}

export function readBytes(image: string, offset: number, length: number): Buffer {
  const bytes = Buffer.alloc(length);
  const fd = openSync(image, "r");
  try {
    readSync(fd, bytes, 0, length, offset);
  } finally {
    closeSync(fd);
  }
  return bytes;
}

export function hashSectors(image: string, part: { first: number; last: number }): string {
  const bytes = readBytes(image, part.first * SECTOR, (part.last - part.first + 1) * SECTOR);
  return createHash("sha256").update(bytes).digest("hex");
}

/** A 64 MiB stand-in for the SteamOS recovery image: an ESP and a rootfs, each starting with random data. */
export function standInRecoveryImage(path: string): void {
  sparseFile(path, 64 * MiB);
  run("sgdisk", [
    "--clear",
    "--new=1:2048:+16M",
    "--typecode=1:ef00",
    "--change-name=1:esp",
    "--new=2:0:0",
    "--typecode=2:8300",
    "--change-name=2:rootfs",
    path,
  ]);
  const fd = openSync(path, "r+");
  try {
    for (const p of gptParts(path)) writeSync(fd, randomBytes(64 * SECTOR), 0, 64 * SECTOR, p.first * SECTOR);
  } finally {
    closeSync(fd);
  }
}
