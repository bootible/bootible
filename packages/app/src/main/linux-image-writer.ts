/**
 * The Linux writer, for image files: carries out a media plan
 * (packages/core/src/media-plan.ts) on an image file with loop devices.
 *
 * L1 in CI writes every stick with it, so the layout CI checks is the one the
 * plans give. It decides nothing about the layout itself. Roadmap stage 3 extends
 * it to real block devices as the shipped Linux writer; until then it refuses
 * anything that is not a regular file.
 *
 * The base image and the partition table come from plan-table.ts, which the
 * macOS writer shares. Needs util-linux (losetup, mount), dosfstools and
 * exfatprogs, and gdisk (sgdisk) to find the partition of a plan that keeps the
 * stick's table.
 * Runs the privileged steps through sudo unless it is already root. No Electron:
 * L1 runs it under tsx.
 */
import { closeSync, mkdtempSync, openSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaPlan } from "@bootible/core";
import {
  copyPlanFiles,
  notWrittenHere,
  type PlanWriteReport,
  type Runner,
  rawDiskOf,
  runCommand,
  writePlanTable,
} from "./plan-table";

export { type Runner, runCommand } from "./plan-table";

export interface ImageWriteOptions {
  plan: MediaPlan;
  /** The image file to write. It must exist and be the size of the stick. */
  image: string;
  /** The base image the plan writes raw first (the SteamOS recovery image). */
  baseImage?: string;
  run?: Runner;
}

export type ImageWriteReport = PlanWriteReport;

const SECTOR = 512;

const MKFS: Readonly<
  Record<MediaPlan["partition"]["filesystem"], (label: string) => [string, string[]]>
> = {
  fat32: (label) => ["mkfs.vfat", ["-F", "32", "-n", label]],
  exfat: (label) => ["mkfs.exfat", ["-L", label]],
};

interface GptPart {
  index: number;
  first: number;
  last: number;
  name: string;
}

export function gptParts(image: string, run: Runner = runCommand): GptPart[] {
  const out = run("sgdisk", ["--print", image]);
  return [...out.matchAll(/^\s+(\d+)\s+(\d+)\s+(\d+)\s+\S+\s+\S+\s+\S+\s+(.*)$/gm)].map((m) => ({
    index: Number(m[1]),
    first: Number(m[2]),
    last: Number(m[3]),
    name: (m[4] ?? "").trim(),
  }));
}

/** Carry out a plan on an image file. Throws before touching it if the plan can't be written here. */
export function writePlanToImage(opts: ImageWriteOptions): ImageWriteReport {
  const { plan, image } = opts;
  const run = opts.run ?? runCommand;
  const kind = statSync(image);
  if (!kind.isFile()) {
    throw new Error(`${image} is not an image file. This writer only writes image files.`);
  }
  const fd = openSync(image, "r+");
  let planned: ReturnType<typeof writePlanTable>;
  try {
    planned = writePlanTable(plan, rawDiskOf(fd, kind.size, SECTOR), opts.baseImage);
  } finally {
    closeSync(fd);
  }
  const part = planned
    ? { index: planned.index, first: planned.firstLba, last: planned.lastLba }
    : gptParts(image, run).find((p) => p.index === 1);
  if (!part) throw new Error(`No partition in ${image} to make ${plan.partition.label} on.`);

  const dev = run("losetup", ["--find", "--show", "--partscan", image], true).trim();
  const mnt = mkdtempSync(join(tmpdir(), "bootible-mnt-"));
  try {
    run("udevadm", ["settle"], true);
    const node = `${dev}p${part.index}`;
    const [mkfs, args] = MKFS[plan.partition.filesystem](plan.partition.label);
    run(mkfs, [...args, node], true);
    run("mount", ["-o", `uid=${process.getuid?.()},gid=${process.getgid?.()}`, node, mnt], true);
    try {
      copyPlanFiles(plan.files, mnt);
      run("sync", []);
    } finally {
      run("umount", [mnt], true);
    }
  } finally {
    run("losetup", ["--detach", dev], true);
    rmSync(mnt, { recursive: true, force: true });
  }

  return {
    partition: { index: part.index, firstLba: part.first, lastLba: part.last },
    notWritten: notWrittenHere(plan),
  };
}
