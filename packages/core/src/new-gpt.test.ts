import { describe, expect, it } from "vitest";
import { crc32, GPT_BASIC_DATA_TYPE, readGptHeader } from "./gpt-relocation";
import { planNewGpt } from "./new-gpt";

const S = 512;
const GiB = 1024 ** 3;
const diskGuid = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const partitionGuid = Uint8Array.from({ length: 16 }, (_, i) => 0xf0 - i);

function plan(diskBytes: number, maxBytes: number | null = null, sectorSize = S) {
  return planNewGpt({
    diskSectors: BigInt(diskBytes / sectorSize),
    sectorSize,
    label: "BOOTIBLE",
    maxBytes,
    diskGuid,
    partitionGuid,
  });
}

const at = (p: ReturnType<typeof plan>, lba: bigint) => {
  const w = p.writes.find((x) => x.lba === lba);
  if (!w) throw new Error(`no write at LBA ${lba}`);
  return w.bytes;
};

describe("planNewGpt", () => {
  it("puts BOOTIBLE at the first 1 MiB boundary and runs it to the end of a small disk", () => {
    const p = plan(GiB);
    expect(p.partitionStartLba).toBe(2048n);
    const sectors = BigInt(GiB / S);
    expect(p.partitionEndLba).toBe(sectors - 34n);
  });

  it("caps the partition at the plan's size on a larger disk", () => {
    const p = plan(64 * GiB, 32 * GiB);
    expect((p.partitionEndLba - p.partitionStartLba + 1n) * BigInt(S)).toBe(BigInt(32 * GiB));
  });

  it("writes valid primary and backup headers that point at each other", () => {
    const p = plan(GiB);
    const last = BigInt(GiB / S) - 1n;
    const primary = readGptHeader(at(p, 1n));
    const backup = readGptHeader(at(p, last));
    expect(primary).toMatchObject({
      myLba: 1n,
      alternateLba: last,
      entriesLba: 2n,
      entryCount: 128,
      entrySize: 128,
    });
    expect(backup).toMatchObject({ myLba: last, alternateLba: 1n, entriesLba: last - 32n });
    expect(crc32(at(p, 2n), 0, 128 * 128)).toBe(primary.entriesCrc);
    expect(at(p, last - 32n)).toEqual(at(p, 2n));
  });

  it("has one basic-data entry named BOOTIBLE and nothing else", () => {
    const entries = at(plan(GiB), 2n);
    expect(entries.subarray(0, 16)).toEqual(GPT_BASIC_DATA_TYPE);
    expect(entries.subarray(16, 32)).toEqual(partitionGuid);
    const name = new TextDecoder("utf-16le").decode(entries.subarray(56, 128)).replace(/\0+$/, "");
    expect(name).toBe("BOOTIBLE");
    expect(entries.subarray(128).some((b) => b !== 0)).toBe(false);
  });

  it("writes a protective MBR covering the disk", () => {
    const mbr = at(plan(GiB), 0n);
    const v = new DataView(mbr.buffer, mbr.byteOffset);
    expect(mbr[446 + 4]).toBe(0xee);
    expect(v.getUint32(446 + 8, true)).toBe(1);
    expect(v.getUint32(446 + 12, true)).toBe(GiB / S - 1);
    expect([mbr[510], mbr[511]]).toEqual([0x55, 0xaa]);
  });

  it("writes the primary header last", () => {
    const writes = plan(GiB).writes;
    expect(writes.at(-1)?.lba).toBe(1n);
  });

  it("works with 4 KiB sectors", () => {
    const p = plan(GiB, null, 4096);
    expect(p.partitionStartLba).toBe(256n);
    expect(readGptHeader(at(p, 1n)).entriesLba).toBe(2n);
  });

  it("refuses a disk too small for the partition", () => {
    expect(() => plan(32 * 1024 * 1024)).toThrow(/too small/);
  });
});
