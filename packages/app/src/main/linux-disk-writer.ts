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
 * makes the file system, and copies the files on: the staged ones, and for a
 * Windows stick the installer's, read where they are. Then it mounts the stick
 * again and compares every file with what was copied. It reports progress as JSON
 * lines, as the Windows and Mac writers do, on its standard output: the job's
 * progress file, which this process opens. Root can't open it itself, because
 * most systems refuse to let even root write to someone else's file in /tmp
 * (fs.protected_regular). The job's cancel file stops it before each step and
 * between pieces of the long ones.
 *
 * The script holds a lock on the stick from start to end. udev leaves a locked
 * disk alone (systemd.io/BLOCK_DEVICE_LOCKING), so the desktop isn't told of the
 * new file system until it is finished: one that mounted it part-way would make
 * the format or the check fail as busy.
 *
 * The script needs only util-linux, coreutils, findutils, diffutils and the
 * plan's mkfs tool (dosfstools or exfatprogs), all on SteamOS and the common desktop systems.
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
import { LINUX_PASSWORD_DECLINED } from "./errors";
import {
  copyPlanFiles,
  type ExtraContents,
  notWrittenHere,
  type PlanWriteReport,
  type RawDisk,
  writePlanTable,
} from "./plan-table";
import { READ_BACK_FAILED } from "./read-back";
import { mergeInto, readFolder, totalBytes, type VolumeDir } from "./volume-files";
import { WriteCancelled } from "./writer-monitor";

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
  const copying = ["mount", "umount", "cp", "find", "cmp", "sync"];
  return ["flock", "dd", "wipefs", "blockdev", "partx", "lsblk", ...copying, mkfs];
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
  /** Files copied from where they are, for a Windows stick. */
  extra?: ExtraList;
  /** The person asked to stop when this file exists. */
  cancelFile: string;
  eraseFromPct: number;
}

/** A file listing what to copy (copyList), and its files' size added up. */
export interface ExtraList {
  list: string;
  bytes: number;
}

/** Each thing under `dir` for the script to read: its source, its place on the
 *  stick and its size, each ended by a zero byte, which no name can hold. A
 *  folder has no source; it is listed so that an empty one is made too. */
export function copyList(dir: VolumeDir, under = ""): string {
  const row = (source: string, path: string, size: number) => `${source}\0${path}\0${size}\0`;
  return dir.entries
    .map((e) => {
      const path = `${under}${e.name}`;
      return e.kind === "file"
        ? row(e.source, path, e.size)
        : row("", path, 0) + copyList(e, `${path}/`);
    })
    .join("");
}

const EACH_ROW =
  "while IFS= read -r -d '' src && IFS= read -r -d '' rel && IFS= read -r -d '' size; do";
/** Copied at once, and reported after each. */
const PIECE = 64 * 1024 * 1024;

/** Exit codes of a script the person stopped. No tool it runs uses them. */
export const CANCELLED_UNTOUCHED = 90;
export const CANCELLED_ERASED = 91;
const STOP_IF_CANCELLED = `quit_if_cancelled ${CANCELLED_ERASED}`;

/** Copy the listed files onto the stick, reporting from `from` to `to` percent.
 *  A large file goes in pieces that each reach the stick before the next, so the
 *  percentage is what has been written and not what is waiting in memory. */
function copyExtra(extra: ExtraList, from: number, to: number): string[] {
  return [
    "COPIED=0",
    "SHOWN=",
    "copied() {",
    "  COPIED=$((COPIED + $1))",
    `  local pct=$((${from} + COPIED * ${to - from} / ${Math.max(extra.bytes, 1)}))`,
    `  local now="$pct $((COPIED * 10 / 1073741824))"`,
    `  if [ "$now" != "$SHOWN" ]; then SHOWN=$now; say "$pct" "Copying Windows media to the USB drive: $(gb_of "$COPIED" ${extra.bytes})"; fi`,
    "}",
    EACH_ROW,
    `  ${STOP_IF_CANCELLED}`,
    `  if [ -z "$src" ]; then mkdir -p "$MNT/$rel"; continue; fi`,
    `  if [ "$size" -le ${PIECE} ]; then cp "$src" "$MNT/$rel"; copied "$size"; continue; fi`,
    "  i=0",
    `  while [ $((i * ${PIECE})) -lt "$size" ]; do`,
    `    ${STOP_IF_CANCELLED}`,
    `    dd if="$src" of="$MNT/$rel" bs=4M skip=$((i * 16)) seek=$((i * 16)) count=16 iflag=fullblock conv=notrunc,fdatasync status=none`,
    `    left=$((size - i * ${PIECE}))`,
    `    if [ "$left" -gt ${PIECE} ]; then left=${PIECE}; fi`,
    "    i=$((i + 1))",
    '    copied "$left"',
    "  done",
    `done < ${sq(extra.list)}`,
  ];
}

/** Mount the stick afresh, so its files come from the stick and not from memory,
 *  and compare each with the one it was copied from, a large one in pieces. The
 *  last piece is compared to the end of both files, so a longer copy is caught. */
