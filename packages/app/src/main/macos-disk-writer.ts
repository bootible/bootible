/**
 * The macOS writer: carries out a media plan (packages/core/src/media-plan.ts)
 * on a whole disk, a USB stick or a disk image attached with hdiutil.
 *
 * Everything goes through the raw device /dev/rdiskN and nothing is mounted.
 * The base image and the partition table come from plan-table.ts, the same
 * bytes the Linux writer writes. Then bootible builds the file system the plan
 * names (fat32-volume.ts, exfat-volume.ts) straight onto the partition, with
 * the plan's files and whatever the caller gathered beside them already in it.
 * A Mac whose management refuses to mount USB sticks, and a macOS that no
 * longer loads its exFAT driver from the command line, still get a complete
 * stick. diskutil is used only to read the disk's details and to unmount.
 *
 * Opening the raw device needs root. The app runs this in a child process it
 * starts with an administrator prompt; CI runs it under sudo. It refuses the
 * startup disk and internal disks other than disk images.
 */
import { closeSync, fsyncSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaPlan } from "@bootible/core";
import { writeExfatVolume } from "./exfat-volume";
import { writeFat32Volume } from "./fat32-volume";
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
import {
  mergeInto,
  readFolder,
  type VolumeDir,
  type VolumeOptions,
  type VolumeProgress,
} from "./volume-files";

const WHOLE_DISK = /^\/dev\/disk(\d+)$/;

const WRITE_VOLUME: Readonly<
  Record<MediaPlan["partition"]["filesystem"], (o: VolumeOptions) => unknown>
> = {
  fat32: writeFat32Volume,
  exfat: writeExfatVolume,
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
}

/** The drive bootible-authopen opened for this run (native/bootible-authopen.c),
 *  handed over as a descriptor; any other path is opened here. */
export function openRaw(path: string, env: NodeJS.ProcessEnv = process.env): number {
  const fd = Number(env.BOOTIBLE_RAW_FD);
  return env.BOOTIBLE_RAW_DEVICE === path && Number.isInteger(fd) && fd > 2
    ? fd
    : openSync(path, "r+");
}

const realIo: DiskIo = { openRaw: (path) => openRaw(path) };

export interface DiskWriteOptions {
  plan: MediaPlan;
  /** The whole disk, as /dev/diskN. */
  disk: string;
  /** The base image the plan writes raw first (the SteamOS recovery image). */
  baseImage?: string;
  run?: Runner;
  io?: DiskIo;
  /** Called as the base image is written. */
  onProgress?: WriteProgress;
  /** What the plan names besides its files (the Windows installer, the driver),
   *  gathered on this computer before the stick is erased, and what it holds. */
  extra?: { root: VolumeDir; contents: ExtraContents };
  /** Called as the files are written onto the stick. */
  onFiles?: VolumeProgress;
}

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

  // Everything that goes on the stick, gathered before anything is erased.
  const folder = mkdtempSync(join(tmpdir(), "bootible-files-"));
  try {
    copyPlanFiles(plan.files, folder);
    const root = readFolder(folder);
    if (opts.extra) mergeInto(root, opts.extra.root);
    // A plan that keeps the stick's table fills its first partition, where it is now.
    const kept = plan.table === "keep" ? sliceSectors(run, `${disk}s1`, info.blockSize) : null;

    run("diskutil", ["unmountDisk", "force", disk], true);
    const raw = disk.replace("/dev/disk", "/dev/rdisk");
    const fd = io.openRaw(raw);
    let partition: PlanWriteReport["partition"];
    try {
      const rawDisk = rawDiskOf(fd, info.sizeBytes, info.blockSize);
      const planned = writePlanTable(plan, rawDisk, opts.baseImage, opts.onProgress);
      partition = planned ?? { index: 1, ...(kept as { firstLba: number; lastLba: number }) };
      WRITE_VOLUME[plan.partition.filesystem]({
        disk: rawDisk,
        firstLba: partition.firstLba,
        sectors: partition.lastLba - partition.firstLba + 1,
        label: plan.partition.label,
        root,
        onProgress: opts.onFiles,
      });
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // macOS reads the new table when the raw device closes, and may mount the
    // new volume: leave the stick unmounted, ready to pull out.
    try {
      run("diskutil", ["unmountDisk", disk], true);
    } catch {
      // Nothing was mounted.
    }
    return { partition, notWritten: notWrittenHere(plan, opts.extra?.contents) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Where a partition the writer did not make sits, from diskutil. */
function sliceSectors(run: Runner, slice: string, blockSize: number) {
  const xml = run("diskutil", ["info", "-plist", slice]);
  const offset = Number(plistValue(xml, "PartitionMapPartitionOffset"));
  const size = Number(plistValue(xml, "TotalSize") ?? plistValue(xml, "Size"));
  const firstLba = offset / blockSize;
  return { firstLba, lastLba: firstLba + size / blockSize - 1 };
}
