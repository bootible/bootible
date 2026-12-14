/**
 * A FAT32 file system written straight onto a partition, with every file on it,
 * by bootible itself: no newfs_msdos, no mount. See volume-files.ts for why.
 *
 * Layout and field values follow Microsoft's "FAT: General Overview of On-Disk
 * Format" (the FAT32 BPB, FSInfo, directory entries and long names), with the
 * cluster sizes Windows picks when it formats FAT32. Each file and folder gets
 * its clusters in one run, one after another, so every FAT chain is a count.
 */
import {
  fatChains,
  fatSectorsFor,
  randomSerial,
  streamFile,
  totalBytes,
  type VolumeDir,
  type VolumeEntry,
  type VolumeOptions,
  validName,
  zeroRange,
} from "./volume-files";

const RESERVED_SECTORS = 32;
const FAT_COUNT = 2;
const FSINFO_SECTOR = 1;
const BACKUP_BOOT_SECTOR = 6;
/** The fewest clusters a FAT32 volume can have, and the most. */
const MIN_CLUSTERS = 65_525;
const MAX_CLUSTERS = 0x0fff_fff5;
const END_OF_CHAIN = 0x0fff_ffff;
const MAX_FILE = 2 ** 32 - 1;
const ENTRY = 32;
const ATTR = { readOnly: 0x01, volumeId: 0x08, directory: 0x10, archive: 0x20, longName: 0x0f };

/** Windows' FAT32 cluster size for a volume of this many bytes. */
export function fat32ClusterBytes(volumeBytes: number): number {
  const MB = 1024 ** 2;
  if (volumeBytes <= 260 * MB) return 512;
  if (volumeBytes <= 8 * 1024 * MB) return 4096;
  if (volumeBytes <= 16 * 1024 * MB) return 8192;
  if (volumeBytes <= 32 * 1024 * MB) return 16_384;
  return 32_768;
}

export interface Fat32Geometry {
  sectorSize: number;
  sectorsPerCluster: number;
  clusterBytes: number;
  fatSectors: number;
  clusterCount: number;
  /** The first sector of cluster 2, from the start of the volume. */
  dataSector: number;
}

export function fat32Geometry(sectors: number, sectorSize: number): Fat32Geometry {
  const clusterBytes = Math.max(fat32ClusterBytes(sectors * sectorSize), sectorSize);
  const spc = clusterBytes / sectorSize;
  if (!Number.isInteger(spc) || spc > 128)
    throw new Error(`FAT32 can't use ${clusterBytes}-byte clusters on ${sectorSize}-byte sectors.`);
  // The FAT's size and the number of clusters depend on each other; this settles in a step or two.
  let fatSectors = 1;
  for (let i = 0; i < 16; i++) {
    const clusters = Math.floor((sectors - RESERVED_SECTORS - FAT_COUNT * fatSectors) / spc);
    const need = fatSectorsFor(clusters + 2, sectorSize);
    if (need <= fatSectors) break;
    fatSectors = need;
  }
  const dataSector = RESERVED_SECTORS + FAT_COUNT * fatSectors;
  const clusterCount = Math.floor((sectors - dataSector) / spc);
  if (clusterCount < MIN_CLUSTERS)
    throw new Error(
      `${sectors * sectorSize} bytes is too small for FAT32 (${clusterCount} clusters, ${MIN_CLUSTERS} needed).`,
    );
  if (clusterCount > MAX_CLUSTERS)
    throw new Error(`${sectors * sectorSize} bytes is too big for FAT32.`);
  return {
    sectorSize,
    sectorsPerCluster: spc,
    clusterBytes,
    fatSectors,
    clusterCount,
    dataSector,
  };
}

// ── Names ──────────────────────────────────────────────────────────────────────

/** Characters a short (8.3) name may hold besides letters and digits. */
const SHORT_EXTRA = "$%'-_@~`!(){}^#&";

const shortChar = (c: string): boolean => /[A-Z0-9]/.test(c) || SHORT_EXTRA.includes(c);

/** The 11 bytes of an 8.3 name: the base padded to 8, the extension to 3. */
function packShort(base: string, ext: string): Uint8Array {
  const b = Buffer.alloc(11, 0x20);
  b.write(base, 0, "latin1");
  b.write(ext, 8, "latin1");
  return b;
}

export interface FatName {
  short: Uint8Array;
  /** The name needs long-name entries: it isn't an upper-case 8.3 name. */
  long: boolean;
}