function checkFiles(staging: string, extra?: ExtraList): string[] {
  const bad = `{ echo "${READ_BACK_FAILED}: $rel" >&2; exit 1; }`;
  const checkExtra = (list: ExtraList) => [
    "CHECKED=0",
    "SHOWN=0",
    EACH_ROW,
    `  if [ -z "$src" ]; then continue; fi`,
    "  at=0",
    "  while :; do",
    `    ${STOP_IF_CANCELLED}`,
    "    left=$((size - at))",
    `    if [ "$left" -gt ${PIECE} ]; then`,
    `      left=${PIECE}`,
    `      cmp -s "$src" "$MNT/$rel" -i "$at" -n "$left" || ${bad}`,
    "    else",
    `      cmp -s "$src" "$MNT/$rel" -i "$at" || ${bad}`,
    "    fi",
    "    at=$((at + left))",
    "    CHECKED=$((CHECKED + left))",
    `    part=$((CHECKED * 100 / ${Math.max(list.bytes, 1)}))`,
    `    if [ "$part" -gt "$SHOWN" ]; then SHOWN=$part; say $((95 + part / 25)) "Checking the USB drive: $part%"; fi`,
    `    if [ "$at" -ge "$size" ]; then break; fi`,
    "  done",
    `done < ${sq(list.list)}`,
  ];
  return [
    'blockdev --flushbufs "$DEV"',
    'mount -o ro "$PART" "$MNT"',
    `say 95 "Checking the USB drive"`,
    ...(extra ? checkExtra(extra) : []),
    "while IFS= read -r -d '' rel; do",
    `  ${STOP_IF_CANCELLED}`,
    `  cmp -s ${sq(staging)}/"$rel" "$MNT/$rel" || ${bad}`,
    `done < <(cd ${sq(staging)} && find . -type f -print0)`,
    'umount "$MNT"',
  ];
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
    `CANCEL=${sq(o.cancelFile)}`,
    "# Progress goes to the standard output; nothing else may.",
    "exec 3>&1 >/dev/null",
    `say() { printf '{"pct":%d,"message":"%s","status":"running"}\\n' "$1" "$2" >&3; }`,
    "# Bytes as tenths of a GB: 1.2 of 5.6 GB.",
    'gb() { local t=$(($1 * 10 / 1073741824)); printf "%d.%d" $((t / 10)) $((t % 10)); }',
    'gb_of() { printf "%s of %s GB" "$(gb "$1")" "$(gb "$2")"; }',
    `quit_if_cancelled() { if [ -e "$CANCEL" ]; then exit "$1"; fi; }`,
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
    `quit_if_cancelled ${CANCELLED_UNTOUCHED}`,
    "MNT=",
    "# Whatever happens, unmount the stick, then let the system look at it afresh.",
    "finish() {",
    '  if [ -n "$MNT" ]; then umount "$MNT" 2>/dev/null || true; rmdir "$MNT" 2>/dev/null || true; fi',
    "  flock -u 9 2>/dev/null || true",
    '  udevadm trigger --action=change "$DEV" "$PART" 2>/dev/null || true',
    "}",
    "trap finish EXIT",
    'exec 9<"$DEV"',
    `flock -x -w 30 9 || stop "Another program is using the USB drive, so nothing was written. Close it and press Write again."`,
    "# Anything mounted from the stick is unmounted first; if that fails, nothing is written.",
    `lsblk -nrpo NAME,MOUNTPOINT "$DEV" | while read -r node mnt; do`,
    `  if [ -n "$mnt" ]; then umount "$node" || stop "A window or program is using the USB drive, so nothing was written. Close it and press Write again."; fi`,
    "done",
    `quit_if_cancelled ${CANCELLED_UNTOUCHED}`,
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
      `  ${STOP_IF_CANCELLED}`,
      `  dd if="$BASE" of="$DEV" bs=4M skip=$((i * 16)) seek=$((i * 16)) count=16 iflag=fullblock conv=fdatasync status=none`,
      "  i=$((i + 1))",
      `  done_bytes=$((i * ${chunk})); [ "$done_bytes" -gt "$TOTAL" ] && done_bytes=$TOTAL`,
      `  say $((${erase} + done_bytes * ${90 - erase} / TOTAL)) "Writing SteamOS to the USB drive: $(gb_of "$done_bytes" "$TOTAL")"`,
      "done",
    );
  }
  lines.push(STOP_IF_CANCELLED);
  for (const p of o.patches) {
    lines.push(`dd if=${sq(p.file)} of="$DEV" bs=512 seek=${p.offset / 512} status=none`);
  }
  lines.push(
    "sync",
    'blockdev --flushbufs "$DEV"',
    `blockdev --rereadpt "$DEV" 2>/dev/null || partx --update "$DEV"`,
    `for _ in $(seq 1 50); do [ -b "$PART" ] && break; sleep 0.2; done`,
    `[ -b "$PART" ] || { echo "The new partition did not appear on the USB drive. Unplug it, plug it back in and press Write again." >&2; exit 1; }`,
    STOP_IF_CANCELLED,
    `say ${o.extra ? erase + 1 : 91} "Formatting the USB drive"`,
    `wipefs --all --quiet "$PART"`,
    `${mkfs} "$PART"`,
    "MNT=$(mktemp -d /tmp/bootible-mnt.XXXXXX)",
    'mount "$PART" "$MNT"',
    ...(o.extra ? copyExtra(o.extra, erase + 1, 94) : []),
    STOP_IF_CANCELLED,
    `say ${o.extra ? 94 : 95} "Copying your setup files"`,
    `cp -r ${sq(o.staging)}/. "$MNT"/`,
    "sync",
    'umount "$MNT"',
    ...checkFiles(o.staging, o.extra),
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
  /** What the plan names besides its files (the Windows installer, the driver),
   *  gathered on this computer before the stick is erased, and what it holds. */
  extra?: { root: VolumeDir; contents: ExtraContents };
  progressFile: string;
  /** The person asked to stop when this file exists. */
  cancelFile: string;
  eraseFromPct: number;
  elevate?: Elevate;
  /** Reads a /sys file (the disk's size and sector size). */
  readSys?: (path: string) => string;
  /** Runs the script as root with its output added to the progress file, and
   *  returns; throws as execFileSync does, with the exit code and error output. */
  runAsRoot?: (script: string, elevate: Elevate, progressFile: string) => void;
  findTool?: (tool: string) => string | null;
}

