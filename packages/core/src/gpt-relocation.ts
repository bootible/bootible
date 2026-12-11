/**
 * The GPT change for the Steam Deck reimage stick, as pure byte work.
 *
 * Writing the SteamOS recovery image raw onto a larger stick leaves a GPT that
 * describes the image, not the stick. This moves the backup structures to the
 * real end of the disk, extends LastUsableLBA, adds a BOOTIBLE basic-data entry
 * in the freed space, stretches the protective MBR and zeroes the stale backup
 * the image left behind. The image's own partitions are never touched.
 *
 * It gives the same writes as Get-GptRelocationPlan in
 * packages/app/resources/deck-gpt.ps1, which the Windows writer runs. Hosts
 * other than Windows use this one.
 */

/** GPT type GUID for basic data (EBD0A0A2-B9E5-4433-87C0-68B6B72699C7), as stored on disk. */
export const GPT_BASIC_DATA_TYPE = guidBytes("EBD0A0A2-B9E5-4433-87C0-68B6B72699C7");

const MIN_PARTITION_BYTES = 64 * 1024 * 1024;

export interface GptWrite {
  lba: bigint;
  bytes: Uint8Array;
}

export interface GptRelocation {
  /** In the order they must be applied: the primary header is last. */
  writes: GptWrite[];
  partitionStartLba: bigint;
  partitionEndLba: bigint;
}

export interface GptRelocationInput {
  mbr: Uint8Array;
  primaryHeader: Uint8Array;
  entries: Uint8Array;
  diskSectors: bigint;
  sectorSize?: number;
  label?: string;
  /** 16 bytes, in on-disk order. The caller picks it so the result can be tested. */
  partitionGuid: Uint8Array;
}

let crcTable: Uint32Array | null = null;

