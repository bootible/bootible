/**
 * The Linux writer for real disks: carries out a media plan
 * (packages/core/src/media-plan.ts) on a USB stick.
 *
 * Root does as little as possible. Everything is worked out first as the
 * person running the app: the partition table is computed on a stand-in disk
 * that records what would be written (patchDisk), and the plan's files are
 * staged in a private folder. Then one generated bash script runs as root behind
 * a single password prompt (pkexec). It checks the stick is still the one
 * chosen, unmounts it, writes the base image and the recorded table sectors,
 * makes the file system, and copies the staged files on. It reports progress
 * as JSON lines in the job's progress file, as the Windows and Mac writers do.
 *
 * The script needs only util-linux, coreutils and the plan's mkfs tool
 * (dosfstools or exfatprogs), all on SteamOS and the common desktop systems.
 * The app's own binary is never run as root: an AppImage's files sit on a FUSE
 * mount that root can't read.
 */
import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import type { MediaPlan } from "@bootible/core";
import {
  copyPlanFiles,
  notWrittenHere,
  type PlanWriteReport,
  type RawDisk,
  writePlanTable,
} from "./plan-table";

/** Bytes the plan writes at a place on the disk. */
export interface Patch {
  offset: number;
  bytes: Uint8Array;
}

export interface PatchDisk extends RawDisk {
  /** What to write after the base image, in order. */
  readonly patches: Patch[];
  close(): void;
}

/**
 * A disk that writes nothing: it remembers the writes, and reads back the base
 * image with those writes over it. A write that only repeats the base image
 * (writePlanTable copies the base through the disk) is not kept, because the
 * script writes the base image itself. Outside the base image the disk's
 * contents are unknown, so every write there is kept.
 */
export function patchDisk(o: { sectors: bigint; sectorSize: number; base?: string }): PatchDisk {
  const patches: Patch[] = [];
  const fd = o.base ? openSync(o.base, "r") : undefined;
  const baseBytes = fd === undefined ? 0 : fstatSync(fd).size;

  const read = (offset: number, length: number): Uint8Array => {
    const out = Buffer.alloc(length);
    if (fd !== undefined && offset < baseBytes) {
      let done = 0;
      while (done < length && offset + done < baseBytes) {
        const n = readSync(fd, out, done, length - done, offset + done);
        if (n <= 0) break;
        done += n;
      }
    }
    for (const p of patches) {
      const from = Math.max(offset, p.offset);
      const to = Math.min(offset + length, p.offset + p.bytes.length);
      if (from < to) out.set(p.bytes.subarray(from - p.offset, to - p.offset), from - offset);
    }
    return out;
  };

  return {
    sectorSize: o.sectorSize,
    sectors: o.sectors,
    patches,
    read,
    write(offset, bytes) {
      const insideBase = offset + bytes.length <= baseBytes;
      if (insideBase && Buffer.from(read(offset, bytes.length)).equals(Buffer.from(bytes))) return;
      patches.push({ offset, bytes: Uint8Array.from(bytes) });
    },
    close() {
      if (fd !== undefined) closeSync(fd);
    },
  };
}

/** The device node of a partition: sdb 2 is sdb2, but loop0 2 and nvme0n1 2 take a "p". */
export function partitionNode(device: string, index: number): string {
  return /\d$/.test(device) ? `${device}p${index}` : `${device}${index}`;
}

