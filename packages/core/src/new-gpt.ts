/**
 * A new GPT holding only the BOOTIBLE partition, as pure byte work: the table a
 * media plan with `table: "new-gpt"` asks for (the ROG Ally install stick).
 *
 * The Windows writer gets this table from Initialize-Disk and New-Partition. The
 * other hosts write it themselves from here: macOS's diskutil adds an EFI
 * partition to every GPT it makes, which the Windows-made stick does not have.
 *
 * The layout: a protective MBR, 128 entries of 128 bytes, the partition from the
 * first 1 MiB boundary, as large as the disk allows up to the plan's cap, and
 * the backup table in the disk's last sectors.
 */
import { crc32, GPT_BASIC_DATA_TYPE, type GptRelocation, type GptWrite } from "./gpt-relocation";

const ENTRY_COUNT = 128;
const ENTRY_SIZE = 128;
const HEADER_SIZE = 92;
const MIN_PARTITION_BYTES = 64 * 1024 * 1024;

export interface NewGptInput {
  diskSectors: bigint;
  sectorSize?: number;
  label: string;
  /** The partition's largest size in bytes, or null for the whole disk. */
  maxBytes: number | null;
  /** 16 bytes each, in on-disk order. The caller picks them so the result can be tested. */
  diskGuid: Uint8Array;
  partitionGuid: Uint8Array;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

function header(
  sectorSize: number,
  fields: { myLba: bigint; alternateLba: bigint; entriesLba: bigint },
  shared: { firstUsable: bigint; lastUsable: bigint; diskGuid: Uint8Array; entriesCrc: number },
): Uint8Array {
  const h = new Uint8Array(sectorSize);
  const v = view(h);
  h.set(new TextEncoder().encode("EFI PART"), 0);
  v.setUint32(8, 0x00010000, true);
  v.setUint32(12, HEADER_SIZE, true);
  v.setBigUint64(24, fields.myLba, true);
  v.setBigUint64(32, fields.alternateLba, true);
  v.setBigUint64(40, shared.firstUsable, true);
  v.setBigUint64(48, shared.lastUsable, true);
  h.set(shared.diskGuid, 56);
  v.setBigUint64(72, fields.entriesLba, true);
  v.setUint32(80, ENTRY_COUNT, true);
  v.setUint32(84, ENTRY_SIZE, true);
  v.setUint32(88, shared.entriesCrc, true);
  v.setUint32(16, crc32(h, 0, HEADER_SIZE), true);
  return h;
}

function protectiveMbr(sectorSize: number, diskSectors: bigint): Uint8Array {
  const mbr = new Uint8Array(sectorSize);
  const v = view(mbr);
  const size = diskSectors - 1n > 0xffffffffn ? 0xffffffffn : diskSectors - 1n;
  mbr.set([0x00, 0x00, 0x02, 0x00, 0xee, 0xff, 0xff, 0xff], 446);
  v.setUint32(446 + 8, 1, true);
  v.setUint32(446 + 12, Number(size), true);
  mbr[510] = 0x55;
  mbr[511] = 0xaa;
  return mbr;
}

/** Plan the writes for a new table. Nothing is written here. */
export function planNewGpt(input: NewGptInput): GptRelocation {
  const sectorSize = input.sectorSize ?? 512;
  const sector = BigInt(sectorSize);
  if (input.diskGuid.length !== 16 || input.partitionGuid.length !== 16) {
    throw new Error("The disk and partition GUIDs must be 16 bytes.");
  }
  if (input.label.length > 36) throw new Error("A GPT partition name is at most 36 characters.");

  const entrySectors = BigInt(Math.ceil((ENTRY_COUNT * ENTRY_SIZE) / sectorSize));
  const backupHeaderLba = input.diskSectors - 1n;
  const backupEntriesLba = backupHeaderLba - entrySectors;
  const firstUsable = 2n + entrySectors;
  const lastUsable = backupEntriesLba - 1n;
  const align = BigInt(1024 * 1024) / sector;
  const start = ((firstUsable + align - 1n) / align) * align;
  let end = lastUsable;
  if (input.maxBytes !== null) {
    const capped = start + BigInt(input.maxBytes) / sector - 1n;
    if (capped < end) end = capped;
  }
  if (start > lastUsable || (end - start + 1n) * sector < BigInt(MIN_PARTITION_BYTES)) {
    throw new Error("The disk is too small for the BOOTIBLE partition.");
  }

  const entries = new Uint8Array(Number(entrySectors) * sectorSize);
  const ev = view(entries);
  entries.set(GPT_BASIC_DATA_TYPE, 0);
  entries.set(input.partitionGuid, 16);
  ev.setBigUint64(32, start, true);
  ev.setBigUint64(40, end, true);
  for (let i = 0; i < input.label.length; i++)
    ev.setUint16(56 + i * 2, input.label.charCodeAt(i), true);
  const entriesCrc = crc32(entries, 0, ENTRY_COUNT * ENTRY_SIZE);

  const shared = { firstUsable, lastUsable, diskGuid: input.diskGuid, entriesCrc };
  const writes: GptWrite[] = [
    { lba: backupEntriesLba, bytes: entries },
    {
      lba: backupHeaderLba,
      bytes: header(
        sectorSize,
        { myLba: backupHeaderLba, alternateLba: 1n, entriesLba: backupEntriesLba },
        shared,
      ),
    },
    { lba: 0n, bytes: protectiveMbr(sectorSize, input.diskSectors) },
    { lba: 2n, bytes: entries },
    // Primary header last, as in planGptRelocation.
    {
      lba: 1n,
      bytes: header(
        sectorSize,
        { myLba: 1n, alternateLba: backupHeaderLba, entriesLba: 2n },
        shared,
      ),
    },
  ];
  return { writes, partitionStartLba: start, partitionEndLba: end };
}
