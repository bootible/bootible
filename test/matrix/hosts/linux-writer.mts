// The Linux writer's check, on a Linux runner, for every Deck stick.
//   npx tsx test/matrix/hosts/linux-writer.mts [--app <unpacked app folder>] [target...]
//
// Runs as an ordinary user with passwordless sudo, as CI's runners have, so the
// split the app relies on is tested: the table and files are worked out as the
// user and only the generated script runs as root, through sudo. With --app, each stick is written by the
// packaged app's own binary running linux-writer-runner.js in Node mode on a
// job file, as the app starts it, and the result is read from its progress lines.
// The app's own pkexec runs the script then: a polkit rule stands in for the
// person typing their password.
//
// For each target: builds its media plan with core, attaches a blank image file
// as a loop device, writes the plan to that device, then checks the table, file
// system, label and files against the plan. It only ever writes to loop devices
// it attached itself. The run's files sit directly in /tmp, as the app's do: on
// most systems root can't write to another user's file there, which an earlier
// version of the writer did and this check, using a folder of its own, missed.
// A stand-in for a desktop runs during every write, mounting each file system as
// soon as udev announces it, as Cinnamon does. It mounts the Windows ISO too, a
// moment after it is attached, and must never find it mounted already: Cinnamon
// shows "Unable to mount" over the app when it does.
// The runner waits for the person before it asks for the password; a small shell
// loop stands in for their Continue.
// Each write is also cancelled part-way once, and must stop. A Windows install stick is written through the packaged app
// only, which brings the Windows files: from a small stand-in ISO, opened through
// udisks as the app does, with its image split into small parts. The WiFi driver
// is the real one from Microsoft's catalog; if that can't be reached the driver
// is reported as not checked.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { MediaPlan } from "@bootible/core";
import { writePlanToLinuxDisk } from "../../../packages/app/src/main/linux-disk-writer.ts";
import { readDiskseq } from "../../../packages/app/src/main/linux-disks.ts";
import { gptParts } from "../../../packages/app/src/main/linux-image-writer.ts";
import type { PlanWriteReport } from "../../../packages/app/src/main/plan-table.ts";
import { WriteCancelled } from "../../../packages/app/src/main/writer-monitor.ts";
import { fatPathProblem } from "../l1/fat.mts";
import { STICK_PAYLOADS } from "../l1/payloads.mts";
import { hashSectors, MiB, SECTOR, sparseFile, standInRecoveryImage } from "../stand-in.mts";

const FAT32_MAX_FILE = 2 ** 32 - 1;
const BASIC_DATA = "EBD0A0A2-B9E5-4433-87C0-68B6B72699C7";
const BLKID_TYPE: Record<MediaPlan["partition"]["filesystem"], string> = { fat32: "vfat", exfat: "exfat" };

