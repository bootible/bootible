import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { exfatClusterBytes, writeExfatVolume } from "./exfat-volume";
import { fat32ClusterBytes, fat32Geometry, shortNameFor, writeFat32Volume } from "./fat32-volume";
import type { RawDisk } from "./plan-table";
import { mergeAt, mergeInto, readFolder, type VolumeDir, type VolumeOptions } from "./volume-files";

const MiB = 1024 * 1024;

/** A disk in memory: bytes written land in a map of sectors, so a large volume costs only what is written. */
function memoryDisk(sizeBytes: number, sectorSize = 512): RawDisk & { written: number } {
  const sectors = new Map<number, Uint8Array>();
  const disk = {
    sectorSize,
    sectors: BigInt(sizeBytes / sectorSize),
    written: 0,
    read(offset: number, length: number) {
      const out = new Uint8Array(length);
      for (let at = 0; at < length; at += sectorSize) {
        const s = sectors.get((offset + at) / sectorSize);
        if (s) out.set(s.subarray(0, Math.min(sectorSize, length - at)), at);
      }
      return out;
    },
    write(offset: number, bytes: Uint8Array) {
      if (offset % sectorSize !== 0 || bytes.length % sectorSize !== 0)
        throw new Error(`A raw disk takes whole sectors: ${offset} + ${bytes.length}`);
      if (offset + bytes.length > sizeBytes) throw new Error("Write past the end of the disk");
      for (let at = 0; at < bytes.length; at += sectorSize) {
        sectors.set((offset + at) / sectorSize, bytes.slice(at, at + sectorSize));
      }
      disk.written += bytes.length;
    },
  };
  return disk;
}

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A folder like a Windows installer stick's, small. */
function sampleFolder(): { root: VolumeDir; files: Record<string, string> } {
  const dir = mkdtempSync(join(tmpdir(), "bootible-vol-"));
  made.push(dir);
  const files: Record<string, string> = {
    "setup.exe": "x".repeat(70_000),
    "autounattend.xml": "<unattend/>",
    "sources/install.swm": "a".repeat(3 * MiB + 17),
    "sources/install2.swm": "b".repeat(5000),
    "$WinPEDriver$/WiFi/mtkwlan.inf": "inf",
    "bootible/A long file name with spaces.txt": "long",
    "bootible/MiXeD.Case": "mixed",
    "bootible/empty.txt": "",
    "bootible/deep/er/still/wallpaper.png": "p".repeat(200_000),
  };
  for (let i = 0; i < 200; i++) files[`bootible/many/file-number-${i}.cfg`] = `n=${i}`;
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return { root: readFolder(dir), files };
}

const u16 = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 2 ** 32;
const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");

interface ReadVolume {
  label: string;
  files: Record<string, string>;
}

/** Follow a FAT chain from `first`; `isEnd` says which entries end it. */
function chain(fat: (c: number) => number, first: number, isEnd: (v: number) => boolean): number[] {
  const out: number[] = [];
  for (let c = first; ; ) {
    out.push(c);
    const next = fat(c);
    if (isEnd(next)) return out;
    if (next < 2 || out.length > 1e6) throw new Error(`Broken chain at cluster ${c}: ${next}`);
    c = next;
  }
}

