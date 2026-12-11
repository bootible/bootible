// The macOS writer's check, on a Mac runner, for every L1 payload.
//   sudo -E env "PATH=$PATH" npx tsx test/matrix/hosts/mac-writer.mts [target...]
//
// For each target: builds its media plan with core, attaches a blank image file
// as a disk with hdiutil, writes the plan to that disk with the macOS writer
// (packages/app/src/main/macos-disk-writer.ts), then checks the table, file
// system, label and files against the plan, as L1 does on Linux. Needs root (the
// writer opens the raw disk) and sgdisk (brew install gptfdisk). It only ever
// writes to disks it attached itself.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaPlan } from "@bootible/core";
import { gptParts } from "../../../packages/app/src/main/linux-image-writer.ts";
import { writePlanToDisk } from "../../../packages/app/src/main/macos-disk-writer.ts";
import { type PlanWriteReport, runCommand as run } from "../../../packages/app/src/main/plan-table.ts";
import { fatPathProblem } from "../l1/fat.mts";
import { L1_PAYLOADS } from "../l1/payloads.mts";
import { hashSectors, MiB, readBytes, SECTOR, sparseFile, standInRecoveryImage } from "../stand-in.mts";

const FAT32_MAX_FILE = 2 ** 32 - 1;
const BASIC_DATA = "EBD0A0A2-B9E5-4433-87C0-68B6B72699C7";
const DISKUTIL_FS: Record<MediaPlan["partition"]["filesystem"], string> = { fat32: "msdos", exfat: "exfat" };

function plistValue(xml: string, key: string): string | undefined {
  const m = new RegExp(`<key>${key}</key>\\s*<(?:string|integer)>([^<]*)<`).exec(xml);
  return m?.[1];
}

function attach(image: string): string {
  const out = run("hdiutil", ["attach", "-imagekey", "diskimage-class=CRawDiskImage", "-nomount", image]);
  const disk = /^(\/dev\/disk\d+)\b/m.exec(out)?.[1];
  if (!disk) throw new Error(`hdiutil attach gave no disk:\n${out}`);
  return disk;
}

/** Check the disk's table and the BOOTIBLE partition's file system, label and files against the plan. */
function checkDisk(
  plan: MediaPlan,
  disk: string,
  report: PlanWriteReport,
  work: string,
  check: (ok: boolean, message: string) => void,
): void {
  const { partition } = plan;
  if (plan.table !== "keep") {
    check(/No problems found/.test(run("sgdisk", ["--verify", disk])), "the GPT does not verify");
  }
  const entry = gptParts(disk).find((p) => p.index === report.partition.index);
  check(entry?.name === partition.label, `partition name is "${entry?.name}", the plan says ${partition.label}`);
  check(run("sgdisk", [`--info=${report.partition.index}`, disk]).includes(BASIC_DATA), "BOOTIBLE is not a basic-data partition");
  const bytes = (report.partition.lastLba - report.partition.firstLba + 1) * SECTOR;
  if (partition.maxBytes !== null) {
    check(bytes <= partition.maxBytes, `BOOTIBLE is ${bytes} bytes, over the plan's ${partition.maxBytes}`);
  }

  const slice = `${disk}s${report.partition.index}`;
  const info = run("diskutil", ["info", "-plist", slice]);
  const fs = plistValue(info, "FilesystemType");
  check(fs === DISKUTIL_FS[partition.filesystem], `BOOTIBLE is ${fs}, the plan says ${partition.filesystem}`);
  const label = plistValue(info, "VolumeName");
  check(label === partition.label, `the volume label is "${label}", the plan says ${partition.label}`);
  if (partition.filesystem === "fat32") {
    const raw = disk.replace("/dev/disk", "/dev/rdisk");
    const fat = readBytes(raw, report.partition.firstLba * SECTOR, SECTOR).subarray(82, 90).toString("ascii");
    check(fat === "FAT32   ", "BOOTIBLE is not FAT32");
  }

  const at = join(work, "mnt");
  mkdirSync(at, { recursive: true });
  run("diskutil", ["mount", "readOnly", "-mountPoint", at, slice]);
  try {
    for (const f of plan.files) {
      const p = join(at, f.path);
      if (!existsSync(p)) {
        check(false, `missing on the stick: ${f.path}`);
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
    run("diskutil", ["unmount", at]);
  }
}

function writeAndCheck(target: string, plan: MediaPlan): { failures: string[]; report?: PlanWriteReport } {
  const failures: string[] = [];
  const check = (ok: boolean, message: string) => {
    if (!ok) failures.push(message);
  };
  const work = mkdtempSync(join(tmpdir(), `mac-${target}-`));
  const image = join(work, "stick.img");
  sparseFile(image, 1024 * MiB);

  let recovery: string | undefined;
  let baseParts: ReturnType<typeof gptParts> = [];
  let before: string[] = [];
  if (plan.base) {
    recovery = join(work, "recovery.img");
    standInRecoveryImage(recovery);
    baseParts = gptParts(recovery);
    before = baseParts.map((p) => hashSectors(recovery as string, p));
  }

  const disk = attach(image);
  let report: PlanWriteReport | undefined;
  try {
    console.log(`${target}: writing ${plan.media} to ${disk}`);
    report = writePlanToDisk({ plan, disk, baseImage: recovery });
    checkDisk(plan, disk, report, work, check);
  } finally {
    run("hdiutil", ["detach", disk, "-force"]);
  }
  if (report && plan.base) {
    baseParts.forEach((p, i) => {
      check(hashSectors(image, p) === before[i], `base image partition ${p.name} changed`);
    });
    check(report.partition.firstLba > Math.max(...baseParts.map((p) => p.last)), "BOOTIBLE overlaps the base image");
  }
  return { failures, report };
}

if (process.getuid?.() !== 0) {
  console.error("Run this as root: the macOS writer opens the raw disk.");
  process.exit(2);
}
const targets = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(L1_PAYLOADS);
const summary = ["### macOS writer on disk images", ""];
let failed = 0;
for (const target of targets) {
  const build = L1_PAYLOADS[target];
  if (!build) {
    console.error(`no payload for "${target}". Known: ${Object.keys(L1_PAYLOADS).join(", ")}`);
    process.exit(2);
  }
  const plan = build();
  let result: ReturnType<typeof writeAndCheck>;
  try {
    result = writeAndCheck(target, plan);
  } catch (e) {
    result = { failures: [`the write stopped: ${(e as Error).message}`] };
  }
  const notChecked = result.report?.notWritten ?? [];
  if (result.failures.length > 0) {
    failed++;
    console.error(`${target} failed:\n  ${result.failures.join("\n  ")}`);
  } else {
    console.log(`${target} passed${notChecked.length ? `; not written here, so not checked: ${notChecked.join(", ")}` : ""}`);
  }
  summary.push(`- ${target} (${plan.media}): ${result.failures.length === 0 ? "passed" : "failed"}`);
  for (const f of result.failures) summary.push(`  - ${f}`);
  for (const what of notChecked) summary.push(`  - not checked: ${what}, which only the Windows writer puts on a stick`);
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
process.exit(failed > 0 ? 1 : 0);