function sh(cmd: string, args: string[], asRoot = false): string {
  const [c, a] = asRoot ? ["sudo", ["-n", cmd, ...args]] : [cmd, args];
  const r = spawnSync(c, a, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${[c, ...a].join(" ")}: ${r.stderr || r.error?.message}`);
  return r.stdout;
}

const partitionNode = (dev: string, index: number) => `${dev}p${index}`;

/** The parts the stand-in install image is split into, in MB: small, so there are several. */
const STAND_IN_SPLIT_MB = 8;
const DRIVER_QUERY = "MediaTek Wi-Fi 6E MT7922";
/** The ISO's own files. The boot image is larger than the 64 MB the writer copies at once. */
const ISO_FILES = ["setup.exe", "efi/boot/bootx64.efi", "sources/boot.wim"];
const tool = (app: string, name: string, file: string) => join(app, "resources", name, file);

/** A small Windows ISO's layout as a UDF image, with an install.wim of
 *  incompressible data that splits into several parts. */
function standInWindowsIso(work: string, wimlib: string): { iso: string; tree: string } {
  const tree = join(work, "iso-tree");
  mkdirSync(join(tree, "sources"), { recursive: true });
  mkdirSync(join(tree, "efi", "boot"), { recursive: true });
  writeFileSync(join(tree, "setup.exe"), "stand-in setup");
  writeFileSync(join(tree, "efi", "boot", "bootx64.efi"), "stand-in loader");
  writeFileSync(join(tree, "sources", "boot.wim"), randomBytes(150 * MiB + 12345));
  const content = join(work, "image-content");
  mkdirSync(join(content, "Windows"), { recursive: true });
  // Many files, as a real image has: wimlib (like DISM) never splits one file
  // across parts, so each must be smaller than a part.
  for (let i = 0; i < 12; i++) writeFileSync(join(content, "Windows", `data${i}.bin`), randomBytes(2 * MiB));
  sh(wimlib, ["capture", content, join(tree, "sources", "install.wim"), "Windows 11 Home"]);
  const iso = join(work, "windows image.iso");
  sh("genisoimage", ["-quiet", "-udf", "-iso-level", "3", "-V", "CCCOMA_X64FRE", "-o", iso, tree]);
  return { iso, tree };
}

/** Check Windows Setup's files on the mounted stick: the ISO's files, the image
 *  split into parts that verify as one image, and the driver. */
function checkWindowsMedia(
  plan: MediaPlan,
  at: string,
  from: { tree: string; wimlib: string; driver: boolean },
  check: (ok: boolean, message: string) => void,
): void {
  for (const f of ISO_FILES) {
    const p = join(at, f);
    check(existsSync(p) && readFileSync(p).equals(readFileSync(join(from.tree, f))), `not as it is in the ISO: ${f}`);
  }
  check(!existsSync(join(at, "sources", "install.wim")), "install.wim was copied whole instead of split");
  const parts = readdirSync(join(at, "sources")).filter((f) => /^install\d*\.swm$/.test(f));
  check(parts.length >= 2, `the image is in ${parts.length} part(s), expected several`);
  for (const part of parts) {
    const size = statSync(join(at, "sources", part)).size;
    check(size <= (STAND_IN_SPLIT_MB + 1) * MiB, `${part} is ${size} bytes, over the ${STAND_IN_SPLIT_MB} MB parts asked for`);
  }
  const verified = spawnSync(
    from.wimlib,
    ["verify", join(at, "sources", "install.swm"), `--ref=${join(at, "sources", "install*.swm")}`],
    { encoding: "utf8" },
  );
  check(verified.status === 0, `the split image does not verify: ${verified.stderr.trim()}`);
  if (plan.wifiDriver && from.driver) {
    const into = join(at, plan.wifiDriver.into);
    const inf = existsSync(into) && readdirSync(into, { recursive: true }).some((f) => /\.inf$/i.test(String(f)));
    check(inf, `the driver is not in ${plan.wifiDriver.into}`);
  }
}

/** Check the table and the BOOTIBLE partition's file system, label and files against the plan. */
function checkDisk(
  plan: MediaPlan,
  dev: string,
  image: string,
  report: PlanWriteReport,
  work: string,
  check: (ok: boolean, message: string) => void,
  windows?: { tree: string; wimlib: string; driver: boolean },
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
    if (windows) checkWindowsMedia(plan, at, windows, check);
  } finally {
    sh("umount", [at], true);
  }
}

/** The run's files, where the app puts them (elevated-writer.ts). */
function runFiles(): { progressFile: string; cancelFile: string; lockFile: string; goFile: string } {
  const base = join(tmpdir(), `bootible-run-${randomBytes(6).toString("hex")}`);
  return { progressFile: `${base}.ndjson`, cancelFile: `${base}.cancel`, lockFile: `${base}.lock`, goFile: `${base}.go` };
}

const DESKTOP = `
echo $$ > "$2/pid"
udevadm monitor --udev --subsystem-match=block --property | while IFS= read -r line; do
  case "$line" in
    UDEV*) dev=; fs=;;
    DEVNAME=*) dev=\${line#*=};;
    ID_FS_TYPE=*) fs=\${line#*=};;
    "") case "$dev" in "$1"p*) if [ -n "$fs" ]; then
          at="$2/\${dev##*/}"; mkdir -p "$at"; mountpoint -q "$at" || { mount "$dev" "$at" && echo "$dev" >> "$2/mounted"; }
        fi;; esac;;
  esac
done`;

/** A desktop that mounts whatever appears on \`dev\`. stop() ends it and unmounts
 *  everything; it returns what had been mounted. */
function startDesktop(dev: string, work: string): { stop(): string[] } {
  const at = mkdtempSync(join(work, "desktop-"));
  spawn("sudo", ["-n", "setsid", "bash", "-c", DESKTOP, "desktop", dev, at], { stdio: "ignore" });
  sh("bash", ["-c", 'for _ in $(seq 100); do [ -s "$1" ] && sleep 0.5 && exit; sleep 0.05; done; exit 1', "wait", join(at, "pid")]);
  return {
    stop() {
      spawnSync("sudo", ["-n", "kill", "--", `-${readFileSync(join(at, "pid"), "utf8").trim()}`]);
      for (const name of readdirSync(at)) {
        if (name !== "pid" && name !== "mounted") spawnSync("sudo", ["-n", "umount", join(at, name)]);
      }
      const log = join(at, "mounted");
      return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    },
  };
}

const ISO_DESKTOP = `
for _ in $(seq 600); do
  dev=$(losetup --noheadings --output NAME --associated "$1" | head -n1)
  if [ -n "$dev" ]; then sleep 1; udisksctl mount --block-device "$dev" > "$2" 2>&1; exit; fi
  sleep 0.1
