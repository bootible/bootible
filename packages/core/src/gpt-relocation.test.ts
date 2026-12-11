import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  crc32,
  GPT_BASIC_DATA_TYPE,
  gptEntrySectors,
  guidBytes,
  planGptRelocation,
  readGptHeader,
} from "./gpt-relocation";

const S = 512;
const IMG_SECTORS = 8192; // a 4 MiB "recovery image"
const DISK_SECTORS = 409600n; // a 200 MiB "USB stick"
const ESP = "C12A7328-F81F-11D2-BA4B-00A0C93EC93B";
const LINUX = "0FC63DAF-8483-4772-8E79-3D69D8477DE4";
const PART_GUID = guidBytes("11223344-5566-7788-99AA-BBCCDDEEFF00");

const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

function headerCrc(h: Uint8Array): void {
  dv(h).setUint32(16, 0, true);
  dv(h).setUint32(16, crc32(h, 0, 92), true);
}

/** A self-consistent GPT image (protective MBR, primary and backup at the image's end, two partitions). */
function testImage(): Uint8Array {
  const img = new Uint8Array(IMG_SECTORS * S);
  img[446 + 4] = 0xee;
  dv(img).setUint32(446 + 8, 1, true);
  dv(img).setUint32(446 + 12, IMG_SECTORS - 1, true);
  img[510] = 0x55;
  img[511] = 0xaa;

  const entries = new Uint8Array(128 * 128);
  const parts = [
    {
      type: ESP,
      guid: "A0000000-0000-0000-0000-000000000001",
      start: 2048,
      end: 4095,
      name: "esp",
    },
    {
      type: LINUX,
      guid: "A0000000-0000-0000-0000-000000000002",
      start: 4096,
      end: IMG_SECTORS - 34,
      name: "rootfs",
    },
  ];
  parts.forEach((p, i) => {
    const o = i * 128;
    entries.set(guidBytes(p.type), o);
    entries.set(guidBytes(p.guid), o + 16);
    dv(entries).setBigUint64(o + 32, BigInt(p.start), true);
    dv(entries).setBigUint64(o + 40, BigInt(p.end), true);
    for (let c = 0; c < p.name.length; c++)
      dv(entries).setUint16(o + 56 + c * 2, p.name.charCodeAt(c), true);
  });

  const hdr = new Uint8Array(S);
  hdr.set([..."EFI PART"].map((c) => c.charCodeAt(0)));
  const h = dv(hdr);
  h.setUint32(8, 0x00010000, true);
  h.setUint32(12, 92, true);
  h.setBigUint64(24, 1n, true);
  h.setBigUint64(32, BigInt(IMG_SECTORS - 1), true);
  h.setBigUint64(40, 34n, true);
  h.setBigUint64(48, BigInt(IMG_SECTORS - 34), true);
  hdr.set(guidBytes("B0000000-0000-0000-0000-000000000000"), 56);
  h.setBigUint64(72, 2n, true);
  h.setUint32(80, 128, true);
  h.setUint32(84, 128, true);
  h.setUint32(88, crc32(entries), true);
  headerCrc(hdr);

  const bak = hdr.slice();
  dv(bak).setBigUint64(24, BigInt(IMG_SECTORS - 1), true);
  dv(bak).setBigUint64(32, 1n, true);
  dv(bak).setBigUint64(72, BigInt(IMG_SECTORS - 33), true);
  headerCrc(bak);

  img.set(hdr, S);
  img.set(entries, 2 * S);
  img.set(entries, (IMG_SECTORS - 33) * S);
  img.set(bak, (IMG_SECTORS - 1) * S);
  return img;
}

function plan(img = testImage()) {
  const primaryHeader = img.slice(S, 2 * S);
  return planGptRelocation({
    mbr: img.slice(0, S),
    primaryHeader,
    entries: img.slice(2 * S, (2 + gptEntrySectors(primaryHeader)) * S),
    diskSectors: DISK_SECTORS,
    partitionGuid: PART_GUID,
  });
}

/** Apply the writes to a disk-sized buffer holding the image. */
function apply(img: Uint8Array): Uint8Array {
  const disk = new Uint8Array(Number(DISK_SECTORS) * S);
  disk.set(img);
  for (const w of plan(img).writes) disk.set(w.bytes, Number(w.lba) * S);
  return disk;
}

