// The Linux writer's check, on a Linux runner, for every Deck stick.
//   npx tsx test/matrix/hosts/linux-writer.mts [--app <unpacked app folder>] [target...]
//
// Runs as an ordinary user with passwordless sudo, as CI's runners have, so the
// split the app relies on is tested: the table and files are worked out as the
// user and only the generated script runs as root (through sudo here, through
// the password prompt in the app). With --app, each stick is written by the
// packaged app's own binary running linux-writer-runner.js in Node mode on a
// job file, as the app starts it, and the result is read from its progress lines.
//
// For each target: builds its media plan with core, attaches a blank image file
// as a loop device, writes the plan to that device, then checks the table, file
// system, label and files against the plan. It only ever writes to loop devices
// it attached itself. A Windows install stick can't be written from Linux yet,
// so it is listed as not run.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { deckProvisionMediaPlan, type MediaPlan } from "@bootible/core";
import { writePlanToLinuxDisk } from "../../../packages/app/src/main/linux-disk-writer.ts";
import { readDiskseq } from "../../../packages/app/src/main/linux-disks.ts";
import { gptParts } from "../../../packages/app/src/main/linux-image-writer.ts";
import type { PlanWriteReport } from "../../../packages/app/src/main/plan-table.ts";
import { fatPathProblem } from "../l1/fat.mts";
import { L1_PAYLOADS } from "../l1/payloads.mts";
import { hashSectors, MiB, SECTOR, sparseFile, standInRecoveryImage } from "../stand-in.mts";

const FAT32_MAX_FILE = 2 ** 32 - 1;
const BASIC_DATA = "EBD0A0A2-B9E5-4433-87C0-68B6B72699C7";
const BLKID_TYPE: Record<MediaPlan["partition"]["filesystem"], string> = { fat32: "vfat", exfat: "exfat" };

/** The Deck sticks: the reimage (L1's steamos-stable) and the setup-only stick, which the app erases first. */
const PLANS: Record<string, () => MediaPlan> = {
  ...L1_PAYLOADS,
  "deck-provision": () => ({ ...deckProvisionMediaPlan({}), table: "new-gpt" }),
};

function sh(cmd: string, args: string[], asRoot = false): string {
  const [c, a] = asRoot ? ["sudo", ["-n", cmd, ...args]] : [cmd, args];
  const r = spawnSync(c, a, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${[c, ...a].join(" ")}: ${r.stderr || r.error?.message}`);
  return r.stdout;
}

const partitionNode = (dev: string, index: number) => `${dev}p${index}`;

/** Check the table and the BOOTIBLE partition's file system, label and files against the plan. */
function checkDisk(
  plan: MediaPlan,
  dev: string,
  image: string,
  report: PlanWriteReport,
  work: string,
  check: (ok: boolean, message: string) => void,
): void {
  const { partition } = plan;
  check(/No problems found/.test(sh("sgdisk", ["--verify", image])), "the GPT does not verify");
  const entry = gptParts(image).find((p) => p.index === report.partition.index);
  check(entry?.name === partition.label, `partition name is "${entry?.name}", the plan says ${partition.label}`);
  check(sh("sgdisk", [`--info=${report.partition.index}`, image]).includes(BASIC_DATA), "BOOTIBLE is not a basic-data partition");
  const bytes = (report.partition.lastLba - report.partition.firstLba + 1) * SECTOR;
  if (partition.maxBytes !== null) {
    check(bytes <= partition.maxBytes, `BOOTIBLE is ${bytes} bytes, over the plan's ${partition.maxBytes}`);
  }

  const part = partitionNode(dev, report.partition.index);
  const fs = sh("blkid", ["-o", "value", "-s", "TYPE", part], true).trim();
  check(fs === BLKID_TYPE[partition.filesystem], `BOOTIBLE is ${fs}, the plan says ${partition.filesystem}`);
  const label = sh("blkid", ["-o", "value", "-s", "LABEL", part], true).trim();
  check(label === partition.label, `the volume label is "${label}", the plan says ${partition.label}`);

  const at = join(work, "mnt");
  mkdirSync(at, { recursive: true });
  sh("mount", ["-o", `ro,uid=${process.getuid?.()}`, part, at], true);
  try {
    for (const f of plan.files) {
      const p = join(at, f.path);
      if (!existsSync(p)) {
        check(false, `missing on the stick: ${f.path}`);
        continue;
      }
      const want = f.copyFrom ? readFileSync(f.copyFrom) : Buffer.from(f.content, "utf8");
      const got = readFileSync(p);
      check(got.equals(want), `content differs: ${f.path}`);
      if (partition.filesystem === "fat32") check(got.length <= FAT32_MAX_FILE, `over FAT32's 4 GiB limit: ${f.path}`);
      const problem = fatPathProblem(f.path);
      check(problem === null, `${f.path}: ${problem}`);
    }
  } finally {
    sh("umount", [at], true);
  }
}

