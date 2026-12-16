import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allyExecutor,
  allyUsbMediaPlan,
  deckReimageMediaPlan,
  type MediaPlan,
  readGptHeader,
} from "@bootible/core";
import { afterEach, describe, expect, it } from "vitest";
import { type DiskIo, parseDiskInfo, refusals, writePlanToDisk } from "./macos-disk-writer";
import type { Runner } from "./plan-table";
import { READ_BACK_FAILED } from "./read-back";

const MiB = 1024 * 1024;

const allyPlan = (): MediaPlan =>
  allyUsbMediaPlan(
    {
      device: { id: "rog-ally", name: "ROG Ally", provisioning_models: ["on-device"] },
      config: { schema: 2, device: "rog-ally", groups: ["system"] },
      account: { mode: "microsoft" },
      edition: "Windows 11 Home",
    },
    allyExecutor,
  );

function diskPlist(fields: {
  size: number;
  whole?: boolean;
  internal?: boolean;
  protocol?: string;
}) {
  const bool = (v: boolean) => (v ? "<true/>" : "<false/>");
  return `<plist><dict>
<key>BusProtocol</key><string>${fields.protocol ?? "USB"}</string>
<key>DeviceBlockSize</key><integer>512</integer>
<key>Internal</key>${bool(fields.internal ?? false)}
<key>TotalSize</key><integer>${fields.size}</integer>
<key>WholeDisk</key>${bool(fields.whole ?? true)}
</dict></plist>`;
}

/** Every folder a test makes. A stick image takes its full size on Windows, so each goes after its test. */
const made: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "img-"));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function image(bytes: number): string {
  const path = join(tempDir(), "stick.img");
  writeFileSync(path, "");
  truncateSync(path, bytes);
  return path;
}

/** An image file stands in for /dev/rdisk9. */
function imageIo(path: string): DiskIo {
  return {
    openRaw: (raw) => {
      expect(raw).toBe("/dev/rdisk9");
      return openSync(path, "r+");
    },
  };
}

/** Records each command and answers diskutil info. Mounting is never asked for:
 *  it fails as on a Mac whose management refuses USB sticks. */
function fakeRunner(calls: string[][], size: number): Runner {
  return (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "diskutil" && args[0] === "mount")
      throw new Error('Volume on disk9s1 failed to mount: "SUIS premount dissented"');
    if (cmd === "diskutil" && args[0] === "info") {
      if (args[2] === "/")
        return "<plist><dict><key>ParentWholeDisk</key><string>disk3</string></dict></plist>";
      if (args[2] === "/dev/disk9s1") {
        return `<plist><dict><key>PartitionMapPartitionOffset</key><integer>1048576</integer><key>TotalSize</key><integer>${64 * MiB}</integer></dict></plist>`;
      }
      return diskPlist({ size });
    }
    return "";
  };
}

describe("parseDiskInfo and refusals", () => {
  it("reads the size, block size and kind of disk", () => {
    expect(parseDiskInfo(diskPlist({ size: 8 * 1024 * MiB }))).toEqual({
      sizeBytes: 8 * 1024 * MiB,
      blockSize: 512,
      wholeDisk: true,
      internal: false,
      protocol: "USB",
    });
  });

  it("refuses a partition, the startup disk and internal disks, but not a disk image", () => {
    const info = (o: Parameters<typeof diskPlist>[0]) => parseDiskInfo(diskPlist(o));
    expect(refusals("/dev/disk9", info({ size: MiB, whole: false }), "disk3")).toEqual([
      "/dev/disk9 is a partition, not a whole disk",
    ]);
    expect(refusals("/dev/disk3", info({ size: MiB }), "disk3")).toEqual([
      "/dev/disk3 is the disk this Mac starts from",
    ]);
    expect(
      refusals("/dev/disk0", info({ size: MiB, internal: true, protocol: "PCI-Express" }), "disk3"),
    ).toEqual(["/dev/disk0 is an internal disk"]);
    expect(
      refusals("/dev/disk9", info({ size: MiB, internal: true, protocol: "Disk Image" }), "disk3"),
    ).toEqual([]);
  });
});

