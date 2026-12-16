import { describe, expect, it } from "vitest";
import type { RawDisk } from "./plan-table";
import { READ_BACK_FAILED, withReadBack } from "./read-back";

const SECTOR = 512;

/** A disk in memory, whose bytes a test can change behind the writer's back. */
function memoryDisk(sectors: number): { bytes: Buffer; disk: RawDisk; reads: number[] } {
  const bytes = Buffer.alloc(sectors * SECTOR);
  const reads: number[] = [];
  return {
    bytes,
    reads,
    disk: {
      sectorSize: SECTOR,
      sectors: BigInt(sectors),
      read: (offset, length) => {
        reads.push(offset);
        return Buffer.from(bytes.subarray(offset, offset + length));
      },
      write: (offset, b) => bytes.set(b, offset),
    },
  };
}

const filled = (sectors: number, value: number) => Buffer.alloc(sectors * SECTOR, value);

describe("withReadBack", () => {
  it("passes a drive that gives back what was written, and reports how far it is", () => {
    const m = memoryDisk(8192);
    const b = withReadBack(m.disk);
    b.disk.write(0, filled(5000, 1));
    b.disk.write(6000 * SECTOR, filled(2, 2));
    const seen: Array<[number, number]> = [];
    b.verify((done, total) => seen.push([done, total]));
    expect(seen.at(-1)).toEqual([5002 * SECTOR, 5002 * SECTOR]);
    expect(seen.length).toBeGreaterThan(2);
  });

  it("fails on one changed byte and says where", () => {
    const m = memoryDisk(64);
    const b = withReadBack(m.disk);
    b.disk.write(0, filled(10, 7));
    m.bytes[3 * SECTOR + 9] = 8;
    expect(() => b.verify()).toThrow(`${READ_BACK_FAILED} at byte ${3 * SECTOR}`);
  });

  it("fails when the drive stops responding, keeping what the system said", () => {
    const m = memoryDisk(64);
    const b = withReadBack({
      ...m.disk,
      read: () => {
        throw new Error("ENXIO: no such device or address, read");
      },
    });
    b.disk.write(0, filled(1, 7));
    expect(() => b.verify()).toThrow(/^Reading the USB drive back failed at byte 0: ENXIO/);
  });

  it("checks the last write where writes overlap, and the rest of the first one", () => {
    const m = memoryDisk(64);
    const b = withReadBack(m.disk);
    b.disk.write(0, filled(10, 1));
    b.disk.write(4 * SECTOR, filled(2, 2));
    expect(() => b.verify()).not.toThrow();
    for (const sector of [3, 4, 6]) {
      const was = m.bytes[sector * SECTOR] as number;
      m.bytes[sector * SECTOR] = 9;
      expect(() => b.verify()).toThrow(`at byte ${sector * SECTOR}`);
      m.bytes[sector * SECTOR] = was;
    }
  });

  it("reads only what was written", () => {
    const m = memoryDisk(64);
    const b = withReadBack(m.disk);
    b.disk.write(20 * SECTOR, filled(1, 3));
    b.verify();
    expect(m.reads).toEqual([20 * SECTOR]);
  });

  it("refuses a write that is not in whole sectors", () => {
    const b = withReadBack(memoryDisk(64).disk);
    expect(() => b.disk.write(1, filled(1, 1))).toThrow(/whole sectors/);
    expect(() => b.disk.write(0, Buffer.alloc(100))).toThrow(/whole sectors/);
  });
});
