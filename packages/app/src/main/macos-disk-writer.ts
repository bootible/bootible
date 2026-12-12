/**
 * The macOS writer: carries out a media plan (packages/core/src/media-plan.ts)
 * on a whole disk, a USB stick or a disk image attached with hdiutil.
 *
 * The base image and the partition table come from plan-table.ts, the same
 * bytes the Linux writer writes, through the raw device /dev/rdiskN. Writing
 * there and closing it makes macOS read the new table, and the partition
 * appears as /dev/diskNsM. Then newfs makes the file system the plan names and
 * the files are copied on. diskutil is used only to read the disk's details,
 * unmount and mount: its own partitioning adds an EFI partition to every GPT,
 * which the sticks do not have. Where the Mac's management refuses diskutil's
 * mount, the file system's own mount command is used instead.
 *
 * Opening the raw device needs root. The app runs this in a child process it
 * starts with an administrator prompt; CI runs it under sudo. It refuses the
 * startup disk and internal disks other than disk images.
 */
import { closeSync, existsSync, fsyncSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaPlan } from "@bootible/core";
import {
  copyPlanFiles,
  type ExtraContents,
  notWrittenHere,
  type PlanWriteReport,
  type Runner,
  rawDiskOf,
  runCommand,
  type WriteProgress,
  writePlanTable,
} from "./plan-table";

const WHOLE_DISK = /^\/dev\/disk(\d+)$/;

const NEWFS: Readonly<
  Record<MediaPlan["partition"]["filesystem"], (label: string, raw: string) => [string, string[]]>
> = {
  fat32: (label, raw) => ["newfs_msdos", ["-F", "32", "-v", label, raw]],
  exfat: (label, raw) => ["newfs_exfat", ["-v", label, raw]],
};

/** Mounts a partition without Disk Arbitration, for Macs whose management refuses it. */
const MOUNT: Readonly<Record<MediaPlan["partition"]["filesystem"], string>> = {
  fat32: "/sbin/mount_msdos",
  exfat: "/sbin/mount_exfat",
};

export interface DiskInfo {
  sizeBytes: number;
  blockSize: number;
  wholeDisk: boolean;
  internal: boolean;
  /** "USB", "Disk Image", "PCI-Express" and so on. */
  protocol: string;
}

/** The text, number or true/false after a key in diskutil's plist output. */
function plistValue(xml: string, key: string): string | undefined {
  const m = new RegExp(
    `<key>${key}</key>\\s*(?:<(?:string|integer)>([^<]*)</(?:string|integer)>|<(true|false)/>)`,
  ).exec(xml);
  return m ? (m[1] ?? m[2]) : undefined;
}

export function parseDiskInfo(xml: string): DiskInfo {
  const size = Number(plistValue(xml, "TotalSize") ?? plistValue(xml, "Size"));
  const blockSize = Number(plistValue(xml, "DeviceBlockSize"));
  if (!size || !blockSize) throw new Error("diskutil did not give the disk's size.");
  return {
    sizeBytes: size,
    blockSize,
    wholeDisk: plistValue(xml, "WholeDisk") === "true",
    internal: plistValue(xml, "Internal") === "true",
    protocol: plistValue(xml, "BusProtocol") ?? "",
  };
}

/** The whole disk the running system starts from, such as "disk3". */
function startupDisk(run: Runner): string {
  return plistValue(run("diskutil", ["info", "-plist", "/"]), "ParentWholeDisk") ?? "";
}

/** Reasons this disk must not be written, or none. */
export function refusals(disk: string, info: DiskInfo, startup: string): string[] {
  const reasons: string[] = [];
  if (!info.wholeDisk) reasons.push(`${disk} is a partition, not a whole disk`);
  if (`/dev/${startup}` === disk) reasons.push(`${disk} is the disk this Mac starts from`);
  if (info.internal && info.protocol !== "Disk Image") reasons.push(`${disk} is an internal disk`);
  return reasons;
}

/** File access the writer needs, so tests can stand an image file in for the disk. */
export interface DiskIo {
  openRaw(path: string): number;
  exists(path: string): boolean;
}

const realIo: DiskIo = {
  openRaw: (path) => openSync(path, "r+"),
  exists: existsSync,
};