/** Single-quote a value for bash. */
export function sq(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const MKFS: Readonly<Record<MediaPlan["partition"]["filesystem"], (label: string) => string[]>> = {
  fat32: (label) => ["mkfs.vfat", "-F", "32", "-n", label],
  exfat: (label) => ["mkfs.exfat", "-L", label],
};

/** The tools the root script runs, so a missing one is found before anything is written. */
export function toolsFor(plan: MediaPlan): string[] {
  const mkfs = MKFS[plan.partition.filesystem](plan.partition.label)[0] as string;
  return ["dd", "wipefs", "blockdev", "partx", "lsblk", "mount", "umount", "cp", "sync", mkfs];
}

export interface RootScriptOptions {
  plan: MediaPlan;
  /** The whole disk, as /dev/sdb. */
  device: string;
  /** Its sequence number when it was chosen (see linux-disks.ts), if the kernel gives one. */
  diskseq: number | null;
  /** Its size in 512-byte units, as /sys/block/<name>/size gave it when it was chosen. */
  size512: string;
  base?: { path: string; bytes: number };
  patches: Array<{ file: string; offset: number }>;
  partitionIndex: number;
  /** The folder of files to copy onto the stick. */
  staging: string;
  progressFile: string;
  eraseFromPct: number;
}

/** Exit code the script uses when it stopped before writing anything. */
export const NOTHING_WRITTEN = 3;

/** The bash script root runs. Every value it is given is quoted. */
export function rootScript(o: RootScriptOptions): string {
  const name = basename(o.device);
  const part = partitionNode(o.device, o.partitionIndex);
  const mkfs = MKFS[o.plan.partition.filesystem](o.plan.partition.label).map(sq).join(" ");
  const erase = o.eraseFromPct;
  const lines = [
    "#!/bin/bash",
    "# Written by bootible to write one USB drive. It runs once, as root.",
    "set -euo pipefail",
    "export LC_ALL=C",
    `DEV=${sq(o.device)}`,
    `PART=${sq(part)}`,
    `PROGRESS=${sq(o.progressFile)}`,
    `say() { printf '{"pct":%d,"message":"%s","status":"running"}\\n' "$1" "$2" >> "$PROGRESS"; }`,
    `stop() { echo "$1" >&2; exit ${NOTHING_WRITTEN}; }`,
    `for tool in ${toolsFor(o.plan).map(sq).join(" ")}; do`,
    `  command -v "$tool" >/dev/null || stop "This computer is missing $tool, so nothing was written."`,
    "done",
    `[ -b "$DEV" ] || stop "The USB drive is no longer plugged in, so nothing was written."`,
    ...(o.diskseq === null
      ? []
      : [
          `[ "$(cat /sys/block/${name}/diskseq)" = ${sq(String(o.diskseq))} ] || stop "The USB drive changed after it was chosen, so nothing was written. Choose it again."`,
        ]),
    `[ "$(cat /sys/block/${name}/size)" = ${sq(o.size512)} ] || stop "The USB drive changed after it was chosen, so nothing was written. Choose it again."`,
    "# Anything mounted from the stick is unmounted first; if that fails, nothing is written.",
    `lsblk -nrpo NAME,MOUNTPOINT "$DEV" | while read -r node mnt; do`,
    `  if [ -n "$mnt" ]; then umount "$node" || stop "A window or program is using the USB drive, so nothing was written. Close it and press Write again."; fi`,
    "done",
    `say ${erase} "Erasing the USB drive"`,
    `wipefs --all --quiet "$DEV"`,
  ];
  if (o.base) {
    const chunk = 64 * 1024 * 1024;
    lines.push(
      `BASE=${sq(o.base.path)}`,
      `TOTAL=${o.base.bytes}`,
      "i=0",
      `while [ $((i * ${chunk})) -lt "$TOTAL" ]; do`,
      `  dd if="$BASE" of="$DEV" bs=4M skip=$((i * 16)) seek=$((i * 16)) count=16 iflag=fullblock status=none`,
      "  i=$((i + 1))",
      `  done_bytes=$((i * ${chunk})); [ "$done_bytes" -gt "$TOTAL" ] && done_bytes=$TOTAL`,
      `  say $((${erase} + done_bytes * ${90 - erase} / TOTAL)) "Writing SteamOS to the USB drive"`,
      "done",
    );
  }
  for (const p of o.patches) {
    lines.push(`dd if=${sq(p.file)} of="$DEV" bs=512 seek=${p.offset / 512} status=none`);
  }
  lines.push(
    "sync",
    'blockdev --flushbufs "$DEV"',
    `blockdev --rereadpt "$DEV" 2>/dev/null || partx --update "$DEV"`,
    "command -v udevadm >/dev/null && udevadm settle || true",
    `for _ in $(seq 1 50); do [ -b "$PART" ] && break; sleep 0.2; done`,
    `[ -b "$PART" ] || { echo "The new partition did not appear on the USB drive. Unplug it, plug it back in and press Write again." >&2; exit 1; }`,
    `say 91 "Formatting the USB drive"`,
    `wipefs --all --quiet "$PART"`,
    `${mkfs} "$PART" >/dev/null`,
    "MNT=$(mktemp -d /tmp/bootible-mnt.XXXXXX)",
    `trap 'umount "$MNT" 2>/dev/null || true; rmdir "$MNT" 2>/dev/null || true' EXIT`,
    'mount "$PART" "$MNT"',
    `say 95 "Copying your setup files"`,
    `cp -r ${sq(o.staging)}/. "$MNT"/`,
    "sync",
    'umount "$MNT"',
  );
  return `${lines.join("\n")}\n`;
}

/** How the script is run as root: a password prompt on a desktop, sudo in CI. */
export type Elevate = "pkexec" | "sudo";

/** Find a tool as root would: on PATH or in the system folders root's PATH has. */
export function findTool(tool: string, path = process.env.PATH ?? ""): string | null {
  const dirs = [
    ...path.split(delimiter),
    "/usr/local/sbin",
    "/usr/sbin",
    "/sbin",
    "/usr/bin",
    "/bin",
  ];
  for (const dir of dirs) {
    if (dir && existsSync(join(dir, tool))) return join(dir, tool);
  }
  return null;
}

export interface LinuxWriteOptions {
  plan: MediaPlan;
  /** The whole disk, as /dev/sdb. */
  disk: string;
  diskseq?: number | null;
  baseImage?: string;
  progressFile: string;
  eraseFromPct: number;
  elevate?: Elevate;
  /** Reads a /sys file (the disk's size and sector size). */
  readSys?: (path: string) => string;
  /** Runs the script as root and returns; throws with the script's error output. */
  runAsRoot?: (script: string, elevate: Elevate) => void;
  findTool?: (tool: string) => string | null;
}

/** What a failed run of the script means, in words for the person. */
export function rootFailure(error: unknown, elevate: Elevate): Error {
  const e = error as { status?: number | null; stderr?: string | Buffer; message?: string };
  const said = String(e.stderr ?? "").trim();
  if (elevate === "pkexec" && e.status === 126) {
    return new Error("The password prompt was closed, so nothing was written.");
  }
  if (elevate === "pkexec" && e.status === 127) {
    return new Error(
      "This computer couldn't ask for your password, so nothing was written. Sign in to a desktop session and try again.",
    );
  }
  return new Error(said.split("\n").pop() || e.message || "The USB writer stopped.");
}

function defaultRunAsRoot(script: string, elevate: Elevate): void {
  const asRoot = process.getuid?.() === 0;
  const [cmd, args] = asRoot
    ? ["bash", [script]]
    : elevate === "sudo"
      ? ["sudo", ["-n", "bash", script]]
      : ["pkexec", ["/bin/bash", script]];
  try {
    execFileSync(cmd, args, { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
  } catch (error) {
    throw rootFailure(error, elevate);
  }
}

/** Write the plan to the disk. Throws, having written nothing, if it can't be written here. */
export function writePlanToLinuxDisk(o: LinuxWriteOptions): PlanWriteReport {
  const { plan } = o;
  const elevate = o.elevate ?? "pkexec";
  const readSys = o.readSys ?? ((p: string) => readFileSync(p, "utf8"));
  const find = o.findTool ?? ((t: string) => findTool(t));
  const runAsRoot = o.runAsRoot ?? defaultRunAsRoot;
  if (plan.table === "keep") {
    throw new Error(
      "This kind of USB drive can't be written from Linux yet, so nothing was written.",
    );
  }
  const missing = [...toolsFor(plan), elevate === "pkexec" ? "pkexec" : "sudo"].filter(
    (t) => !find(t),
  );
  if (missing.length > 0) {
    throw new Error(`This computer is missing ${missing.join(", ")}, so nothing was written.`);
  }

  const name = basename(o.disk);
  const size512 = readSys(`/sys/block/${name}/size`).trim();
  const sectorSize = Number(readSys(`/sys/block/${name}/queue/logical_block_size`).trim());
  if (!/^\d+$/.test(size512) || !(sectorSize > 0)) {
    throw new Error(`Couldn't read the size of ${o.disk}, so nothing was written.`);
  }
  const sectors = (BigInt(size512) * 512n) / BigInt(sectorSize);

  const work = mkdtempSync(join(tmpdir(), "bootible-write-"));
  try {
    const disk = patchDisk({ sectors, sectorSize, base: o.baseImage });
    let planned: ReturnType<typeof writePlanTable>;
    try {
      planned = writePlanTable(plan, disk, o.baseImage);
    } finally {
      disk.close();
    }
    if (!planned) throw new Error("The plan made no partition, so nothing was written.");

    const patches = disk.patches.map((p, i) => {
      const file = join(work, `patch-${i}.bin`);
      writeFileSync(file, p.bytes);
      return { file, offset: p.offset };
    });
    const staging = join(work, "files");
    mkdirSync(staging);
    copyPlanFiles(plan.files, staging);

    const script = join(work, "write.sh");
    writeFileSync(
      script,
      rootScript({
        plan,
        device: o.disk,
        diskseq: o.diskseq ?? null,
        size512,
        base: o.baseImage ? { path: o.baseImage, bytes: fstatBytes(o.baseImage) } : undefined,
        patches,
        partitionIndex: planned.index,
        staging,
        progressFile: o.progressFile,
        eraseFromPct: o.eraseFromPct,
      }),
      { mode: 0o700 },
    );
    if (elevate === "pkexec") {
      writeFileSync(
        o.progressFile,
        `${JSON.stringify({ pct: o.eraseFromPct, message: "Waiting for your password. Enter it in the prompt that opened.", status: "running" })}\n`,
        { flag: "a" },
      );
    }
    runAsRoot(script, elevate);
    return {
      partition: { index: planned.index, firstLba: planned.firstLba, lastLba: planned.lastLba },
      notWritten: notWrittenHere(plan),
    };
  } finally {
    // The staged files can hold the account password and the Wi-Fi key.
    rmSync(work, { recursive: true, force: true });
  }
}

function fstatBytes(path: string): number {
  const fd = openSync(path, "r");
  try {
    return fstatSync(fd).size;
  } finally {
    closeSync(fd);
  }
}
