/**
 * What the FAT32 and exFAT builders (fat32-volume.ts, exfat-volume.ts) share:
 * the folder whose contents become the volume, and the streaming of each file
 * onto the disk.
 *
 * The builders write a file system straight onto a partition of a raw disk, so
 * nothing is ever mounted. A Mac whose management refuses to mount USB sticks,
 * and a macOS that no longer loads its own exFAT driver from the command line,
 * both still get a complete stick.
 */
import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { RawDisk } from "./plan-table";

export interface VolumeFile {
  kind: "file";
  name: string;
  size: number;
  /** The file on this computer whose bytes are written. */
  source: string;
}

export interface VolumeDir {
  kind: "dir";
  name: string;
  entries: VolumeEntry[];
}

export type VolumeEntry = VolumeFile | VolumeDir;

/** Where on the disk the volume goes, in the disk's sectors. */
export interface VolumePlace {
  disk: RawDisk;
  firstLba: number;
  sectors: number;
}

/** Bytes of file content written so far, and the total. */
export type VolumeProgress = (done: number, total: number) => void;

export interface VolumeOptions extends VolumePlace {
  label: string;
  root: VolumeDir;
  /** The time stamped on every entry. Now when not given. */
  now?: Date;
  /** The volume serial number. Random when not given. */
  serial?: number;
  onProgress?: VolumeProgress;
}

/** A folder and everything under it, in name order so the same folder always
 *  makes the same volume. */
export function readFolder(folder: string, name = ""): VolumeDir {
  const entries: VolumeEntry[] = [];
  const names = readdirSync(folder, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const e of names) {
    const path = join(folder, e.name);
    if (e.isDirectory()) entries.push(readFolder(path, e.name));
    else if (e.isFile())
      entries.push({ kind: "file", name: e.name, size: statSync(path).size, source: path });
  }
  return { kind: "dir", name, entries };
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Put `from`'s entries into `into`. FAT32 and exFAT don't tell upper and lower
 * case apart, so folders whose names differ only in case are one folder; two
 * files of the same name are a mistake in what was gathered.
 */
export function mergeInto(into: VolumeDir, from: VolumeDir): void {
  for (const e of from.entries) {
    const there = into.entries.find((x) => sameName(x.name, e.name));
    if (!there) into.entries.push(e);
    else if (there.kind === "dir" && e.kind === "dir") mergeInto(there, e);
    else throw new Error(`Two things are named ${e.name} in the same folder on the USB drive.`);
  }
}

/** Put `from`'s entries into the folder at `path` under `into`, making folders on the way. */
export function mergeAt(into: VolumeDir, path: string, from: VolumeDir): void {
  let dir = into;
  for (const part of path.split("/").filter(Boolean)) {
    let next = dir.entries.find((x) => sameName(x.name, part));
    if (!next) {
      next = { kind: "dir", name: part, entries: [] };
      dir.entries.push(next);
    }
    if (next.kind !== "dir") throw new Error(`${part} is a file, so nothing can go in it.`);
    dir = next;
  }
  mergeInto(dir, from);
}

/** Every file's size added up. */
export function totalBytes(dir: VolumeDir): number {
  let total = 0;
  for (const e of dir.entries) total += e.kind === "file" ? e.size : totalBytes(e);
  return total;
}

const CHUNK = 4 * 1024 * 1024;

/**
 * Copy a file onto the disk from a byte offset that starts a sector. A raw
 * device takes only whole sectors, so a short last piece is padded with zeros;
 * the padding lands in the file's own last cluster.
 */
export function streamFile(
  file: VolumeFile,
  disk: RawDisk,
  offset: number,
  onBytes: (n: number) => void,
): void {
  if (file.size === 0) return;
  const fd = openSync(file.source, "r");
  try {
    const buf = Buffer.alloc(CHUNK);
    let at = 0;
    while (at < file.size) {
      const want = Math.min(CHUNK, file.size - at);
      let got = 0;
      while (got < want) {
        const n = readSync(fd, buf, got, want - got, at + got);
        if (n <= 0) throw new Error(`${file.source} ended before its ${file.size} bytes.`);
        got += n;
      }
      const whole = Math.ceil(got / disk.sectorSize) * disk.sectorSize;
      buf.fill(0, got, whole);
      disk.write(offset + at, buf.subarray(0, whole));
      at += got;
      onBytes(got);
    }
  } finally {
    closeSync(fd);
  }
}

/** Write `length` zero bytes from `offset`, in pieces. Both are whole sectors. */
export function zeroRange(disk: RawDisk, offset: number, length: number): void {
  const zeros = Buffer.alloc(Math.min(CHUNK, length));
  for (let at = 0; at < length; at += zeros.length) {
    disk.write(offset + at, zeros.subarray(0, Math.min(zeros.length, length - at)));
  }
}

const NOT_IN_NAMES = new Set(['"', "*", "/", ":", "<", ">", "?", "\\", "|"]);

/** Whether FAT32 and exFAT can hold `name`: not "." or "..", at most 255
 *  characters, and none of the characters they refuse. */
export function validName(name: string): boolean {
  if (!name || name === "." || name === ".." || name.length > 255) return false;
  for (const c of name) if (c.charCodeAt(0) < 0x20 || NOT_IN_NAMES.has(c)) return false;
  return true;
}

/** A random 32-bit volume serial number. */
export function randomSerial(): number {
  return (Math.random() * 0x1_0000_0000) >>> 0;
}

/** The sectors a FAT holds `entries` 32-bit entries in. */
export function fatSectorsFor(entries: number, sectorSize: number): number {
  return Math.ceil((entries * 4) / sectorSize);
}

/**
 * The FAT entries for clusters 0 up to `end`, where every run in `runs` is
 * chained cluster to cluster and ends with `last`. Clusters 0 and 1 are the
 * file system's own: `head` gives them.
 */
export function fatChains(
  end: number,
  runs: readonly { first: number; count: number }[],
  head: readonly [number, number],
  last: number,
): Buffer {
  const fat = Buffer.alloc(end * 4);
  fat.writeUInt32LE(head[0], 0);
  fat.writeUInt32LE(head[1], 4);
  for (const r of runs) {
    for (let i = 0; i < r.count; i++) {
      const c = r.first + i;
      fat.writeUInt32LE(i === r.count - 1 ? last : c + 1, c * 4);
    }
  }
  return fat;
}