export function crc32(bytes: Uint8Array, offset = 0, count = bytes.length - offset): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = offset; i < offset + count; i++) {
    crc = (crcTable[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** A GUID string in the mixed-endian byte order GPT stores (and .NET's Guid.ToByteArray gives). */
export function guidBytes(guid: string): Uint8Array {
  const hex = guid.replace(/-/g, "");
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error(`Not a GUID: ${guid}`);
  const b = Uint8Array.from(hex.match(/../g)?.map((h) => Number.parseInt(h, 16)) ?? []);
  return Uint8Array.from([
    b[3],
    b[2],
    b[1],
    b[0],
    b[5],
    b[4],
    b[7],
    b[6],
    ...b.slice(8),
  ] as number[]);
}

/**
 * A copy that owns its bytes. Callers often pass Node Buffers, whose slice()
 * is a view of the same memory, so slice() would change the caller's bytes.
 */
const copyOf = (b: Uint8Array): Uint8Array => new Uint8Array(b);

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

interface GptHeader {
  headerSize: number;
  myLba: bigint;
  alternateLba: bigint;
  entriesLba: bigint;
  entryCount: number;
  entrySize: number;
  entriesCrc: number;
}

function setHeaderCrc(header: Uint8Array): void {
  const v = view(header);
  v.setUint32(16, 0, true);
  v.setUint32(16, crc32(header, 0, v.getUint32(12, true)), true);
}

export function readGptHeader(sector: Uint8Array): GptHeader {
  const sig = String.fromCharCode(...sector.slice(0, 8));
  if (sig !== "EFI PART") throw new Error(`No GPT header found (signature '${sig}').`);
  const v = view(sector);
  const headerSize = v.getUint32(12, true);
  const copy = copyOf(sector);
  view(copy).setUint32(16, 0, true);
  if (crc32(copy, 0, headerSize) !== v.getUint32(16, true))
    throw new Error("GPT header CRC mismatch.");
  return {
    headerSize,
    myLba: v.getBigUint64(24, true),
    alternateLba: v.getBigUint64(32, true),
    entriesLba: v.getBigUint64(72, true),
    entryCount: v.getUint32(80, true),
    entrySize: v.getUint32(84, true),
    entriesCrc: v.getUint32(88, true),
  };
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** Plan the writes. Nothing is written here. */
export function planGptRelocation(input: GptRelocationInput): GptRelocation {
  const sectorSize = input.sectorSize ?? 512;
  const sector = BigInt(sectorSize);
  const label = input.label ?? "BOOTIBLE";
  if (input.partitionGuid.length !== 16) throw new Error("The partition GUID must be 16 bytes.");
  const h = readGptHeader(input.primaryHeader);
  if (h.myLba !== 1n) throw new Error("Primary GPT header is not at LBA 1.");
  const arrayBytes = h.entryCount * h.entrySize;
  if (input.entries.length < arrayBytes) throw new Error("Entry array truncated.");
  if (crc32(input.entries, 0, arrayBytes) !== h.entriesCrc)
    throw new Error("GPT entry array CRC mismatch.");

  const entrySectors = ceilDiv(BigInt(arrayBytes), sector);
  const backupHeaderLba = input.diskSectors - 1n;
  const backupEntriesLba = backupHeaderLba - entrySectors;
  const lastUsable = backupEntriesLba - 1n;
  if (h.alternateLba > backupHeaderLba) throw new Error("Image is larger than the target disk.");

  const ev = view(input.entries);
  let maxEnd = 0n;
  let freeSlot = -1;
  for (let i = 0; i < h.entryCount; i++) {
    const o = i * h.entrySize;
    if (input.entries.subarray(o, o + 16).every((b) => b === 0)) {
      if (freeSlot < 0) freeSlot = i;
      continue;
    }
    maxEnd = max(maxEnd, ev.getBigUint64(o + 40, true));
  }
  if (freeSlot < 0) throw new Error("No free GPT entry for the BOOTIBLE partition.");
  // The old backup structures sit just past the image; start beyond them, 1 MiB aligned.
  const floor = max(maxEnd, h.alternateLba) + 1n;
  const align = BigInt(1024 * 1024) / sector;
  const start = ceilDiv(floor, align) * align;
  if (start > lastUsable || lastUsable - start + 1n < BigInt(MIN_PARTITION_BYTES) / sector) {
    throw new Error("Not enough free space on the disk for the BOOTIBLE partition.");
  }

  const newEntries = new Uint8Array(Number(entrySectors) * sectorSize);
  newEntries.set(input.entries.subarray(0, arrayBytes));
  const o = freeSlot * h.entrySize;
  newEntries.set(GPT_BASIC_DATA_TYPE, o);
  newEntries.set(input.partitionGuid, o + 16);
  const nv = view(newEntries);
  nv.setBigUint64(o + 32, start, true);
  nv.setBigUint64(o + 40, lastUsable, true);
  nv.setBigUint64(o + 48, 0n, true);
  const name = new Uint8Array(label.length * 2);
  for (let i = 0; i < label.length; i++) view(name).setUint16(i * 2, label.charCodeAt(i), true);
  newEntries.set(name.subarray(0, 72), o + 56);
  const entriesCrc = crc32(newEntries, 0, arrayBytes);

  const primary = copyOf(input.primaryHeader);
  view(primary).setBigUint64(32, backupHeaderLba, true);
  view(primary).setBigUint64(48, lastUsable, true);
  view(primary).setUint32(88, entriesCrc, true);
  setHeaderCrc(primary);

  const backup = copyOf(primary);
  view(backup).setBigUint64(24, backupHeaderLba, true);
  view(backup).setBigUint64(32, 1n, true);
  view(backup).setBigUint64(72, backupEntriesLba, true);
  setHeaderCrc(backup);

  const writes: GptWrite[] = [];
  if (h.alternateLba !== backupHeaderLba) {
    writes.push({
      lba: h.alternateLba - entrySectors,
      bytes: new Uint8Array((Number(entrySectors) + 1) * sectorSize),
    });
  }
  const mbr = copyOf(input.mbr);
  if (mbr[446 + 4] === 0xee) {
    const size = input.diskSectors - 1n > 0xffffffffn ? 0xffffffffn : input.diskSectors - 1n;
    view(mbr).setUint32(446 + 12, Number(size), true);
    writes.push({ lba: 0n, bytes: mbr });
  }
  writes.push({ lba: h.entriesLba, bytes: newEntries });
  writes.push({ lba: backupEntriesLba, bytes: newEntries });
  writes.push({ lba: backupHeaderLba, bytes: backup });
  // Primary header last: until it lands, the old (consistent) primary still describes the image.
  writes.push({ lba: 1n, bytes: primary });

  return { writes, partitionStartLba: start, partitionEndLba: lastUsable };
}

/** How many sectors of entries follow the header, so a caller knows how much to read. */
export function gptEntrySectors(primaryHeader: Uint8Array, sectorSize = 512): number {
  const h = readGptHeader(primaryHeader);
  return Math.ceil((h.entryCount * h.entrySize) / sectorSize);
}