/**
 * The short name for `name` in a folder whose short names are `taken`, as
 * Windows makes them: the name itself when it is already an upper-case 8.3
 * name, else the cleaned-up upper-case name with a "~n" tail where it lost
 * anything or clashes.
 */
export function shortNameFor(name: string, taken: Set<string>): FatName {
  if (!validName(name)) throw new Error(`"${name}" can't be a file name on a FAT32 drive.`);
  const dot = name.lastIndexOf(".");
  const hasExt = dot > 0;
  const base = hasExt ? name.slice(0, dot) : name;
  const ext = hasExt ? name.slice(dot + 1) : "";
  const upper = name.toUpperCase();
  const exact =
    upper === name &&
    base.length >= 1 &&
    base.length <= 8 &&
    ext.length <= 3 &&
    [...base].every(shortChar) &&
    [...ext].every(shortChar);
  const key = (s: Uint8Array) => Buffer.from(s).toString("latin1");
  if (exact) {
    const s = packShort(base, ext);
    if (!taken.has(key(s))) {
      taken.add(key(s));
      return { short: s, long: false };
    }
  }

  const clean = (s: string) =>
    [...s.toUpperCase().replace(/[ .]/g, "")].map((c) => (shortChar(c) ? c : "_")).join("");
  let lossy = false;
  const cleanBase = clean(base);
  const cleanExt = clean(ext);
  if (cleanBase !== base.toUpperCase() || cleanExt !== ext.toUpperCase()) lossy = true;
  const b = cleanBase || "_";
  const e = cleanExt.slice(0, 3);
  if (b.length > 8 || cleanExt.length > 3) lossy = true;

  // Only case differs and the name is free: no tail, as Windows does.
  if (!lossy && b.length <= 8) {
    const s = packShort(b, e);
    if (!taken.has(key(s))) {
      taken.add(key(s));
      return { short: s, long: true };
    }
  }
  for (let n = 1; n < 1_000_000; n++) {
    const tail = `~${n}`;
    const s = packShort(b.slice(0, 8 - tail.length) + tail, e);
    if (!taken.has(key(s))) {
      taken.add(key(s));
      return { short: s, long: true };
    }
  }
  throw new Error(`No free short name for "${name}".`);
}

/** The checksum of a short name, carried in each of its long-name entries. */
export function shortNameChecksum(short: Uint8Array): number {
  let sum = 0;
  for (const byte of short) sum = (((sum & 1) << 7) + (sum >> 1) + byte) & 0xff;
  return sum;
}

/** The long-name entries for `name`, in the order they sit before the short entry. */
function longEntries(name: string, checksum: number): Buffer[] {
  const units: number[] = [];
  for (let i = 0; i < name.length; i++) units.push(name.charCodeAt(i));
  const count = Math.ceil(units.length / 13);
  if (units.length % 13 !== 0) units.push(0);
  while (units.length < count * 13) units.push(0xffff);
  const slots = [1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30];
  const entries: Buffer[] = [];
  for (let n = count; n >= 1; n--) {
    const e = Buffer.alloc(ENTRY);
    e[0] = n | (n === count ? 0x40 : 0);
    e[11] = ATTR.longName;
    e[13] = checksum;
    for (let i = 0; i < 13; i++) e.writeUInt16LE(units[(n - 1) * 13 + i] ?? 0xffff, slots[i] ?? 0);
    entries.push(e);
  }
  return entries;
}

// ── Entries ────────────────────────────────────────────────────────────────────

/** FAT's date and time: local time, two-second steps. */
function fatStamp(d: Date): { date: number; time: number } {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
  };
}

function shortEntry(
  short: Uint8Array,
  attr: number,
  cluster: number,
  size: number,
  stamp: { date: number; time: number },
): Buffer {
  const e = Buffer.alloc(ENTRY);
  Buffer.from(short).copy(e, 0);
  e[11] = attr;
  e.writeUInt16LE(stamp.time, 14);
  e.writeUInt16LE(stamp.date, 16);
  e.writeUInt16LE(stamp.date, 18);
  e.writeUInt16LE((cluster >>> 16) & 0xffff, 20);
  e.writeUInt16LE(stamp.time, 22);
  e.writeUInt16LE(stamp.date, 24);
  e.writeUInt16LE(cluster & 0xffff, 26);
  e.writeUInt32LE(size, 28);
  return e;
}