describe("writePlanToDisk", () => {
  it("refuses anything that is not a whole disk path", () => {
    expect(() =>
      writePlanToDisk({ plan: allyPlan(), disk: "/dev/disk9s1", run: () => "" }),
    ).toThrow(/not a disk/);
  });

  it("refuses a plan with a base image when it is not given one", () => {
    expect(() =>
      writePlanToDisk({ plan: deckReimageMediaPlan({}), disk: "/dev/disk9", run: () => "" }),
    ).toThrow(/needs its base image/);
  });

  it("writes nothing to a disk it refuses", () => {
    const calls: string[][] = [];
    const run: Runner = (cmd, args) => {
      calls.push([cmd, ...args]);
      return args[2] === "/"
        ? "<plist><dict><key>ParentWholeDisk</key><string>disk9</string></dict></plist>"
        : diskPlist({ size: 256 * MiB });
    };
    expect(() => writePlanToDisk({ plan: allyPlan(), disk: "/dev/disk9", run })).toThrow(
      /Nothing was written: \/dev\/disk9 is the disk this Mac starts from/,
    );
    expect(calls.every((c) => c[1] === "info")).toBe(true);
  });

  /** The bytes of the partition that starts at `firstLba`. */
  const partitionBytes = (stick: string, firstLba: number) =>
    readFileSync(stick).subarray(firstLba * 512);
  const latin = (b: Uint8Array) => Buffer.from(b).toString("latin1");

  it("writes the plan's table, then a FAT32 file system holding its files, without mounting", () => {
    const calls: string[][] = [];
    const stick = image(256 * MiB);
    const plan = { ...allyPlan(), files: [{ path: "a/b.txt", content: "hello from the plan" }] };
    const report = writePlanToDisk({
      plan,
      disk: "/dev/disk9",
      run: fakeRunner(calls, 256 * MiB),
      io: imageIo(stick),
    });
    expect(readGptHeader(readFileSync(stick).subarray(512, 1024)).alternateLba).toBe(
      256n * 2048n - 1n,
    );
    expect(report.partition).toEqual({ index: 1, firstLba: 2048, lastLba: 256 * 2048 - 34 });
    const volume = partitionBytes(stick, 2048);
    expect(latin(volume.subarray(82, 90))).toBe("FAT32   ");
    expect(latin(volume.subarray(71, 82))).toBe("BOOTIBLE   ");
    expect(latin(volume)).toContain("hello from the plan");
    expect(calls.some((c) => /newfs|mount/.test(c[0] ?? "") || c[1] === "mount")).toBe(false);
    expect(calls.at(-1)).toEqual(["diskutil", "unmountDisk", "/dev/disk9"]);
    expect(report.notWritten).toEqual(["the Windows installer files", "the WiFi driver"]);
  });

  it("puts what the caller gathered beside the plan's files and reports what it was", () => {
    const calls: string[][] = [];
    const stick = image(256 * MiB);
    const setup = join(tempDir(), "setup.exe");
    writeFileSync(setup, "windows setup");
    const plan = { ...allyPlan(), files: [{ path: "autounattend.xml", content: "<x/>" }] };
    const report = writePlanToDisk({
      plan,
      disk: "/dev/disk9",
      run: fakeRunner(calls, 256 * MiB),
      io: imageIo(stick),
      extra: {
        root: {
          kind: "dir",
          name: "",
          entries: [{ kind: "file", name: "setup.exe", size: 13, source: setup }],
        },
        contents: { windowsInstaller: true },
      },
    });
    const volume = latin(partitionBytes(stick, 2048));
    expect(volume).toContain("SETUP   EXE");
    expect(volume).toContain("windows setup");
    expect(volume).toContain("<x/>");
    expect(report.notWritten).toEqual(["the WiFi driver"]);
  });

  it("reads the stick back, and fails when it holds something else", () => {
    const write = (onFiles?: (stick: string) => void) => {
      const stick = image(256 * MiB);
      const checks: Array<[number, number]> = [];
      writePlanToDisk({
        plan: { ...allyPlan(), files: [{ path: "a.txt", content: "hello" }] },
        disk: "/dev/disk9",
        run: fakeRunner([], 256 * MiB),
        io: imageIo(stick),
        onFiles: () => onFiles?.(stick),
        onCheck: (done, total) => checks.push([done, total]),
      });
      return checks;
    };
    const [done, total] = write().at(-1) ?? [];
    expect(done).toBeGreaterThan(0);
    expect(done).toBe(total);
    // The stick loses the partition's first sector while the files are written.
    expect(() =>
      write((stick) => {
        const fd = openSync(stick, "r+");
        writeSync(fd, Buffer.alloc(512, 0xff), 0, 512, 2048 * 512);
        closeSync(fd);
      }),
    ).toThrow(`${READ_BACK_FAILED} at byte ${2048 * 512}`);
  });

  it("writes exFAT into the stick's own first partition for a setup-only stick", () => {
    const calls: string[][] = [];
    const stick = image(80 * MiB);
    const plan: MediaPlan = {
      ...deckReimageMediaPlan({}),
      media: "deck-provision-usb",
      base: null,
      table: "keep",
      files: [{ path: "bootible/setup.json", content: "{}" }],
    };
    const report = writePlanToDisk({
      plan,
      disk: "/dev/disk9",
      run: fakeRunner(calls, 80 * MiB),
      io: imageIo(stick),
    });
    expect(report.partition).toEqual({ index: 1, firstLba: 2048, lastLba: 2048 + 64 * 2048 - 1 });
    expect(
      readFileSync(stick)
        .subarray(0, 2048 * 512)
        .every((b) => b === 0),
    ).toBe(true);
    expect(latin(partitionBytes(stick, 2048).subarray(3, 11))).toBe("EXFAT   ");
    expect(statSync(stick).size).toBe(80 * MiB);
  });
});
