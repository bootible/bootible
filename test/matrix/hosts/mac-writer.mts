// The macOS writer's check, on a Mac runner, for every L1 payload.
//   sudo -E env "PATH=$PATH" npx tsx test/matrix/hosts/mac-writer.mts [--app <bootible.app>] [target...]
//
// With --app, each stick is written the way the app writes it: the packaged
// app's own binary runs mac-writer-runner.js in Node mode on a job file, as the
// password prompt does, and the result is read from its progress lines. A plan
// the Mac can't write yet must be refused with the disk untouched.
//
// For each target: builds its media plan with core, attaches a blank image file
// as a disk with hdiutil, writes the plan to that disk with the macOS writer
// (packages/app/src/main/macos-disk-writer.ts), then checks the table, file
// system, label and files against the plan, as L1 does on Linux. Needs root (the
// writer opens the raw disk) and sgdisk (brew install gptfdisk). It only ever
// writes to disks it attached itself.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaPlan } from "@bootible/core";
import { gptParts } from "../../../packages/app/src/main/linux-image-writer.ts";
import { writePlanToDisk } from "../../../packages/app/src/main/macos-disk-writer.ts";
import { notWrittenHere, type PlanWriteReport, runCommand as run } from "../../../packages/app/src/main/plan-table.ts";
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

/** Detach a disk image. macOS can hold a volume it just saw mounted (Spotlight,
 *  say) for a moment, so a "Resource busy" is tried again before it counts. */
function detach(disk: string): void {
  for (let attempt = 1; ; attempt++) {
    try {
      run("hdiutil", ["detach", disk, "-force"]);
      return;
    } catch (error) {
      const said = `${(error as Error).message} ${(error as { stderr?: string }).stderr ?? ""}`;
      if (attempt >= 5 || !/Resource busy/.test(said)) throw error;
      console.log(`${disk} is busy; detaching again (attempt ${attempt + 1} of 5)`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    }
  }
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

/** Write through the packaged app's runner, as the password prompt runs it. Returns the
 *  report read back from the disk, or null when the runner refused (as it must for a plan
 *  the Mac can't write yet). */
function writeViaApp(
  app: string,
  plan: MediaPlan,
  disk: string,
  work: string,
  baseImage: string | undefined,
  check: (ok: boolean, message: string) => void,
): PlanWriteReport | null {
  const job = {
    disk,
    plan,
    ...(baseImage ? { image: { path: baseImage } } : {}),
    ownerUid: 0,
    ownerGid: 0,
    progressFile: join(work, "run.ndjson"),
    cancelFile: join(work, "run.cancel"),
    lockFile: join(work, "run.lock"),
    eraseFromPct: 47,
  };
  writeFileSync(join(work, "job.json"), JSON.stringify(job), { mode: 0o600 });
  writeFileSync(job.progressFile, "");
  const runner = join(app, "Contents/Resources/app.asar/out/main/mac-writer-runner.js");
  const ran = spawnSync(join(app, "Contents/MacOS/bootible"), [runner, join(work, "job.json")], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
  });
  const lines = readFileSync(job.progressFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { pct: number; message: string; status: string });
  const last = lines.at(-1);
  check(!existsSync(job.lockFile), "the runner left its lock file behind");
  const missing = notWrittenHere(plan);
  if (missing.length > 0) {
    check(
      last?.status === "error" && /can't yet write .*nothing was written/.test(last.message),
      `the runner did not refuse a plan it can't write: ${last?.message ?? ran.stderr}`,
    );
    const start = readBytes(join(work, "stick.img"), 0, MiB);
    check(start.every((byte) => byte === 0), "the runner changed the disk while refusing");
    return null;
  }
  check(last?.status === "done", `the runner did not finish: ${last?.message ?? `exit ${ran.status} ${ran.stderr}`}`);
  const pcts = lines.map((l) => l.pct);
  check(pcts.every((p, i) => i === 0 || p >= (pcts[i - 1] ?? 0)), `progress went backwards: ${pcts.join(", ")}`);
  const bootible = gptParts(disk).find((p) => p.name === plan.partition.label);
  if (!bootible) throw new Error(`no ${plan.partition.label} partition after the runner wrote the disk`);
  return { partition: { index: bootible.index, firstLba: bootible.first, lastLba: bootible.last }, notWritten: [] };
}

function writeAndCheck(
  target: string,
  plan: MediaPlan,
  app?: string,
): { failures: string[]; report?: PlanWriteReport } {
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
    console.log(`${target}: writing ${plan.media} to ${disk}${app ? " through the packaged app" : ""}`);
    if (app) {
      report = writeViaApp(app, plan, disk, work, recovery, check) ?? undefined;
    } else {
      report = writePlanToDisk({ plan, disk, baseImage: recovery });
    }
    if (report) checkDisk(plan, disk, report, work, check);
  } finally {
    detach(disk);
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
const args = process.argv.slice(2);
const appAt = args.indexOf("--app");
const app = appAt >= 0 ? args.splice(appAt, 2)[1] : undefined;
if (appAt >= 0 && !app) {
  console.error("--app needs the path of bootible.app");
  process.exit(2);
}
const targets = args.length > 0 ? args : Object.keys(L1_PAYLOADS);
const summary = [
  app ? "### macOS writer on disk images, through the packaged app" : "### macOS writer on disk images",
  "",
];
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
    result = writeAndCheck(target, plan, app);
  } catch (e) {
    result = { failures: [`the write stopped: ${(e as Error).message}`] };
  }
  // Through the app, a plan the Mac can't write yet is checked by its refusal.
  const notChecked = app ? [] : (result.report?.notWritten ?? []);
  if (result.failures.length > 0) {
    failed++;
    console.error(`${target} failed:\n  ${result.failures.join("\n  ")}`);
  } else {
    console.log(`${target} passed${notChecked.length ? `; not written here, so not checked: ${notChecked.join(", ")}` : ""}`);
  }
  const refused = app && notWrittenHere(plan).length > 0 ? " (refused, as it must be until the Mac writes Windows installers)" : "";
  summary.push(`- ${target} (${plan.media}): ${result.failures.length === 0 ? "passed" : "failed"}${refused}`);
  for (const f of result.failures) summary.push(`  - ${f}`);
  for (const what of notChecked) summary.push(`  - not checked: ${what}, which only the Windows writer puts on a stick`);
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
process.exit(failed > 0 ? 1 : 0);
