/**
 * Reads a USB drive back after writing it and checks it holds what was written.
 *
 * A drive can accept every write and still not give the data back: on 16 Dec
 * 2026 a stick took a whole write without an error, then stopped responding on
 * the first reads, and bootible had already said it was ready. Nothing is
 * mounted for this, so it works on a computer that refuses to mount USB drives.
 *
 * Each sector's checksum is kept as it is written. A later write over the same
 * sectors replaces theirs, so only what should be on the drive at the end is
 * checked.
 */
import { crc32 } from "node:zlib";
import type { RawDisk } from "./plan-table";

/** Starts every read-back failure. errors.ts looks for it to word the message. */
export const READ_BACK_FAILED = "Reading the USB drive back failed";

/** How much is read at a time. */
const READ_BYTES = 1024 * 1024;

/** Consecutive sectors, with the checksum of each. */
interface Run {
  start: number;
  sums: Uint32Array;
}

export interface ReadBack {
  /** The drive to write through. */
  disk: RawDisk;
  /** Read back everything written and throw if any of it is missing or different. */
  verify(onProgress?: (done: number, total: number) => void): void;
}

export function withReadBack(target: RawDisk): ReadBack {
  const { sectorSize } = target;
  let runs: Run[] = [];

  const record = (offset: number, bytes: Uint8Array): void => {
    if (offset % sectorSize !== 0 || bytes.length % sectorSize !== 0) {
      throw new Error(`A write of ${bytes.length} bytes at ${offset} is not in whole sectors.`);
    }
    const start = offset / sectorSize;
    const sums = new Uint32Array(bytes.length / sectorSize);
    for (let i = 0; i < sums.length; i++) {
      sums[i] = crc32(bytes.subarray(i * sectorSize, (i + 1) * sectorSize));
    }
    const end = start + sums.length;
    runs = runs.flatMap((r) => {
      const rEnd = r.start + r.sums.length;
      if (r.start >= end || rEnd <= start) return [r];
      const parts: Run[] = [];
      if (r.start < start) {
        parts.push({ start: r.start, sums: r.sums.subarray(0, start - r.start) });
      }
      if (rEnd > end) parts.push({ start: end, sums: r.sums.subarray(end - r.start) });
      return parts;
    });
    if (sums.length > 0) runs.push({ start, sums });
  };

  return {
    disk: {
      ...target,
      write(offset, bytes) {
        record(offset, bytes);
        target.write(offset, bytes);
      },
    },
    verify(onProgress) {
      const total = runs.reduce((sum, r) => sum + r.sums.length * sectorSize, 0);
      const step = Math.max(1, Math.floor(READ_BYTES / sectorSize));
      let done = 0;
      for (const r of [...runs].sort((a, b) => a.start - b.start)) {
        for (let at = 0; at < r.sums.length; at += step) {
          const count = Math.min(step, r.sums.length - at);
          const offset = (r.start + at) * sectorSize;
          let bytes: Uint8Array;
          try {
            bytes = target.read(offset, count * sectorSize);
          } catch (error) {
            throw new Error(`${READ_BACK_FAILED} at byte ${offset}: ${(error as Error).message}`);
          }
          for (let i = 0; i < count; i++) {
            if (crc32(bytes.subarray(i * sectorSize, (i + 1) * sectorSize)) !== r.sums[at + i]) {
              throw new Error(
                `${READ_BACK_FAILED} at byte ${offset + i * sectorSize}: it holds different data from what was written.`,
              );
            }
          }
          done += count * sectorSize;
          onProgress?.(done, total);
        }
      }
    },
  };
}