done
echo "never attached" > "$2"`;

/** The desktop mounting the ISO by itself, a second after it is attached, as
 *  Cinnamon does. said() is what its own mount answered. */
function startIsoDesktop(iso: string, work: string): { said(): string; stop(): void } {
  const log = join(work, "iso-desktop.log");
  rmSync(log, { force: true });
  const watcher = spawn("bash", ["-c", ISO_DESKTOP, "desktop", iso, log], { stdio: "ignore" });
  return {
    said: () => (existsSync(log) ? readFileSync(log, "utf8").trim() : "nothing"),
    stop: () => void watcher.kill(),
  };
}

/** Ask to cancel once the progress file holds `text`. The write blocks this
 *  process, so a small shell loop watches. */
function cancelWhen(text: string, progressFile: string, cancelFile: string): () => void {
  const loop = 'while sleep 0.01; do grep -qs "$1" "$2" && { touch "$3"; exit; }; done';
  const watcher = spawn("bash", ["-c", loop, "watch", text, progressFile, cancelFile], { stdio: "ignore" });
  return () => void watcher.kill();
}

/** Cancel before the erase, then just after it begins. Both must stop the write,
 *  and each must know whether the stick was erased. */
function checkCancel(
  write: () => unknown,
  progressFile: string,
  cancelFile: string,
  check: (ok: boolean, message: string) => void,
): void {
  const stopped = (): unknown => {
    try {
      write();
      return undefined;
    } catch (error) {
      return error;
    } finally {
      rmSync(cancelFile, { force: true });
    }
  };
  writeFileSync(cancelFile, "");
  const before = stopped();
  check(before instanceof WriteCancelled && !before.erased, `a cancel before the erase gave: ${before}`);
  check(!readFileSync(progressFile, "utf8").includes("Erasing"), "a cancelled write erased the stick");

  const stopWatching = cancelWhen("Erasing", progressFile, cancelFile);
  const during = stopped();
  stopWatching();
  check(during instanceof WriteCancelled && during.erased, `a cancel after the erase began gave: ${during}`);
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
): { report: PlanWriteReport; windows?: { tree: string; wimlib: string; driver: boolean } } {
  const wimlib = tool(app, "wimlib", "wimlib-imagex");
  const media = plan.windowsInstaller ? standInWindowsIso(work, wimlib) : undefined;
  const job = {
    disk: dev,
    diskseq: readDiskseq(basename(dev)),
    elevate: "pkexec",
    plan,
    ...(baseImage ? { image: { path: baseImage } } : {}),
    ...(media
      ? {
          windows: {
            iso: { path: media.iso },
            driver: { query: DRIVER_QUERY },
            wimlib,
            cabextract: tool(app, "cabextract", "cabextract"),
          },
        }
      : {}),
    ownerUid: process.getuid?.() ?? 0,
    ownerGid: process.getgid?.() ?? 0,
    ...runFiles(),
    // Where the app starts erasing (usb.ts, deck-usb.ts): later for Windows, which has more to get ready.
    eraseFromPct: media ? 50 : 47,
  };
  writeFileSync(join(work, "job.json"), JSON.stringify(job), { mode: 0o600 });
  const runner = join(app, "resources/app.asar/out/main/linux-writer-runner.js");
  const runApp = () => {
    writeFileSync(job.progressFile, "");
    const stopContinue = cancelWhen('"status":"waiting"', job.progressFile, job.goFile);
    const isoDesktop = media && startIsoDesktop(media.iso, work);
    const ran = spawnSync(join(app, "bootible"), [runner, join(work, "job.json")], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      encoding: "utf8",
    });
    stopContinue();
    if (isoDesktop) {
      isoDesktop.stop();
      const said = isoDesktop.said();
      check(/^Mounted /.test(said), `the desktop's own mount of the ISO answered: ${said}`);
    }
    const lines = readFileSync(job.progressFile, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { pct: number; message: string; status: string });
    return { ran, lines, last: lines.at(-1) };
  };
  if (media) {
    const stopWatching = cancelWhen("Copying Windows media", job.progressFile, job.cancelFile);
    const { last } = runApp();
    stopWatching();
    rmSync(job.cancelFile, { force: true });
    check(
      last?.status === "cancelled" && last.message.includes("was erased and is not finished"),
      `a cancel during the copy gave: ${last?.status} ${last?.message}`,
    );
  }
  const { ran, lines, last } = runApp();
  check(!existsSync(job.lockFile), "the runner left its lock file behind");
  check(lines.some((l) => l.status === "waiting"), "the runner did not wait before asking for the password");
  check(
    lines.some((l) => /^(Writing SteamOS|Copying Windows media) .*: \d+\.\d of \d+\.\d GB$/.test(l.message)) ||
      !(media || baseImage),
    "the write did not say how many GB it had written",
  );
  check(last?.status === "done", `the runner did not finish: ${last?.message ?? `exit ${ran.status} ${ran.stderr}`}`);
  const pcts = lines.map((l) => l.pct);
  check(pcts.every((p, i) => i === 0 || p >= (pcts[i - 1] ?? 0)), `progress went backwards: ${pcts.join(", ")}`);
  if (media) {
    const loops = sh("losetup", ["--noheadings", "--output", "BACK-FILE"], true);
    check(!loops.includes(media.iso), "the runner left the Windows ISO attached");
  }
  const missed = lines.find((l) => l.message.startsWith("WiFi driver not fetched"))?.message;
  if (missed) {
    check(!missed.includes("cabextract"), missed);
    console.log(`  the driver was not checked: ${missed}`);
  }
  const bootible = gptParts(image).find((p) => p.name === plan.partition.label);
  if (!bootible) throw new Error(`no ${plan.partition.label} partition after the runner wrote the disk`);
  return {
    report: { partition: { index: bootible.index, firstLba: bootible.first, lastLba: bootible.last }, notWritten: [] },
    windows: media && { tree: media.tree, wimlib, driver: !missed },
  };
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
  let windows: ReturnType<typeof writeViaApp>["windows"];
  const desktop = startDesktop(dev, work);
  let desktopMounted: string[] | undefined;
  try {
    console.log(`${target}: writing ${plan.media} to ${dev}${app ? " through the packaged app" : ""}`);
    if (app) {
      ({ report, windows } = writeViaApp(app, plan, dev, image, work, recovery, check));
    } else {
      const { progressFile, cancelFile } = runFiles();
      const write = () => {
        writeFileSync(progressFile, "");
        return writePlanToLinuxDisk({
          plan,
          disk: dev,
          diskseq: readDiskseq(basename(dev)),
          baseImage: recovery,
          progressFile,
          cancelFile,
          eraseFromPct: 47,
          elevate: "sudo",
        });
      };
      checkCancel(write, progressFile, cancelFile, check);
      report = write();
      check(/"pct":95/.test(readFileSync(progressFile, "utf8")), "the script's progress did not reach the app");
    }
    // The desktop gets the finished stick: without this a broken stand-in would pass.
    sh("bash", ["-c", 'for _ in $(seq 100); do grep -qx "$1" "$2"/desktop-*/mounted 2>/dev/null && exit; sleep 0.1; done; true', "wait", partitionNode(dev, report.partition.index), work]);
    desktopMounted = desktop.stop();
    check(desktopMounted.includes(partitionNode(dev, report.partition.index)), "the desktop was not told about the finished stick");
    checkDisk(plan, dev, image, report, work, check, windows);
  } finally {
    if (!desktopMounted) desktop.stop();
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
if (readFileSync("/proc/sys/fs/protected_regular", "utf8").trim() === "0") {
  console.error("Run `sudo sysctl fs.protected_regular=2` first. Desktop systems have it on, and the writer has to work with it.");
  process.exit(2);
}
const targets = args.length > 0 ? args : Object.keys(STICK_PAYLOADS);
const summary = [app ? "### Linux writer on loop devices, through the packaged app" : "### Linux writer on loop devices", ""];
let failed = 0;
for (const target of targets) {
  const build = STICK_PAYLOADS[target];
  if (!build) {
    console.error(`no payload for "${target}". Known: ${Object.keys(STICK_PAYLOADS).join(", ")}`);
    process.exit(2);
  }
  const built = build();
  const plan = built.windowsInstaller ? { ...built, windowsInstaller: { splitMb: STAND_IN_SPLIT_MB } } : built;
  if (plan.windowsInstaller && !app) {
    console.log(`${target}: not run here, the packaged app brings the Windows files`);
    summary.push(`- ${target} (${plan.media}): not run here, checked through the packaged app`);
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
