/**
 * An exFAT file system written straight onto a partition, with every file on
 * it, by bootible itself: no newfs_exfat, no mount. See volume-files.ts for why.
 *
 * Layout and field values follow Microsoft's "exFAT file system specification"
 * (the boot region and its checksum, the FAT, the allocation bitmap, the
 * up-case table, and the file, stream extension and file name entries), with
 * the cluster sizes Windows picks when it formats exFAT. Each file and folder
 * gets its clusters in one run, and the FAT chains them too, so a reader that
 * follows the FAT and one that trusts the run both find the same bytes.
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

const BOOT_REGION_SECTORS = 12;
const ENTRY = 32;
const END_OF_CHAIN = 0xffff_ffff;
const TYPE = {
  bitmap: 0x81,
  upcase: 0x82,
  label: 0x83,
  file: 0x85,
  stream: 0xc0,
  name: 0xc1,
};
const ATTR = { directory: 0x10, archive: 0x20 };
/** AllocationPossible: the entry's clusters are described by its FAT chain. */
const ALLOCATION_POSSIBLE = 0x01;
const NAME_CHARS_PER_ENTRY = 15;

/** Windows' exFAT cluster size for a volume of this many bytes. */
export function exfatClusterBytes(volumeBytes: number): number {
  const MB = 1024 ** 2;
  if (volumeBytes <= 256 * MB) return 4096;
  if (volumeBytes <= 32 * 1024 * MB) return 32_768;
  return 131_072;
}

export interface ExfatGeometry {
  sectorSize: number;
  sectorsPerCluster: number;
  clusterBytes: number;
  fatOffset: number;
  fatLength: number;
  clusterHeapOffset: number;
  clusterCount: number;
}

const log2 = (n: number): number => {
  const s = Math.log2(n);
  if (!Number.isInteger(s)) throw new Error(`${n} is not a power of two.`);
  return s;
};

export function exfatGeometry(sectors: number, sectorSize: number): ExfatGeometry {
  log2(sectorSize);
  const clusterBytes = Math.max(exfatClusterBytes(sectors * sectorSize), sectorSize);
  const spc = clusterBytes / sectorSize;
  // The FAT and the cluster heap start on a 1 MB boundary, as Windows lays them out.
  const align = Math.max(1, (1024 * 1024) / sectorSize);
  const up = (n: number, to: number) => Math.ceil(n / to) * to;
  const fatOffset = up(BOOT_REGION_SECTORS * 2, align);
  let fatLength = 1;
  let clusterHeapOffset = 0;
  let clusterCount = 0;
  for (let i = 0; i < 16; i++) {
    clusterHeapOffset = up(fatOffset + fatLength, align);
    clusterCount = Math.floor((sectors - clusterHeapOffset) / spc);
    const need = fatSectorsFor(clusterCount + 2, sectorSize);
    if (need <= fatLength) break;
    fatLength = need;
  }
  if (clusterCount < 16) throw new Error(`${sectors * sectorSize} bytes is too small for exFAT.`);
  return {
    sectorSize,
    sectorsPerCluster: spc,
    clusterBytes,
    fatOffset,
    fatLength,
    clusterHeapOffset,
    clusterCount,
  };
}

// ── Checksums and the up-case table ───────────────────────────────────────────

/** The boot region's checksum: sectors 0 to 10, less VolumeFlags and PercentInUse. */
export function bootChecksum(region: Uint8Array, sectorSize: number): number {
  let sum = 0;
  for (let i = 0; i < sectorSize * 11; i++) {
    if (i === 106 || i === 107 || i === 112) continue;
    sum = ((sum & 1 ? 0x8000_0000 : 0) + (sum >>> 1) + (region[i] ?? 0)) >>> 0;
  }
  return sum;
}

/** The up-case table's checksum, kept in its directory entry. */
export function tableChecksum(bytes: Uint8Array): number {
  let sum = 0;
  for (const b of bytes) sum = ((sum & 1 ? 0x8000_0000 : 0) + (sum >>> 1) + b) >>> 0;
  return sum;
}