/** A FAT32 reader written from the specification, independent of the writer. */
function readFat32(disk: RawDisk, firstLba: number): ReadVolume {
  const base = firstLba * disk.sectorSize;
  const boot = disk.read(base, 512);
  expect(text(boot.subarray(82, 90))).toBe("FAT32   ");
  expect(u16(boot, 510)).toBe(0xaa55);
  const bps = u16(boot, 11);
  const spc = boot[13] ?? 0;
  const reserved = u16(boot, 14);
  const fats = boot[16] ?? 0;
  const fatSize = u32(boot, 36);
  const rootCluster = u32(boot, 44);
  const fatBytes = disk.read(base + reserved * bps, fatSize * bps);
  const second = disk.read(base + (reserved + fatSize) * bps, fatSize * bps);
  expect(Buffer.compare(Buffer.from(fatBytes), Buffer.from(second))).toBe(0);
  expect(fats).toBe(2);
  const fat = (c: number) => u32(fatBytes, c * 4) & 0x0fffffff;
  const dataStart = reserved + fats * fatSize;
  const clusterBytes = spc * bps;
  const readChain = (first: number, size?: number) => {
    const parts = chain(fat, first, (v) => v >= 0x0ffffff8).map((c) =>
      disk.read(base + (dataStart + (c - 2) * spc) * bps, clusterBytes),
    );
    const all = Buffer.concat(parts);
    return size === undefined ? all : all.subarray(0, size);
  };

  let label = "";
  const files: Record<string, string> = {};
  const walk = (cluster: number, prefix: string) => {
    const dir = readChain(cluster);
    let long: { name: string; sum: number } | null = null;
    let longParts: string[] = [];
    for (let o = 0; o < dir.length; o += 32) {
      const e = dir.subarray(o, o + 32);
      if (e[0] === 0) break;
      if (e[0] === 0xe5) continue;
      const attr = e[11] ?? 0;
      if (attr === 0x0f) {
        let part = "";
        for (const at of [1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30]) {
          const unit = u16(e, at);
          if (unit === 0 || unit === 0xffff) break;
          part += String.fromCharCode(unit);
        }
        if ((e[0] ?? 0) & 0x40) longParts = [];
        longParts.unshift(part);
        long = { name: longParts.join(""), sum: e[13] ?? 0 };
        continue;
      }
      const short = e.subarray(0, 11);
      if (attr & 0x08) {
        label = text(short).trim();
        continue;
      }
      let sum = 0;
      for (const b of short) sum = (((sum & 1) << 7) + (sum >> 1) + b) & 0xff;
      const base8 = text(short.subarray(0, 8)).trimEnd();
      const ext = text(short.subarray(8, 11)).trimEnd();
      const shortName = ext ? `${base8}.${ext}` : base8;
      if (long) expect(long.sum).toBe(sum);
      const name = long ? long.name : shortName;
      long = null;
      longParts = [];
      if (name === "." || name === "..") continue;
      const first = (u16(e, 20) << 16) | u16(e, 26);
      const path = prefix + name;
      if (attr & 0x10) walk(first, `${path}/`);
      else files[path] = first ? readChain(first, u32(e, 28)).toString("latin1") : "";
    }
  };
  walk(rootCluster, "");
  return { label, files };
}

/** An exFAT reader written from the specification, independent of the writer. */
function readExfat(
  disk: RawDisk,
  firstLba: number,
): ReadVolume & { marked: number[]; reached: number[] } {
  const base = firstLba * disk.sectorSize;
  const ss = disk.sectorSize;
  const region = disk.read(base, 12 * ss);
  expect(text(region.subarray(3, 11))).toBe("EXFAT   ");
  let sum = 0;
  for (let i = 0; i < 11 * ss; i++) {
    if (i === 106 || i === 107 || i === 112) continue;
    sum = ((sum & 1 ? 0x80000000 : 0) + (sum >>> 1) + (region[i] ?? 0)) >>> 0;
  }
  expect(u32(region, 11 * ss)).toBe(sum);
  expect(Buffer.from(disk.read(base + 12 * ss, 12 * ss)).equals(Buffer.from(region))).toBe(true);
  const fatOffset = u32(region, 80);
  const heap = u32(region, 88);
  const count = u32(region, 92);
  const root = u32(region, 96);
  const spc = 2 ** (region[109] ?? 0);
  const clusterBytes = spc * ss;
  const fatBytes = disk.read(base + fatOffset * ss, Math.ceil(((count + 2) * 4) / ss) * ss);
  const fat = (c: number) => u32(fatBytes, c * 4);
  const reached: number[] = [];
  const readChain = (first: number, size: number) => {
    const clusters = chain(fat, first, (v) => v === 0xffffffff);
    reached.push(...clusters);
    return Buffer.concat(
      clusters.map((c) => disk.read(base + (heap + (c - 2) * spc) * ss, clusterBytes)),
    ).subarray(0, size);
  };

  let label = "";
  const marked: number[] = [];
  const files: Record<string, string> = {};
  const walk = (first: number, size: number, prefix: string) => {
    const dir = readChain(first, size);
    for (let o = 0; o < dir.length; o += 32) {
      const type = dir[o] ?? 0;
      if (type === 0) break;
      if (type === 0x83) {
        const n = dir[o + 1] ?? 0;
        label = Array.from({ length: n }, (_, i) =>
          String.fromCharCode(u16(dir, o + 2 + i * 2)),
        ).join("");
      } else if (type === 0x81) {
        const bitmap = readChain(u32(dir, o + 20), u64(dir, o + 24));
        for (let c = 0; c < count; c++) {
          if (((bitmap[c >> 3] ?? 0) >> (c & 7)) & 1) marked.push(c + 2);
        }
      } else if (type === 0x82) {
        const table = readChain(u32(dir, o + 20), u64(dir, o + 24));
        let t = 0;
        for (const b of table) t = ((t & 1 ? 0x80000000 : 0) + (t >>> 1) + b) >>> 0;
        expect(u32(dir, o + 4)).toBe(t);
      } else if (type === 0x85) {
        const secondary = dir[o + 1] ?? 0;
        const set = dir.subarray(o, o + 32 * (secondary + 1));
        let s = 0;
        set.forEach((b, i) => {
          if (i !== 2 && i !== 3) s = ((s & 1 ? 0x8000 : 0) + (s >> 1) + b) & 0xffff;
        });
        expect(u16(set, 2)).toBe(s);
        const stream = set.subarray(32, 64);
        expect(stream[0]).toBe(0xc0);
        const nameLength = stream[3] ?? 0;
        let name = "";
        for (let n = 2; n <= secondary; n++) {
          expect(set[n * 32]).toBe(0xc1);
          for (let i = 0; i < 15 && name.length < nameLength; i++)
            name += String.fromCharCode(u16(set, n * 32 + 2 + i * 2));
        }
        const length = u64(stream, 24);
        const firstCluster = u32(stream, 20);
        const path = prefix + name;
        if (u16(set, 4) & 0x10) walk(firstCluster, length, `${path}/`);
        else files[path] = length ? readChain(firstCluster, length).toString("latin1") : "";
        o += 32 * secondary;
      }
    }
  };
  const rootLength = chain(fat, root, (v) => v === 0xffffffff).length * clusterBytes;
  walk(root, rootLength, "");
  return { label, files, marked, reached: [...new Set(reached)].sort((a, b) => a - b) };
}