interface Placed {
  entry: VolumeEntry;
  name: FatName;
  first: number;
  clusters: number;
  /** For a folder: what is in it. */
  children?: Placed[];
}

/** Short names for a folder's entries, and how many 32-byte entries it needs. */
function nameFolder(dir: VolumeDir, isRoot: boolean): { names: FatName[]; entryCount: number } {
  const taken = new Set<string>([".          ", "..         "]);
  const names = dir.entries.map((e) => shortNameFor(e.name, taken));
  let entryCount = isRoot ? 1 : 2; // the volume label, or "." and ".."
  dir.entries.forEach((e, i) => {
    entryCount += 1 + (names[i]?.long ? Math.ceil(e.name.length / 13) : 0);
  });
  return { names, entryCount };
}

/** Give every folder and file its run of clusters, folders before what is in them. */
function place(
  dir: VolumeDir,
  isRoot: boolean,
  g: Fat32Geometry,
  next: { cluster: number },
): { first: number; clusters: number; children: Placed[] } {
  const { names, entryCount } = nameFolder(dir, isRoot);
  const clusters = Math.max(1, Math.ceil((entryCount * ENTRY) / g.clusterBytes));
  const first = next.cluster;
  next.cluster += clusters;
  const children: Placed[] = [];
  dir.entries.forEach((entry, i) => {
    const name = names[i] as FatName;
    if (entry.kind === "file") {
      if (entry.size > MAX_FILE)
        throw new Error(`${entry.name} is bigger than FAT32's 4 GB limit for one file.`);
      const n = Math.ceil(entry.size / g.clusterBytes);
      children.push({ entry, name, first: n ? next.cluster : 0, clusters: n });
      next.cluster += n;
    } else {
      children.push({ entry, name, first: 0, clusters: 0 });
    }
  });
  // Folders' own runs come after this folder's files, depth first.
  for (const c of children) {
    if (c.entry.kind !== "dir") continue;
    const sub = place(c.entry, false, g, next);
    c.first = sub.first;
    c.clusters = sub.clusters;
    c.children = sub.children;
  }
  return { first, clusters, children };
}

function folderBytes(
  children: Placed[],
  self: number,
  parent: number | null,
  clusters: number,
  g: Fat32Geometry,
  label: Uint8Array,
  stamp: { date: number; time: number },
): Buffer {
  const parts: Buffer[] = [];
  if (parent === null) {
    parts.push(shortEntry(label, ATTR.volumeId, 0, 0, stamp));
  } else {
    parts.push(shortEntry(packShort(".", ""), ATTR.directory, self, 0, stamp));
    parts.push(shortEntry(packShort("..", ""), ATTR.directory, parent, 0, stamp));
  }
  for (const c of children) {
    if (c.name.long) parts.push(...longEntries(c.entry.name, shortNameChecksum(c.name.short)));
    const isDir = c.entry.kind === "dir";
    parts.push(
      shortEntry(
        c.name.short,
        isDir ? ATTR.directory : ATTR.archive,
        c.first,
        c.entry.kind === "file" ? c.entry.size : 0,
        stamp,
      ),
    );
  }
  const out = Buffer.alloc(clusters * g.clusterBytes);
  Buffer.concat(parts).copy(out, 0);
  return out;
}

/** The volume label as the 11 bytes FAT keeps it in. */
function labelBytes(label: string): Uint8Array {
  const l = label.toUpperCase();
  if (l.length > 11 || ![...l].every((c) => shortChar(c) || c === " "))
    throw new Error(`"${label}" can't be a FAT32 volume label.`);
  return Buffer.from(l.padEnd(11, " "), "latin1");
}

// ── Writing ────────────────────────────────────────────────────────────────────

function bootSector(g: Fat32Geometry, o: VolumeOptions, label: Uint8Array, serial: number): Buffer {
  const b = Buffer.alloc(g.sectorSize);
  b.set([0xeb, 0x58, 0x90], 0);
  b.write("MSWIN4.1", 3, "latin1");
  b.writeUInt16LE(g.sectorSize, 11);
  b[13] = g.sectorsPerCluster;
  b.writeUInt16LE(RESERVED_SECTORS, 14);
  b[16] = FAT_COUNT;
  b[21] = 0xf8; // fixed disk
  b.writeUInt16LE(63, 24); // sectors per track and heads: the values tools write for USB disks
  b.writeUInt16LE(255, 26);
  b.writeUInt32LE(o.firstLba >>> 0, 28);
  b.writeUInt32LE(o.sectors, 32);
  b.writeUInt32LE(g.fatSectors, 36);
  b.writeUInt32LE(2, 44); // the root folder's cluster
  b.writeUInt16LE(FSINFO_SECTOR, 48);
  b.writeUInt16LE(BACKUP_BOOT_SECTOR, 50);
  b[64] = 0x80;
  b[66] = 0x29;
  b.writeUInt32LE(serial >>> 0, 67);
  Buffer.from(label).copy(b, 71);
  b.write("FAT32   ", 82, "latin1");
  b[510] = 0x55;
  b[511] = 0xaa;
  return b;
}