/** A file entry set's checksum, less the checksum field itself. */
export function entrySetChecksum(set: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < set.length; i++) {
    if (i === 2 || i === 3) continue;
    sum = ((sum & 1 ? 0x8000 : 0) + (sum >> 1) + (set[i] ?? 0)) & 0xffff;
  }
  return sum;
}

/** Upper case of one UTF-16 code unit, or itself where that isn't one unit. */
function upcase(unit: number): number {
  if (unit >= 0xd800 && unit <= 0xdfff) return unit;
  const u = String.fromCharCode(unit).toUpperCase();
  return u.length === 1 ? u.charCodeAt(0) : unit;
}

/** A name's hash, over its up-cased UTF-16 units, kept in the stream extension entry. */
export function nameHash(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    const unit = upcase(name.charCodeAt(i));
    for (const byte of [unit & 0xff, unit >> 8]) {
      hash = ((hash & 1 ? 0x8000 : 0) + (hash >> 1) + byte) & 0xffff;
    }
  }
  return hash;
}

/**
 * The up-case table in the specification's compressed form: each unit's upper
 * case in order, with a run of units that are their own upper case written as
 * 0xFFFF and the run's length.
 */
export function upcaseTable(): Buffer {
  const out: number[] = [];
  let unit = 0;
  while (unit <= 0xffff) {
    let run = 0;
    while (unit + run <= 0xffff && upcase(unit + run) === unit + run) run++;
    if (run >= 2 || unit + run > 0xffff) {
      out.push(0xffff, run);
      unit += run;
    } else if (run === 1) {
      out.push(unit);
      unit++;
    } else {
      out.push(upcase(unit));
      unit++;
    }
  }
  const b = Buffer.alloc(out.length * 2);
  out.forEach((v, i) => {
    b.writeUInt16LE(v, i * 2);
  });
  return b;
}

// ── Entries ────────────────────────────────────────────────────────────────────

/** exFAT's time stamp: the date and time in two-second steps, here in UTC. */
function exfatStamp(d: Date): number {
  const year = Math.min(Math.max(d.getUTCFullYear(), 1980), 2107);
  return (
    (((year - 1980) << 25) |
      ((d.getUTCMonth() + 1) << 21) |
      (d.getUTCDate() << 16) |
      (d.getUTCHours() << 11) |
      (d.getUTCMinutes() << 5) |
      Math.floor(d.getUTCSeconds() / 2)) >>>
    0
  );
}

const nameEntryCount = (name: string) => Math.ceil(name.length / NAME_CHARS_PER_ENTRY);

function checkName(name: string): void {
  if (!validName(name)) throw new Error(`"${name}" can't be a file name on an exFAT drive.`);
}

/** The file, stream extension and file name entries for one file or folder. */
function entrySet(
  name: string,
  isDir: boolean,
  first: number,
  dataLength: number,
  stamp: number,
): Buffer {
  const names = nameEntryCount(name);
  const set = Buffer.alloc(ENTRY * (2 + names));
  set[0] = TYPE.file;
  set[1] = 1 + names;
  set.writeUInt16LE(isDir ? ATTR.directory : ATTR.archive, 4);
  for (const at of [8, 12, 16]) set.writeUInt32LE(stamp, at);
  // Each stamp is UTC: the offset is valid and zero.
  set[22] = 0x80;
  set[23] = 0x80;
  set[24] = 0x80;

  const s = ENTRY;
  set[s] = TYPE.stream;
  set[s + 1] = ALLOCATION_POSSIBLE;
  set[s + 3] = name.length;
  set.writeUInt16LE(nameHash(name), s + 4);
  set.writeBigUInt64LE(BigInt(dataLength), s + 8); // ValidDataLength
  set.writeUInt32LE(first, s + 20);
  set.writeBigUInt64LE(BigInt(dataLength), s + 24);

  for (let n = 0; n < names; n++) {
    const e = ENTRY * (2 + n);
    set[e] = TYPE.name;
    for (let i = 0; i < NAME_CHARS_PER_ENTRY; i++) {
      const unit = name.charCodeAt(n * NAME_CHARS_PER_ENTRY + i);
      if (Number.isNaN(unit)) break;
      set.writeUInt16LE(unit, e + 2 + i * 2);
    }
  }
  set.writeUInt16LE(entrySetChecksum(set), 2);
  return set;
}

