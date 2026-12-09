// L1 payload check for one target, on Linux with loop devices.
//   tsx test/matrix/l1/run.mts <target>
//
// Lays bootible's payload onto an image file the way the shipped Windows writer
// lays it onto a stick, loop-mounts it, and checks partitions, filesystems and
// files. Needs sudo (losetup, mkfs, mount), gdisk, dosfstools, exfatprogs and
// pwsh. It only ever touches loop devices it created itself.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BundleFile } from "@bootible/core";
import { fatPathProblem } from "./fat.mts";
import { L1_PAYLOADS } from "./payloads.mts";

const MiB = 1024 * 1024;
const SECTOR = 512;
const FAT32_MAX_FILE = 2 ** 32 - 1;
const root = fileURLToPath(new URL("../../../", import.meta.url));

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  if (!ok) failures.push(message);
};

function run(cmd: string, args: string[], sudo = false): string {
  const [file, argv] = sudo ? ["sudo", [cmd, ...args]] : [cmd, args];
  return execFileSync(file, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function sparseFile(path: string, bytes: number): void {
  run("truncate", ["-s", String(bytes), path]);
}

/** Attach an image as a loop device with partition scanning; returns /dev/loopN. */
function attach(image: string): string {
  const dev = run("losetup", ["--find", "--show", "--partscan", image], true).trim();
  run("udevadm", ["settle"], true);
  return dev;
}

function detach(dev: string): void {
  run("losetup", ["--detach", dev], true);
}

function mount(part: string, at: string): void {
  mkdirSync(at, { recursive: true });
  run("mount", ["-o", `uid=${process.getuid?.()},gid=${process.getgid?.()}`, part, at], true);
}

function unmount(at: string): void {
  run("umount", [at], true);
}

function blkid(part: string, tag: string): string {
  return run("blkid", ["-o", "value", "-s", tag, part], true).trim();
}

function copyBundle(files: BundleFile[], into: string): void {
  for (const f of files) {
    if (f.copyFrom) throw new Error(`${f.path}: L1 fixtures don't stage host files`);
    const dest = join(into, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, f.content);
  }
  run("sync", []);
}

function verifyBundle(files: BundleFile[], at: string, fat32: boolean): void {
  for (const f of files) {
    const p = join(at, f.path);
    if (!existsSync(p)) {
      failures.push(`missing on the stick: ${f.path}`);
      continue;
    }
    check(readFileSync(p, "utf8") === f.content, `content differs: ${f.path}`);
    if (fat32) check(statSync(p).size <= FAT32_MAX_FILE, `over FAT32's 4 GiB limit: ${f.path}`);
    const problem = fatPathProblem(f.path);
    check(problem === null, `${f.path}: ${problem}`);
  }
}

/** Write, unmount, remount and read back the bundle. */
function roundTrip(part: string, files: BundleFile[], work: string, fat32: boolean): void {
  const at = join(work, "mnt");
  mount(part, at);
  copyBundle(files, at);
  unmount(at);
  mount(part, at);
  try {
    verifyBundle(files, at, fat32);
  } finally {
    unmount(at);
  }
}

function usbFat32(files: BundleFile[], work: string): void {
  const image = join(work, "usb.img");
  sparseFile(image, 1024 * MiB);
  // prepare-usb.ps1: GPT, one basic-data partition (at most 32 GiB), FAT32, BOOTIBLE.
  run("sgdisk", ["--clear", "--new=1:0:0", "--typecode=1:0700", "--change-name=1:BOOTIBLE", image]);
  const dev = attach(image);
  try {
    const part = `${dev}p1`;
    run("mkfs.vfat", ["-F", "32", "-n", "BOOTIBLE", part], true);
    check(blkid(part, "TYPE") === "vfat", "BOOTIBLE is not FAT");
    // blkid doesn't report the FAT width on every util-linux, so read the boot
    // sector: a FAT32 volume names its type at byte 82.
    const first = gptParts(image).find((p) => p.index === 1)?.first ?? 0;
    check(readBytes(image, first * SECTOR + 82, 8).toString("ascii") === "FAT32   ", "BOOTIBLE is not FAT32");
    check(blkid(part, "LABEL") === "BOOTIBLE", "partition label is not BOOTIBLE");
    roundTrip(part, files, work, true);
  } finally {
    detach(dev);
  }
}

interface GptPart {
  index: number;
  first: number;
  last: number;
  name: string;
}

function gptParts(image: string): GptPart[] {
  const out = run("sgdisk", ["--print", image]);
  return [...out.matchAll(/^\s+(\d+)\s+(\d+)\s+(\d+)\s+\S+\s+\S+\s+\S+\s+(.*)$/gm)].map((m) => ({
    index: Number(m[1]),
    first: Number(m[2]),
    last: Number(m[3]),
    name: (m[4] ?? "").trim(),
  }));
}

function readBytes(image: string, offset: number, length: number): Buffer {
  const bytes = Buffer.alloc(length);
  const fd = openSync(image, "r");
  try {
    readSync(fd, bytes, 0, length, offset);
  } finally {
    closeSync(fd);
  }
  return bytes;
}

function hashSectors(image: string, part: GptPart): string {
  const bytes = readBytes(image, part.first * SECTOR, (part.last - part.first + 1) * SECTOR);
  return createHash("sha256").update(bytes).digest("hex");
}

/** A small stand-in for the SteamOS recovery image: an ESP and a rootfs with data. */
function standInRecoveryImage(path: string): void {
  sparseFile(path, 64 * MiB);
  run("sgdisk", [
    "--clear",
    "--new=1:2048:+16M",
    "--typecode=1:ef00",
    "--change-name=1:esp",
    "--new=2:0:0",
    "--typecode=2:8300",
    "--change-name=2:rootfs",
    path,
  ]);
  for (const p of gptParts(path)) {
    run("dd", ["if=/dev/urandom", `of=${path}`, "bs=512", `seek=${p.first}`, "count=64", "conv=notrunc"]);
  }
}

function deckSteamos(files: BundleFile[], work: string): void {
  const recovery = join(work, "recovery.img");
  const image = join(work, "deck.img");
  standInRecoveryImage(recovery);
  const steamosParts = gptParts(recovery);
  const before = steamosParts.map((p) => hashSectors(recovery, p));

  // prepare-deck-usb.ps1: write the image raw, then move the GPT with deck-gpt.ps1.
  sparseFile(image, 1024 * MiB);
  run("dd", [`if=${recovery}`, `of=${image}`, "bs=1M", "conv=notrunc"]);
  const script = join(root, "packages/app/resources/deck-gpt.ps1");
  const relocated = run("pwsh", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `. '${script}'; $s = [IO.File]::Open('${image}', 'Open', 'ReadWrite'); ` +
      `try { (Invoke-GptRelocation -Stream $s -DiskSectors ${(1024 * MiB) / SECTOR}).PartitionStartLba } finally { $s.Dispose() }`,
  ]).trim();

  check(/No problems found/.test(run("sgdisk", ["--verify", image])), "the relocated GPT does not verify");
  const parts = gptParts(image);
  const bootible = parts.find((p) => p.name === "BOOTIBLE");
  check(bootible !== undefined, "no BOOTIBLE partition after the GPT relocation");
  check(String(bootible?.first) === relocated, `BOOTIBLE starts at ${bootible?.first}, the plan said ${relocated}`);
  steamosParts.forEach((p, i) => {
    check(hashSectors(image, p) === before[i], `SteamOS partition ${p.name} changed`);
  });
  if (!bootible) return;

  const dev = attach(image);
  try {
    const part = `${dev}p${bootible.index}`;
    check(existsSync(part), `the kernel did not find ${part} in the relocated GPT`);
    run("mkfs.exfat", ["-L", "BOOTIBLE", part], true);
    check(blkid(part, "TYPE") === "exfat", "BOOTIBLE is not exFAT");
    roundTrip(part, files, work, false);
  } finally {
    detach(dev);
  }
}

const target = process.argv[2] ?? "";
const payload = L1_PAYLOADS[target];
if (!payload) {
  console.error(`no L1 payload for "${target}". Known: ${Object.keys(L1_PAYLOADS).join(", ")}`);
  process.exit(2);
}
const { layout, files } = payload();
const work = mkdtempSync(join(tmpdir(), `l1-${target}-`));
console.log(`L1 ${target}: ${layout}, ${files.length} files, in ${work}`);
(layout === "usb-fat32" ? usbFat32 : deckSteamos)(files, work);

if (failures.length > 0) {
  console.error(`L1 ${target} failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`L1 ${target} passed`);