/** Write through the packaged app's runner, as the app starts it, and return the report read back from the disk. */
function writeViaApp(
  app: string,
  plan: MediaPlan,
  dev: string,
  image: string,
  work: string,
  baseImage: string | undefined,
  check: (ok: boolean, message: string) => void,
): PlanWriteReport {
  const job = {
    disk: dev,
    diskseq: readDiskseq(basename(dev)),
    elevate: "sudo",
    plan,
    ...(baseImage ? { image: { path: baseImage } } : {}),
    ownerUid: process.getuid?.() ?? 0,
    ownerGid: process.getgid?.() ?? 0,
    progressFile: join(work, "run.ndjson"),
    cancelFile: join(work, "run.cancel"),
    lockFile: join(work, "run.lock"),
    eraseFromPct: 47,
  };
  writeFileSync(join(work, "job.json"), JSON.stringify(job), { mode: 0o600 });
  writeFileSync(job.progressFile, "");
  const runner = join(app, "resources/app.asar/out/main/linux-writer-runner.js");
  const ran = spawnSync(join(app, "bootible"), [runner, join(work, "job.json")], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
  });
  const lines = readFileSync(job.progressFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { pct: number; message: string; status: string });
  const last = lines.at(-1);
  check(!existsSync(job.lockFile), "the runner left its lock file behind");
  check(last?.status === "done", `the runner did not finish: ${last?.message ?? `exit ${ran.status} ${ran.stderr}`}`);
  const pcts = lines.map((l) => l.pct);
  check(pcts.every((p, i) => i === 0 || p >= (pcts[i - 1] ?? 0)), `progress went backwards: ${pcts.join(", ")}`);
  const bootible = gptParts(image).find((p) => p.name === plan.partition.label);
  if (!bootible) throw new Error(`no ${plan.partition.label} partition after the runner wrote the disk`);
  return { partition: { index: bootible.index, firstLba: bootible.first, lastLba: bootible.last }, notWritten: [] };
}

function writeAndCheck(target: string, plan: MediaPlan, app?: string): string[] {
  const failures: string[] = [];
  const check = (ok: boolean, message: string) => {
    if (!ok) failures.push(message);
  };
  const work = mkdtempSync(join(tmpdir(), `linux-${target}-`));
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

  const dev = sh("losetup", ["--find", "--show", "--partscan", image], true).trim();
  let report: PlanWriteReport | undefined;
  try {
    console.log(`${target}: writing ${plan.media} to ${dev}${app ? " through the packaged app" : ""}`);
    if (app) {
      report = writeViaApp(app, plan, dev, image, work, recovery, check);
    } else {
      const progressFile = join(work, "run.ndjson");
      writeFileSync(progressFile, "");
      report = writePlanToLinuxDisk({
        plan,
        disk: dev,
        diskseq: readDiskseq(basename(dev)),
        baseImage: recovery,
        progressFile,
        eraseFromPct: 47,
        elevate: "sudo",
      });
    }
    checkDisk(plan, dev, image, report, work, check);
  } finally {
    sh("losetup", ["--detach", dev], true);
  }
  if (report && plan.base) {
    baseParts.forEach((p, i) => {
      check(hashSectors(image, p) === before[i], `base image partition ${p.name} changed`);
    });
    check(report.partition.firstLba > Math.max(...baseParts.map((p) => p.last)), "BOOTIBLE overlaps the base image");
  }
  return failures;
}

if (process.getuid?.() === 0) {
  console.error("Run this as an ordinary user with passwordless sudo: it tests what runs as the user and what runs as root.");
  process.exit(2);
}
const args = process.argv.slice(2);
const appAt = args.indexOf("--app");
const app = appAt >= 0 ? args.splice(appAt, 2)[1] : undefined;
if (appAt >= 0 && !app) {
  console.error("--app needs the unpacked app folder");
  process.exit(2);
}
const targets = args.length > 0 ? args : Object.keys(PLANS);
const summary = [app ? "### Linux writer on loop devices, through the packaged app" : "### Linux writer on loop devices", ""];
let failed = 0;
for (const target of targets) {
  const build = PLANS[target];
  if (!build) {
    console.error(`no payload for "${target}". Known: ${Object.keys(PLANS).join(", ")}`);
    process.exit(2);
  }
  const plan = build();
  if (plan.windowsInstaller) {
    console.log(`${target}: not run, a Windows install stick can't be written from Linux yet`);
    summary.push(`- ${target} (${plan.media}): not run, a Windows install stick can't be written from Linux yet`);
    continue;
  }
  let failures: string[];
  try {
    failures = writeAndCheck(target, plan, app);
  } catch (e) {
    failures = [`the write stopped: ${(e as Error).message}`];
  }
  if (failures.length > 0) {
    failed++;
    console.error(`${target} failed:\n  ${failures.join("\n  ")}`);
  } else {
    console.log(`${target} passed`);
  }
  summary.push(`- ${target} (${plan.media}): ${failures.length === 0 ? "passed" : "failed"}`);
  for (const f of failures) summary.push(`  - ${f}`);
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
process.exit(failed > 0 ? 1 : 0);
