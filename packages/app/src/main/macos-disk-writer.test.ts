import {
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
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

/** An image file stands in for /dev/rdisk9, and its partition "appears" once the table is written. */
function imageIo(path: string, appears = true): DiskIo {
  let opened = false;
  return {
    openRaw: (raw) => {
      expect(raw).toBe("/dev/rdisk9");
      opened = true;
      return openSync(path, "r+");
    },
    exists: () => appears && opened,
  };
}

/** Records each command and answers diskutil info; on sync it notes the files copied to the mount.
 *  With refuseMount, diskutil's mount fails as on a Mac whose management dissents. */
function fakeRunner(
  calls: string[][],
  size: number,
  copied: string[] = [],
  refuseMount = false,
): Runner {
  let mountPoint = "";
  return (cmd, args) => {
    calls.push([cmd, ...args]);
    if (refuseMount && cmd === "diskutil" && args[0] === "mount")
      throw new Error('Volume on disk9s1 failed to mount: "SUIS premount dissented"');
    if (cmd === "/sbin/mount_msdos") mountPoint = args[1] ?? "";
    if (cmd === "diskutil" && args[0] === "info") {
      if (args[2] === "/")
        return "<plist><dict><key>ParentWholeDisk</key><string>disk3</string></dict></plist>";
      if (args[2] === "/dev/disk9s1") {
        return `<plist><dict><key>PartitionMapPartitionOffset</key><integer>1048576</integer><key>TotalSize</key><integer>${64 * MiB}</integer></dict></plist>`;
      }
      return diskPlist({ size });
    }
    if (cmd === "diskutil" && args[0] === "mount") mountPoint = args[2] ?? "";
    if (cmd === "sync") copied.push(...readdirSync(mountPoint, { recursive: true }).map(String));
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

  it("writes the plan's table, makes its file system and copies its files", () => {
    const calls: string[][] = [];
    const copied: string[] = [];
    const stick = image(256 * MiB);
    const plan = { ...allyPlan(), files: [{ path: "a/b.txt", content: "hello" }] };
    const report = writePlanToDisk({
      plan,
      disk: "/dev/disk9",
      run: fakeRunner(calls, 256 * MiB, copied),
      io: imageIo(stick),
    });
    expect(readGptHeader(readFileSync(stick).subarray(512, 1024)).alternateLba).toBe(
      256n * 2048n - 1n,
    );
    expect(report.partition).toEqual({ index: 1, firstLba: 2048, lastLba: 256 * 2048 - 34 });
    expect(calls).toContainEqual(["newfs_msdos", "-F", "32", "-v", "BOOTIBLE", "/dev/rdisk9s1"]);
    expect(calls.findIndex((c) => c[0] === "newfs_msdos")).toBeGreaterThan(
      calls.findIndex((c) => c[1] === "unmountDisk"),
    );
    expect(copied).toContain(join("a", "b.txt"));
    expect(calls.at(-1)).toEqual(["diskutil", "unmountDisk", "/dev/disk9"]);
    expect(report.notWritten).toEqual(["the Windows installer files", "the WiFi driver"]);
  });

  it("mounts with mount_msdos when the Mac's management refuses diskutil's mount", () => {
    const calls: string[][] = [];
    const copied: string[] = [];
    const plan = { ...allyPlan(), files: [{ path: "a/b.txt", content: "hello" }] };
    writePlanToDisk({
      plan,
      disk: "/dev/disk9",
      run: fakeRunner(calls, 256 * MiB, copied, true),
      io: imageIo(image(256 * MiB)),
    });
    const direct = calls.find((c) => c[0] === "/sbin/mount_msdos");
    expect(direct?.[1]).toBe("/dev/disk9s1");
    expect(copied).toContain(join("a", "b.txt"));
    expect(calls.at(-1)).toEqual(["umount", direct?.[2]]);
  });

  it("fills the stick before the plan's files and reports what it put there", () => {
    const calls: string[][] = [];
    const copied: string[] = [];
    const stick = image(256 * MiB);
    const plan = { ...allyPlan(), files: [{ path: "autounattend.xml", content: "<x/>" }] };
    let filledBeforeFiles = false;
    const report = writePlanToDisk({
      plan,
      disk: "/dev/disk9",
      run: fakeRunner(calls, 256 * MiB, copied),
      io: imageIo(stick),
      fill: (mnt) => {
        filledBeforeFiles = readdirSync(mnt).length === 0;
        writeFileSync(join(mnt, "setup.exe"), "");
        return { windowsInstaller: true };
      },
    });
    expect(filledBeforeFiles).toBe(true);
    expect(copied).toEqual(expect.arrayContaining(["setup.exe", "autounattend.xml"]));
    expect(report.notWritten).toEqual(["the WiFi driver"]);
  });

  it("formats exFAT and leaves the table alone for a setup-only stick", () => {
    const calls: string[][] = [];
    const stick = image(64 * MiB);
    const plan: MediaPlan = {
      ...deckReimageMediaPlan({}),
      media: "deck-provision-usb",
      base: null,
      table: "keep",
      files: [],
    };
    const report = writePlanToDisk({
      plan,
      disk: "/dev/disk9",
      run: fakeRunner(calls, 64 * MiB),
      io: imageIo(stick),
    });
    expect(readFileSync(stick).some((b) => b !== 0)).toBe(false);
    expect(calls).toContainEqual(["newfs_exfat", "-v", "BOOTIBLE", "/dev/rdisk9s1"]);
    expect(report.partition).toEqual({ index: 1, firstLba: 2048, lastLba: 2048 + 64 * 2048 - 1 });
    expect(statSync(stick).size).toBe(64 * MiB);
  });

  it("stops with a reason when macOS does not find the new partition", () => {
    const calls: string[][] = [];
    expect(() =>
      writePlanToDisk({
        plan: { ...allyPlan(), files: [] },
        disk: "/dev/disk9",
        run: fakeRunner(calls, 256 * MiB),
        io: imageIo(image(256 * MiB), false),
        waitMs: 300,
      }),
    ).toThrow(/did not find \/dev\/disk9s1/);
    expect(calls.some((c) => c[0]?.startsWith("newfs"))).toBe(false);
  });
});