export interface DiskWriteOptions {
  plan: MediaPlan;
  /** The whole disk, as /dev/diskN. */
  disk: string;
  /** The base image the plan writes raw first (the SteamOS recovery image). */
  baseImage?: string;
  run?: Runner;
  io?: DiskIo;
  /** How long to wait for macOS to find the new partition. */
  waitMs?: number;
  /** Called as the base image is written. */
  onProgress?: WriteProgress;
  /** Puts what the plan names besides its files (the Windows installer, the
   *  driver) on the mounted stick, before the plan's files, and says what it put. */
  fill?: (mountPoint: string) => ExtraContents;
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Carry out a plan on a whole disk. Throws before writing if the disk or plan can't be written here. */
export function writePlanToDisk(opts: DiskWriteOptions): PlanWriteReport {
  const { plan, disk } = opts;
  const run = opts.run ?? runCommand;
  const io = opts.io ?? realIo;
  if (!WHOLE_DISK.test(disk))
    throw new Error(`${disk} is not a disk. Give a whole disk as /dev/diskN.`);
  if (plan.base && !opts.baseImage) throw new Error(`The ${plan.media} plan needs its base image.`);

  const info = parseDiskInfo(run("diskutil", ["info", "-plist", disk]));
  const reasons = refusals(disk, info, startupDisk(run));
  if (reasons.length > 0) throw new Error(`Nothing was written: ${reasons.join("; ")}.`);

  run("diskutil", ["unmountDisk", "force", disk], true);
  const raw = disk.replace("/dev/disk", "/dev/rdisk");
  const fd = io.openRaw(raw);
  let planned: ReturnType<typeof writePlanTable>;
  try {
    planned = writePlanTable(
      plan,
      rawDiskOf(fd, info.sizeBytes, info.blockSize),
      opts.baseImage,
      opts.onProgress,
    );
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const index = planned?.index ?? 1;

  // Closing the raw device makes macOS read the new table; wait for the partition to appear.
  const slice = `${disk}s${index}`;
  const deadline = Date.now() + (opts.waitMs ?? 15_000);
  while (!io.exists(slice)) {
    if (Date.now() > deadline)
      throw new Error(`macOS did not find ${slice} after the table was written.`);
    sleep(250);
  }
  // It may also have mounted whatever was on the stick before.
  run("diskutil", ["unmountDisk", "force", disk], true);

  const [newfs, args] = NEWFS[plan.partition.filesystem](plan.partition.label, `${raw}s${index}`);
  run(newfs, args, true);
  const mnt = mkdtempSync(join(tmpdir(), "bootible-mnt-"));
  let wrote: ExtraContents = {};
  try {
    // A managed Mac may refuse mounts of removable disks through Disk
    // Arbitration ("premount dissented"); as root the file system's own mount
    // command still works, and is what such a Mac's owner types themselves.
    let direct = false;
    try {
      run("diskutil", ["mount", "-mountPoint", mnt, slice], true);
    } catch {
      run(MOUNT[plan.partition.filesystem], [slice, mnt], true);
      direct = true;
    }
    try {
      if (opts.fill) wrote = opts.fill(mnt);
      copyPlanFiles(plan.files, mnt);
      run("sync", []);
    } finally {
      if (direct) run("umount", [mnt], true);
      else run("diskutil", ["unmountDisk", disk], true);
    }
  } finally {
    rmSync(mnt, { recursive: true, force: true });
  }

  return {
    partition: planned
      ? { index, firstLba: planned.firstLba, lastLba: planned.lastLba }
      : { index, ...sliceSectors(run, slice, info.blockSize) },
    notWritten: notWrittenHere(plan, wrote),
  };
}

/** Where a partition the writer did not make sits, from diskutil. */
function sliceSectors(run: Runner, slice: string, blockSize: number) {
  const xml = run("diskutil", ["info", "-plist", slice]);
  const offset = Number(plistValue(xml, "PartitionMapPartitionOffset"));
  const size = Number(plistValue(xml, "TotalSize") ?? plistValue(xml, "Size"));
  const firstLba = offset / blockSize;
  return { firstLba, lastLba: firstLba + size / blockSize - 1 };
}