interface Placed {
  entry: VolumeEntry;
  first: number;
  clusters: number;
  /** For a folder: what is in it. */
  children?: Placed[];
}

const setBytes = (e: VolumeEntry) => ENTRY * (2 + nameEntryCount(e.name));

/** Give every folder and file its run of clusters, folders before what is in them. */
function place(
  dir: VolumeDir,
  headEntries: number,
  g: ExfatGeometry,
  next: { cluster: number },
): { first: number; clusters: number; children: Placed[] } {
  for (const e of dir.entries) checkName(e.name);
  const bytes = headEntries * ENTRY + dir.entries.reduce((sum, e) => sum + setBytes(e), 0);
  const clusters = Math.max(1, Math.ceil(bytes / g.clusterBytes));
  const first = next.cluster;
  next.cluster += clusters;
  const children: Placed[] = dir.entries.map((entry) => {
    if (entry.kind === "dir") return { entry, first: 0, clusters: 0 };
    const n = Math.ceil(entry.size / g.clusterBytes);
    const placed = { entry, first: n ? next.cluster : 0, clusters: n };
    next.cluster += n;
    return placed;
  });
  for (const c of children) {
    if (c.entry.kind !== "dir") continue;
    const sub = place(c.entry, 0, g, next);
    c.first = sub.first;
    c.clusters = sub.clusters;
    c.children = sub.children;
  }
  return { first, clusters, children };
}

// ── Writing ────────────────────────────────────────────────────────────────────

/** The 12 sectors of a boot region: boot sector, extended boot sectors, OEM, reserved, checksum. */
function bootRegion(
  g: ExfatGeometry,
  o: VolumeOptions,
  rootCluster: number,
  serial: number,
  percentInUse: number,
): Buffer {
  const ss = g.sectorSize;
  const r = Buffer.alloc(ss * BOOT_REGION_SECTORS);
  r.set([0xeb, 0x76, 0x90], 0);
  r.write("EXFAT   ", 3, "latin1");
  r.writeBigUInt64LE(BigInt(o.firstLba), 64);
  r.writeBigUInt64LE(BigInt(o.sectors), 72);
  r.writeUInt32LE(g.fatOffset, 80);
  r.writeUInt32LE(g.fatLength, 84);
  r.writeUInt32LE(g.clusterHeapOffset, 88);
  r.writeUInt32LE(g.clusterCount, 92);
  r.writeUInt32LE(rootCluster, 96);
  r.writeUInt32LE(serial >>> 0, 100);
  r.writeUInt16LE(0x0100, 104); // revision 1.00
  r[108] = log2(ss);
  r[109] = log2(g.sectorsPerCluster);
  r[110] = 1; // one FAT
  r[111] = 0x80;
  r[112] = percentInUse;
  r[510] = 0x55;
  r[511] = 0xaa;
  // Extended boot sectors 1 to 8 end with their signature.
  for (let s = 1; s <= 8; s++) r.writeUInt32LE(0xaa55_0000, s * ss + ss - 4);
  const sum = bootChecksum(r, ss);
  for (let at = 11 * ss; at < 12 * ss; at += 4) r.writeUInt32LE(sum, at);
  return r;
}