describe("planGptRelocation", () => {
  it("puts BOOTIBLE at the first 1 MiB boundary past the image, up to the new backup entries", () => {
    const p = plan();
    expect(p.partitionStartLba).toBe(8192n);
    expect(p.partitionEndLba).toBe(DISK_SECTORS - 34n);
  });

  it("leaves a GPT whose primary and backup headers both check out", () => {
    const disk = apply(testImage());
    const primary = readGptHeader(disk.slice(S, 2 * S));
    const backup = readGptHeader(
      disk.slice((Number(DISK_SECTORS) - 1) * S, Number(DISK_SECTORS) * S),
    );
    expect(primary.alternateLba).toBe(DISK_SECTORS - 1n);
    expect(backup.myLba).toBe(DISK_SECTORS - 1n);
    expect(backup.alternateLba).toBe(1n);
    expect(backup.entriesLba).toBe(DISK_SECTORS - 33n);
    const entries = disk.slice(2 * S, 2 * S + 128 * 128);
    expect(crc32(entries)).toBe(primary.entriesCrc);
    expect(
      disk.slice(Number(backup.entriesLba) * S, Number(backup.entriesLba) * S + 128 * 128),
    ).toEqual(entries);
  });

  it("adds a basic-data entry named BOOTIBLE in the first free slot", () => {
    const disk = apply(testImage());
    const o = 2 * S + 2 * 128;
    expect(disk.slice(o, o + 16)).toEqual(GPT_BASIC_DATA_TYPE);
    expect(disk.slice(o + 16, o + 32)).toEqual(PART_GUID);
    expect(new TextDecoder("utf-16le").decode(disk.slice(o + 56, o + 56 + 16))).toBe("BOOTIBLE");
  });

  it("leaves the image's partitions alone, stretches the MBR and zeroes the stale backup", () => {
    const img = testImage();
    img.set([1, 2, 3, 4], 5000 * S);
    const disk = apply(img);
    // Buffer.equals, not toEqual: a deep compare of 3 MB takes seconds.
    const range = [2048 * S, (IMG_SECTORS - 33) * S] as const;
    expect(Buffer.from(disk.subarray(...range)).equals(Buffer.from(img.subarray(...range)))).toBe(
      true,
    );
    expect(dv(disk).getUint32(446 + 12, true)).toBe(Number(DISK_SECTORS) - 1);
    expect(disk.subarray((IMG_SECTORS - 33) * S, IMG_SECTORS * S).some((b) => b !== 0)).toBe(false);
  });

  it("works on Node Buffers, whose slice() shares memory, and leaves them unchanged", () => {
    const img = testImage();
    const header = Buffer.from(img.slice(S, 2 * S));
    const mbr = Buffer.from(img.slice(0, S));
    const before = Buffer.concat([mbr, header]);
    const p = planGptRelocation({
      mbr,
      primaryHeader: header,
      entries: Buffer.from(img.slice(2 * S, 34 * S)),
      diskSectors: DISK_SECTORS,
      partitionGuid: PART_GUID,
    });
    expect(p.writes.map((w) => [w.lba, Buffer.from(w.bytes).toString("hex")])).toEqual(
      plan().writes.map((w) => [w.lba, Buffer.from(w.bytes).toString("hex")]),
    );
    expect(Buffer.concat([mbr, header])).toEqual(before);
  });

  it("writes the primary header last", () => {
    expect(plan().writes.at(-1)?.lba).toBe(1n);
  });

  it("refuses a disk smaller than the image, and one with no room for BOOTIBLE", () => {
    const img = testImage();
    const base = {
      mbr: img.slice(0, S),
      primaryHeader: img.slice(S, 2 * S),
      entries: img.slice(2 * S, 34 * S),
      partitionGuid: PART_GUID,
    };
    expect(() => planGptRelocation({ ...base, diskSectors: BigInt(IMG_SECTORS - 1) })).toThrow(
      /larger than the target disk/,
    );
    expect(() => planGptRelocation({ ...base, diskSectors: BigInt(IMG_SECTORS + 4096) })).toThrow(
      /Not enough free space/,
    );
  });

  it("refuses a header or entry array whose CRC is wrong", () => {
    const img = testImage();
    const entries = img.slice(2 * S, 34 * S);
    entries[0] = (entries[0] ?? 0) ^ 0xff;
    const base = {
      mbr: img.slice(0, S),
      primaryHeader: img.slice(S, 2 * S),
      diskSectors: DISK_SECTORS,
      partitionGuid: PART_GUID,
    };
    expect(() => planGptRelocation({ ...base, entries })).toThrow(/entry array CRC/);
    const header = img.slice(S, 2 * S);
    header[40] = (header[40] ?? 0) ^ 0xff;
    expect(() =>
      planGptRelocation({ ...base, primaryHeader: header, entries: img.slice(2 * S, 34 * S) }),
    ).toThrow(/header CRC/);
  });
});

function hasPwsh(): boolean {
  try {
    execFileSync("pwsh", ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const pwsh = hasPwsh();
describe("parity with deck-gpt.ps1", () => {
  // The Windows writer runs the PowerShell copy; every other host runs this one.
  it.skipIf(!pwsh)(
    "gives the same writes as Get-GptRelocationPlan (skipped where pwsh is not installed)",
    () => {
      const work = mkdtempSync(join(tmpdir(), "gpt-parity-"));
      const img = testImage();
      const imgPath = join(work, "image.bin");
      writeFileSync(imgPath, img);
      const script = fileURLToPath(new URL("../../app/resources/deck-gpt.ps1", import.meta.url));
      const out = join(work, "writes.txt");
      const ps = [
        `. '${script}'`,
        `$img = [IO.File]::ReadAllBytes('${imgPath}')`,
        `$mbr = $img[0..511]; $hdr = $img[512..1023]; $ent = $img[1024..(1024 + 32 * 512 - 1)]`,
        `$p = Get-GptRelocationPlan -Mbr $mbr -PrimaryHeader $hdr -Entries $ent -DiskSectors ${DISK_SECTORS} -PartitionGuid ([Guid]'11223344-5566-7788-99AA-BBCCDDEEFF00')`,
        `$lines = @("$($p.PartitionStartLba) $($p.PartitionEndLba)") + ($p.Writes | ForEach-Object { "$($_.Lba) $([Convert]::ToHexString($_.Bytes))" })`,
        `[IO.File]::WriteAllLines('${out}', $lines)`,
      ].join("; ");
      execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", ps], { stdio: "pipe" });
      const [range, ...writes] = readFileSync(out, "utf8").trim().split(/\r?\n/);
      const p = plan(img);
      expect(range).toBe(`${p.partitionStartLba} ${p.partitionEndLba}`);
      expect(writes).toEqual(
        p.writes.map((w) => `${w.lba} ${Buffer.from(w.bytes).toString("hex").toUpperCase()}`),
      );
    },
  );
});