/** What a failed run of the script means, in words for the person. */
export function rootFailure(error: unknown, elevate: Elevate, cancelled = false): Error {
  const e = error as { status?: number | null; stderr?: string | Buffer; message?: string };
  const said = String(e.stderr ?? "").trim();
  if (e.status === CANCELLED_ERASED) return new WriteCancelled(true);
  if (e.status === CANCELLED_UNTOUCHED) return new WriteCancelled(false);
  // The password prompt never ran the script.
  const refused = elevate === "pkexec" && (e.status === 126 || e.status === 127);
  if (refused && cancelled) return new WriteCancelled(false);
  if (elevate === "pkexec" && e.status === 126) {
    return new Error(LINUX_PASSWORD_DECLINED);
  }
  if (elevate === "pkexec" && e.status === 127) {
    return new Error(
      "This computer couldn't ask for your password, so nothing was written. Sign in to a desktop session and try again.",
    );
  }
  return new Error(said.split("\n").pop() || e.message || "The USB writer stopped.");
}

function defaultRunAsRoot(script: string, elevate: Elevate, progressFile: string): void {
  const asRoot = process.getuid?.() === 0;
  const [cmd, args] = asRoot
    ? ["bash", [script]]
    : elevate === "sudo"
      ? ["sudo", ["-n", "bash", script]]
      : ["pkexec", ["/bin/bash", script]];
  const progress = openSync(progressFile, "a");
  try {
    execFileSync(cmd, args, { stdio: ["ignore", progress, "pipe"], encoding: "utf8" });
  } finally {
    closeSync(progress);
  }
}

/** The tools writing this plan needs that this computer doesn't have. */
export function missingTools(
  plan: MediaPlan,
  elevate: Elevate = "pkexec",
  find: (tool: string) => string | null = (t) => findTool(t),
): string[] {
  // udisksctl and findmnt open the Windows ISO (linux-iso.ts).
  const forIso = plan.windowsInstaller ? ["udisksctl", "findmnt"] : [];
  return [...toolsFor(plan), ...forIso, elevate].filter((t) => !find(t));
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
  const missing = missingTools(plan, elevate, find);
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
    let extra: ExtraList | undefined;
    if (o.extra) {
      // Two files for one place on the stick are found here, before it is erased.
      mergeInto(readFolder(staging), o.extra.root);
      extra = { list: join(work, "extra.list"), bytes: totalBytes(o.extra.root) };
      writeFileSync(extra.list, copyList(o.extra.root));
    }

    // The password prompt shows this name, so it says what it is for.
    const script = join(work, "write-usb-drive.sh");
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
        extra,
        cancelFile: o.cancelFile,
        eraseFromPct: o.eraseFromPct,
      }),
      { mode: 0o700 },
    );
    if (elevate === "pkexec") {
      writeFileSync(
        o.progressFile,
        `${JSON.stringify({ pct: o.eraseFromPct - 1, message: "Waiting for your password. Enter it in the prompt that opened.", status: "running" })}\n`,
        { flag: "a" },
      );
    }
    try {
      runAsRoot(script, elevate, o.progressFile);
    } catch (error) {
      throw rootFailure(error, elevate, existsSync(o.cancelFile));
    }
    return {
      partition: { index: planned.index, firstLba: planned.firstLba, lastLba: planned.lastLba },
      notWritten: notWrittenHere(plan, o.extra?.contents),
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