/** Write an exFAT file system holding `root` onto the partition. */
export function writeExfatVolume(o: VolumeOptions): ExfatGeometry {
  const ss = o.disk.sectorSize;
  const g = exfatGeometry(o.sectors, ss);
  const serial = o.serial ?? randomSerial();
  const stamp = exfatStamp(o.now ?? new Date());
  if (o.label.length > 11)
    throw new Error(`"${o.label}" is longer than exFAT's 11-character label.`);
  const base = o.firstLba * ss;
  const clusterOffset = (c: number) =>
    base + (g.clusterHeapOffset + (c - 2) * g.sectorsPerCluster) * ss;
  const clustersFor = (bytes: number) => Math.max(1, Math.ceil(bytes / g.clusterBytes));

  // The bitmap and the up-case table come first, then the root folder.
  const upcaseBytes = upcaseTable();
  const bitmapLength = Math.ceil(g.clusterCount / 8);
  const next = { cluster: 2 };
  const bitmap = { first: next.cluster, count: clustersFor(bitmapLength) };
  next.cluster += bitmap.count;
  const upcaseRun = { first: next.cluster, count: clustersFor(upcaseBytes.length) };
  next.cluster += upcaseRun.count;
  const root = place(o.root, 3, g, next); // label, bitmap and up-case entries
  const used = next.cluster - 2;
  if (used > g.clusterCount)
    throw new Error(
      `The files need ${used * g.clusterBytes} bytes; the partition has room for ${g.clusterCount * g.clusterBytes}.`,
    );

  const runs = [bitmap, upcaseRun, { first: root.first, count: root.clusters }];
  const folders: { children: Placed[]; first: number; clusters: number; isRoot: boolean }[] = [
    { children: root.children, first: root.first, clusters: root.clusters, isRoot: true },
  ];
  const files: Placed[] = [];
  const walk = (children: Placed[]) => {
    for (const c of children) {
      if (c.clusters > 0) runs.push({ first: c.first, count: c.clusters });
      if (c.entry.kind === "file") files.push(c);
      else {
        folders.push({
          children: c.children ?? [],
          first: c.first,
          clusters: c.clusters,
          isRoot: false,
        });
        walk(c.children ?? []);
      }
    }
  };
  walk(root.children);

  // Boot regions, main and backup, then the FAT region as zeros before the FAT itself.
  zeroRange(o.disk, base, g.clusterHeapOffset * ss);
  const boot = bootRegion(g, o, root.first, serial, Math.floor((used * 100) / g.clusterCount));
  o.disk.write(base, boot);
  o.disk.write(base + BOOT_REGION_SECTORS * ss, boot);
  const fat = fatChains(next.cluster, runs, [0xffff_fff8, 0xffff_ffff], END_OF_CHAIN);
  o.disk.write(base + g.fatOffset * ss, padded(fat, ss));

  const bits = Buffer.alloc(bitmap.count * g.clusterBytes);
  for (let c = 0; c < used; c++) {
    const i = c >> 3;
    bits[i] = (bits[i] ?? 0) | (1 << (c & 7));
  }
  o.disk.write(clusterOffset(bitmap.first), bits);
  o.disk.write(
    clusterOffset(upcaseRun.first),
    padded(upcaseBytes, upcaseRun.count * g.clusterBytes),
  );

  for (const f of folders) {
    const parts: Buffer[] = [];
    if (f.isRoot) {
      const label = Buffer.alloc(ENTRY);
      label[0] = TYPE.label;
      label[1] = o.label.length;
      for (let i = 0; i < o.label.length; i++)
        label.writeUInt16LE(o.label.charCodeAt(i), 2 + i * 2);
      const bm = Buffer.alloc(ENTRY);
      bm[0] = TYPE.bitmap;
      bm.writeUInt32LE(bitmap.first, 20);
      bm.writeBigUInt64LE(BigInt(bitmapLength), 24);
      const up = Buffer.alloc(ENTRY);
      up[0] = TYPE.upcase;
      up.writeUInt32LE(tableChecksum(upcaseBytes), 4);
      up.writeUInt32LE(upcaseRun.first, 20);
      up.writeBigUInt64LE(BigInt(upcaseBytes.length), 24);
      parts.push(label, bm, up);
    }
    for (const c of f.children) {
      const isDir = c.entry.kind === "dir";
      const length = isDir ? c.clusters * g.clusterBytes : (c.entry as { size: number }).size;
      parts.push(entrySet(c.entry.name, isDir, c.first, length, stamp));
    }
    o.disk.write(clusterOffset(f.first), padded(Buffer.concat(parts), f.clusters * g.clusterBytes));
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

/** Zero-padded to `length` bytes, or to whole sectors when `length` is a sector size. */
function padded(bytes: Buffer, length: number): Buffer {
  const whole = length >= bytes.length ? length : Math.ceil(bytes.length / length) * length;
  if (whole === bytes.length) return bytes;
  const out = Buffer.alloc(whole);
  bytes.copy(out);
  return out;
}