function fsInfoSector(g: Fat32Geometry, free: number, nextFree: number): Buffer {
  const b = Buffer.alloc(g.sectorSize);
  b.writeUInt32LE(0x4161_5252, 0);
  b.writeUInt32LE(0x6141_7272, 484);
  b.writeUInt32LE(free, 488);
  b.writeUInt32LE(nextFree, 492);
  b.writeUInt32LE(0xaa55_0000, 508);
  return b;
}

/** Pad to whole sectors, for a raw device. */
function wholeSectors(bytes: Buffer, sectorSize: number): Buffer {
  const whole = Math.ceil(bytes.length / sectorSize) * sectorSize;
  if (whole === bytes.length) return bytes;
  const out = Buffer.alloc(whole);
  bytes.copy(out);
  return out;
}

/** Write a FAT32 file system holding `root` onto the partition. */
export function writeFat32Volume(o: VolumeOptions): Fat32Geometry {
  const ss = o.disk.sectorSize;
  const g = fat32Geometry(o.sectors, ss);
  const label = labelBytes(o.label);
  const serial = o.serial ?? randomSerial();
  const stamp = fatStamp(o.now ?? new Date());
  const base = o.firstLba * ss;
  const clusterOffset = (c: number) => base + (g.dataSector + (c - 2) * g.sectorsPerCluster) * ss;

  const next = { cluster: 2 };
  const root = place(o.root, true, g, next);
  const used = next.cluster - 2;
  if (used > g.clusterCount)
    throw new Error(
      `The files need ${used * g.clusterBytes} bytes; the partition has room for ${g.clusterCount * g.clusterBytes}.`,
    );

  // Reserved sectors and both FATs start as zeros.
  zeroRange(o.disk, base, g.dataSector * ss);
  const boot = bootSector(g, o, label, serial);
  const info = fsInfoSector(g, g.clusterCount - used, next.cluster);
  for (const at of [0, BACKUP_BOOT_SECTOR]) {
    o.disk.write(base + at * ss, boot);
    o.disk.write(base + (at + FSINFO_SECTOR) * ss, info);
  }

  const runs: { first: number; count: number }[] = [{ first: root.first, count: root.clusters }];
  const folders: { children: Placed[]; first: number; clusters: number; parent: number | null }[] =
    [{ children: root.children, first: root.first, clusters: root.clusters, parent: null }];
  const files: Placed[] = [];
  const walk = (children: Placed[], self: number) => {
    for (const c of children) {
      if (c.clusters > 0) runs.push({ first: c.first, count: c.clusters });
      if (c.entry.kind === "file") files.push(c);
      else {
        // ".." of a folder in the root names cluster 0.
        folders.push({
          children: c.children ?? [],
          first: c.first,
          clusters: c.clusters,
          parent: self === root.first ? 0 : self,
        });
        walk(c.children ?? [], c.first);
      }
    }
  };
  walk(root.children, root.first);

  const fat = wholeSectors(
    fatChains(next.cluster, runs, [0x0fff_fff8, 0x0fff_ffff], END_OF_CHAIN),
    ss,
  );
  for (let i = 0; i < FAT_COUNT; i++)
    o.disk.write(base + (RESERVED_SECTORS + i * g.fatSectors) * ss, fat);

  for (const f of folders) {
    o.disk.write(
      clusterOffset(f.first),
      folderBytes(f.children, f.first, f.parent, f.clusters, g, label, stamp),
    );
  }

  const total = totalBytes(o.root);
  let done = 0;
  for (const f of files) {
    if (f.entry.kind !== "file") continue;
    streamFile(f.entry, o.disk, clusterOffset(f.first), (n) => {
      done += n;
      o.onProgress?.(done, total);
    });
  }
  return g;
}