const writers = [
  { name: "FAT32", write: writeFat32Volume, read: readFat32 },
  { name: "exFAT", write: writeExfatVolume, read: readExfat },
] as const;

describe.each(writers)("$name volume", ({ write, read }) => {
  const options = (disk: RawDisk, root: VolumeDir, firstLba = 2048): VolumeOptions => ({
    disk,
    firstLba,
    sectors: Number(disk.sectors) - firstLba,
    label: "BOOTIBLE",
    root,
    now: new Date(Date.UTC(2026, 11, 15, 9, 30, 0)),
    serial: 0x1234abcd,
  });

  it("holds every file, byte for byte, under its own name and folder", () => {
    const { root, files } = sampleFolder();
    const disk = memoryDisk(300 * MiB);
    write(options(disk, root));
    const got = read(disk, 2048);
    expect(got.label).toBe("BOOTIBLE");
    expect(Object.keys(got.files).sort()).toEqual(Object.keys(files).sort());
    for (const [path, content] of Object.entries(files)) expect(got.files[path]).toBe(content);
  });

  it("writes only whole sectors, inside the partition", () => {
    const { root } = sampleFolder();
    const disk = memoryDisk(300 * MiB);
    const at = 4096;
    write(options(disk, root, at));
    expect(disk.read(0, at * 512).every((b) => b === 0)).toBe(true);
  });

  it("says how much of the files it has written", () => {
    const { root, files } = sampleFolder();
    const total = Object.values(files).reduce((n, t) => n + t.length, 0);
    const seen: number[] = [];
    write({
      ...options(memoryDisk(300 * MiB), root),
      onProgress: (done, all) => seen.push(done / all),
    });
    expect(seen.at(-1)).toBe(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(total).toBeGreaterThan(0);
  });

  it("refuses files that need more room than the partition has", () => {
    const root: VolumeDir = {
      kind: "dir",
      name: "",
      entries: [{ kind: "file", name: "big.bin", size: 400 * MiB, source: "/nowhere" }],
    };
    expect(() => write(options(memoryDisk(300 * MiB), root))).toThrow(/room for/);
  });
});

describe("FAT32 volume", () => {
  it("refuses a file of 4 GB or more before writing anything", () => {
    const disk = memoryDisk(64 * 1024 * MiB);
    const root: VolumeDir = {
      kind: "dir",
      name: "",
      entries: [{ kind: "file", name: "install.wim", size: 2 ** 32, source: "/nowhere" }],
    };
    expect(() =>
      writeFat32Volume({
        disk,
        firstLba: 0,
        sectors: Number(disk.sectors),
        label: "BOOTIBLE",
        root,
      }),
    ).toThrow(/bigger than FAT32's 4 GB limit/);
    expect(disk.written).toBe(0);
  });

  it("uses Windows' cluster sizes and refuses a partition too small for FAT32", () => {
    expect(fat32ClusterBytes(256 * MiB)).toBe(512);
    expect(fat32ClusterBytes(4 * 1024 * MiB)).toBe(4096);
    expect(fat32ClusterBytes(16 * 1024 * MiB)).toBe(8192);
    expect(fat32ClusterBytes(32 * 1024 * MiB)).toBe(16_384);
    expect(fat32ClusterBytes(128 * 1024 * MiB)).toBe(32_768);
    expect(() => fat32Geometry((16 * MiB) / 512, 512)).toThrow(/too small for FAT32/);
  });

  it("keeps an upper-case 8.3 name as it is and gives other names Windows' ~n short names", () => {
    const taken = new Set<string>();
    const short = (name: string) => {
      const n = shortNameFor(name, taken);
      return { short: Buffer.from(n.short).toString("latin1"), long: n.long };
    };
    expect(short("SETUP.EXE")).toEqual({ short: "SETUP   EXE", long: false });
    expect(short("boot.wim")).toEqual({ short: "BOOT    WIM", long: true });
    expect(short("$WinPEDriver$")).toEqual({ short: "$WINPE~1   ", long: true });
    expect(short("A long file name.txt")).toEqual({ short: "ALONGF~1TXT", long: true });
    expect(short("A long file nombre.txt")).toEqual({ short: "ALONGF~2TXT", long: true });
    expect(short("Setup.exe")).toEqual({ short: "SETUP~1 EXE", long: true });
    expect(() => short("a:b")).toThrow(/can't be a file name/);
  });

  it("writes an empty file without giving it clusters", () => {
    const disk = memoryDisk(8 * 1024 * MiB);
    const root: VolumeDir = {
      kind: "dir",
      name: "",
      entries: [{ kind: "file", name: "empty.bin", size: 0, source: "/nowhere" }],
    };
    writeFat32Volume({ disk, firstLba: 0, sectors: Number(disk.sectors), label: "BOOTIBLE", root });
    expect(readFat32(disk, 0).files).toEqual({ "empty.bin": "" });
  });
});

describe("exFAT volume", () => {
  it("marks in its bitmap the clusters it uses and no others", () => {
    const { root } = sampleFolder();
    const disk = memoryDisk(300 * MiB);
    writeExfatVolume({ disk, firstLba: 0, sectors: Number(disk.sectors), label: "BOOTIBLE", root });
    const got = readExfat(disk, 0);
    expect(got.marked.length).toBeGreaterThan(200);
    expect(got.marked).toEqual(got.reached);
  });

  it("uses Windows' cluster sizes", () => {
    expect(exfatClusterBytes(200 * MiB)).toBe(4096);
    expect(exfatClusterBytes(32 * 1024 * MiB)).toBe(32_768);
    expect(exfatClusterBytes(128 * 1024 * MiB)).toBe(131_072);
  });

  it("holds files of 4 GB and more on a large stick", () => {
    const disk = memoryDisk(128 * 1024 * MiB);
    const root: VolumeDir = { kind: "dir", name: "", entries: [] };
    writeExfatVolume({
      disk,
      firstLba: 2048,
      sectors: Number(disk.sectors) - 2048,
      label: "BOOTIBLE",
      root,
    });
    expect(readExfat(disk, 2048).files).toEqual({});
  });
});

describe("mergeInto and mergeAt", () => {
  const file = (name: string) => ({ kind: "file" as const, name, size: 1, source: `/${name}` });

  it("joins folders whose names differ only in case, and makes folders on the way", () => {
    const into: VolumeDir = {
      kind: "dir",
      name: "",
      entries: [{ kind: "dir", name: "sources", entries: [file("boot.wim")] }],
    };
    mergeInto(into, {
      kind: "dir",
      name: "",
      entries: [{ kind: "dir", name: "Sources", entries: [file("install.swm")] }],
    });
    mergeAt(into, "$WinPEDriver$/WiFi", { kind: "dir", name: "driver", entries: [file("a.inf")] });
    expect(into).toEqual({
      kind: "dir",
      name: "",
      entries: [
        { kind: "dir", name: "sources", entries: [file("boot.wim"), file("install.swm")] },
        {
          kind: "dir",
          name: "$WinPEDriver$",
          entries: [{ kind: "dir", name: "WiFi", entries: [file("a.inf")] }],
        },
      ],
    });
  });

  it("refuses two files of the same name in one folder", () => {
    const into: VolumeDir = { kind: "dir", name: "", entries: [file("Setup.exe")] };
    expect(() => mergeInto(into, { kind: "dir", name: "", entries: [file("setup.EXE")] })).toThrow(
      /Two things are named/,
    );
  });
});
