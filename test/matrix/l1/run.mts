// L1 payload check for one target, on Linux with loop devices.
//   tsx test/matrix/l1/run.mts <target>
//
// Builds the target's media plan with core, writes it to an image file with the
// Linux image writer (packages/app/src/main/linux-image-writer.ts), then
// loop-mounts the image and checks the partitions, file systems, labels and
// files against the plan. Needs sudo (losetup, mkfs, mount), gdisk, dosfstools
// and exfatprogs. It only ever touches loop devices it created itself.
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaPlan } from "@bootible/core";
import {
  gptParts,
  type ImageWriteReport,
  runCommand as run,
  writePlanToImage,
} from "../../../packages/app/src/main/linux-image-writer.ts";
import { fatPathProblem } from "./fat.mts";
import { L1_PAYLOADS } from "./payloads.mts";

const MiB = 1024 * 1024;
const SECTOR = 512;
const FAT32_MAX_FILE = 2 ** 32 - 1;
const BASIC_DATA = "EBD0A0A2-B9E5-4433-87C0-68B6B72699C7";

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  if (!ok) failures.push(message);
};

function sparseFile(path: string, bytes: number): void {
  run("truncate", ["-s", String(bytes), path]);
}

function blkid(part: string, tag: string): string {
  return run("blkid", ["-o", "value", "-s", tag, part], true).trim();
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

function hashSectors(image: string, part: { first: number; last: number }): string {
  const bytes = readBytes(image, part.first * SECTOR, (part.last - part.first + 1) * SECTOR);
  return createHash("sha256").update(bytes).digest("hex");
}

/** Check the BOOTIBLE partition's table entry, file system, label and every file against the plan. */
function checkBootible(plan: MediaPlan, image: string, report: ImageWriteReport, work: string): void {
  const { partition } = plan;
  const entry = gptParts(image).find((p) => p.index === report.partition.index);
  check(entry?.name === partition.label, `partition name is "${entry?.name}", the plan says ${partition.label}`);
  const info = run("sgdisk", [`--info=${report.partition.index}`, image]);
  check(info.includes(BASIC_DATA), "BOOTIBLE is not a basic-data partition");
  const bytes = (report.partition.lastLba - report.partition.firstLba + 1) * SECTOR;
  if (partition.maxBytes !== null) {
    check(bytes <= partition.maxBytes, `BOOTIBLE is ${bytes} bytes, over the plan's ${partition.maxBytes}`);
  }

  const dev = run("losetup", ["--find", "--show", "--partscan", image], true).trim();
  const at = join(work, "mnt");
  try {
    run("udevadm", ["settle"], true);
    const node = `${dev}p${report.partition.index}`;
    check(existsSync(node), `the kernel did not find ${node} in the table`);
    const type = blkid(node, "TYPE");
    check(type === (partition.filesystem === "fat32" ? "vfat" : "exfat"), `BOOTIBLE is ${type}, the plan says ${partition.filesystem}`);
    if (partition.filesystem === "fat32") {
      // blkid doesn't report the FAT width on every util-linux, so read the boot
      // sector: a FAT32 volume names its type at byte 82.
      const fat = readBytes(image, report.partition.firstLba * SECTOR + 82, 8).toString("ascii");
      check(fat === "FAT32   ", "BOOTIBLE is not FAT32");
    }
    check(blkid(node, "LABEL") === partition.label, `the volume label is not ${partition.label}`);

    mkdirSync(at, { recursive: true });
    run("mount", ["-o", `ro,uid=${process.getuid?.()},gid=${process.getgid?.()}`, node, at], true);
    try {
      for (const f of plan.files) {
        const p = join(at, f.path);
        if (!existsSync(p)) {
          failures.push(`missing on the stick: ${f.path}`);
          continue;
        }
        const want = f.copyFrom ? readFileSync(f.copyFrom) : Buffer.from(f.content, "utf8");
        check(readFileSync(p).equals(want), `content differs: ${f.path}`);
        if (partition.filesystem === "fat32") {
          check(statSync(p).size <= FAT32_MAX_FILE, `over FAT32's 4 GiB limit: ${f.path}`);
        }
        const problem = fatPathProblem(f.path);
        check(problem === null, `${f.path}: ${problem}`);
      }
    } finally {
      run("umount", [at], true);
    }
  } finally {
    run("losetup", ["--detach", dev], true);
  }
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

function writeAndCheck(plan: MediaPlan, work: string): ImageWriteReport {
  const image = join(work, "stick.img");
  sparseFile(image, 1024 * MiB);
  if (!plan.base) {
    const report = writePlanToImage({ plan, image });
    checkBootible(plan, image, report, work);
    return report;
  }

  const recovery = join(work, "recovery.img");
  standInRecoveryImage(recovery);
  const baseParts = gptParts(recovery);
  const before = baseParts.map((p) => hashSectors(recovery, p));
  const report = writePlanToImage({ plan, image, baseImage: recovery });
  check(/No problems found/.test(run("sgdisk", ["--verify", image])), "the extended GPT does not verify");
  baseParts.forEach((p, i) => {
    check(hashSectors(image, p) === before[i], `base image partition ${p.name} changed`);
  });
  check(report.partition.firstLba > Math.max(...baseParts.map((p) => p.last)), "BOOTIBLE overlaps the base image");
  checkBootible(plan, image, report, work);
  return report;
}

const target = process.argv[2] ?? "";
const build = L1_PAYLOADS[target];
if (!build) {
  console.error(`no L1 payload for "${target}". Known: ${Object.keys(L1_PAYLOADS).join(", ")}`);
  process.exit(2);
}
const plan = build();
const work = mkdtempSync(join(tmpdir(), `l1-${target}-`));
console.log(`L1 ${target}: ${plan.media}, ${plan.files.length} files, in ${work}`);
const report = writeAndCheck(plan, work);

const notChecked = report.notWritten.map((what) => `- ${what}: not written by the Linux image writer, so not checked`);
if (notChecked.length > 0) console.log(`L1 ${target} did not check:\n${notChecked.join("\n")}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [`### L1 ${target}`, "", `${plan.media}: ${failures.length === 0 ? "passed" : "failed"}`];
  if (notChecked.length > 0) lines.push("", "Not checked:", ...notChecked);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
}

if (failures.length > 0) {
  console.error(`L1 ${target} failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`L1 ${target} passed`);
