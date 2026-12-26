/**
 * ADB on this computer: finding (or fetching) adb, and the real dependencies for the
 * android-host executor (android-executor.ts): running adb, resolving and
 * downloading APKs, and the per-device receipt of settings to put back.
 */
import { type ChildProcess, execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import {
  type AdbDeviceScan,
  type AdbStatus,
  type AndroidApplyRequest,
  type AndroidApplyResult,
  type AndroidConfig,
  type AndroidPlanResult,
  androidCatalog,
  androidPackages,
  CHANNELS,
  lookUpStoreApp,
  type OpResult,
  parseAdbDevices,
  type StoreCheckResult,
  type StoreLookup,
} from "@bootible/core";
import { app, type WebContents } from "electron";
import { adbFiles, platformToolsUrl, unzipCommands } from "./adb-tools";
import {
  type AdbResult,
  applyAndroid,
  type ExecutorDeps,
  openGoogleSignIn,
  openStorePage,
  planFor,
  type ReceiptEntry,
  storeAppsInstalled,
  typeOnDevice,
  undoAndroid,
} from "./android-executor";
import { resultLine, stepLine } from "./android-run-log";
import { resolveApk } from "./apk-resolve";
import { accountApks, accountPictures } from "./cloud";
import { explain, hostOs, thisComputer } from "./errors";
import { jobs } from "./jobs";
import { loadRegistryEntries } from "./registry";

const userDir = (...p: string[]) => join(app.getPath("userData"), ...p);

// The adb (and unpacking) processes running right now, so a cancel can stop them.
const running = new Set<ChildProcess>();

function run(file: string, args: string[], timeoutMs = 60_000): Promise<AdbResult> {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        running.delete(child);
        const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
        resolve({
          code,
          stdout: String(stdout),
          stderr: String(stderr || (err && !stdout ? err.message : "")),
        });
      },
    );
    running.add(child);
  });
}

let adbPath: string | null = null;

/** Find a working adb, remembering it. */
export async function adbStatus(): Promise<AdbStatus> {
  const tries = [
    ...adbFiles({
      os: hostOs(),
      env: process.env,
      home: homedir(),
      userData: userDir(),
    }).filter((c) => existsSync(c.path)),
    { path: "adb", origin: "path" as const },
  ];
  for (const c of tries) {
    const r = await run(c.path, ["version"], 10_000);
    if (r.code === 0) {
      adbPath = c.path;
      const version = r.stdout.match(/^Version (\S+)/m)?.[1];
      return { found: true, origin: c.origin, ...(version ? { version } : {}) };
    }
  }
  adbPath = null;
  return { found: false };
}

/** Download Google's platform-tools into bootible's own folder. The zip holds a
 *  platform-tools/ folder. A failure comes back as `{ found: false, error }` with
 *  copy for the user, never as a raw thrown error. */
export async function installAdb(): Promise<AdbStatus> {
  const os = hostOs();
  const url = platformToolsUrl(os, process.arch);
  if (!url) {
    return {
      found: false,
      error: {
        message:
          "Google doesn't make ADB for this computer's processor. Install your system's own adb package, then press Refresh.",
      },
    };
  }
  try {
    mkdirSync(userDir(), { recursive: true });
    const zip = userDir("platform-tools.zip");
    await downloadTo(url, zip);
    let unpacked: AdbResult | undefined;
    for (const c of unzipCommands(os, zip, userDir(), process.env)) {
      unpacked = await run(c.file, c.args, 120_000);
      if (unpacked.code === 0) break;
    }
    if (unpacked?.code !== 0) {
      return {
        found: false,
        error: {
          message: `ADB downloaded but couldn't be unpacked. Check there is free space on ${thisComputer(os)}, then try again.`,
          detail: unpacked?.stderr || unpacked?.stdout,
        },
      };
    }
    // Python's unzip leaves the file without permission to run.
    if (os !== "windows") chmodSync(userDir("platform-tools", "adb"), 0o755);
  } catch (error) {
    return { found: false, error: explain("adb-install", error) };
  }
  return adbStatus();
}

async function adb(args: string[]): Promise<AdbResult> {
  if (!adbPath && !(await adbStatus()).found) {
    return { code: 127, stdout: "", stderr: "ADB isn't installed" };
  }
  // Installs can take minutes for a large APK; everything else is quick.
  return run(adbPath as string, args, args.includes("install") ? 600_000 : 60_000);
}

/** The connected devices, or WHY they couldn't be listed. "ADB isn't here" and
 *  "ADB failed" are their own states so neither reads as "no device found". A
 *  device that is connected but unusable (unauthorized, offline, no permissions)
 *  is in `devices` with that `state`. */
export async function listAndroidDevices(): Promise<AdbDeviceScan> {
  const r = await adb(["devices", "-l"]);
  if (r.code === 127) {
    return {
      state: "no-adb",
      devices: [],
      error: {
        message: `ADB isn't set up on ${thisComputer(hostOs())} yet. Install it, then check again.`,
      },
    };
  }
  if (r.code !== 0) {
    return { state: "failed", devices: [], error: explain("adb", r.stderr || r.stdout) };
  }
  return { state: "ok", devices: parseAdbDevices(r.stdout) };
}

async function downloadTo(url: string, file: string): Promise<void> {
  const res = await fetch(url, { headers: { "User-Agent": "bootible" } });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
  await pipeline(Readable.fromWeb(res.body as WebReadableStream), createWriteStream(file));
}

/** Fetch an APK. A failure is thrown as copy for the user (it becomes the step's
 *  detail on screen), not as "fetch failed" or a URL. */
async function download(url: string, pkg: string): Promise<string> {
  const dir = userDir("android-apks");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${pkg}.apk`);
  try {
    await downloadTo(url, file);
  } catch (error) {
    throw new Error(explain("download", error).message);
  }
  return file;
}

/** A short hash of a file's contents, or null when it can't be read here. */
function stampFile(path: string): string | null {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 12);
  } catch {
    return null;
  }
}

const receiptFile = (deviceId: string) =>
  userDir("android-receipts", `${deviceId.replace(/[^\w.-]/g, "_")}.json`);

function readReceipt(deviceId: string): ReceiptEntry[] {
  try {
    return JSON.parse(readFileSync(receiptFile(deviceId), "utf8")) as ReceiptEntry[];
  } catch {
    return [];
  }
}

function writeReceipt(deviceId: string, entries: ReceiptEntry[]): void {
  mkdirSync(userDir("android-receipts"), { recursive: true });
  writeFileSync(receiptFile(deviceId), JSON.stringify(entries, null, 2));
}

// Set by androidCancel; cleared when a run starts.
let stopRequested = false;

/** Stop the running Android setup: skip the steps not yet started and stop the
 *  adb command in flight. What already changed on the device stays, with its
 *  undo recorded. */
export function androidCancel(): OpResult {
  if (!jobs.active().some((j) => j.kind === "android-apply")) {
    return { ok: false, error: { message: "Nothing is being set up." } };
  }
  stopRequested = true;
  for (const child of running) child.kill();
  return { ok: true };
}

/** Run a device-changing operation as a job, so closing the window asks first. */
async function asJob(
  label: string,
  work: () => Promise<AndroidApplyResult>,
): Promise<AndroidApplyResult> {
  const begun = jobs.begin({
    kind: "android-apply",
    label,
    cancel: () => {
      androidCancel();
    },
    quitNote:
      "Quitting stops it after the current step. Apps already installed stay, and changed settings can be put back next time.",
    notify: true,
  });
  // Only disk jobs are ever refused, so this always holds a job.
  const job = begun.ok ? begun.job : undefined;
  stopRequested = false;
  try {
    const result = await work();
    job?.end(result.cancelled ? "cancelled" : result.failed || result.blocked ? "failed" : "done");
    return result;
  } catch (error) {
    job?.end("failed");
    throw error;
  }
}

/** Run work that can change a device with its steps written to a kept file,
 *  and name that file in the result. A log that can't be written never stops
 *  the run. */
async function logged(
  kind: "setup" | "undo",
  serial: string,
  work: (log: (line: string) => void) => Promise<AndroidApplyResult>,
): Promise<AndroidApplyResult> {
  const started = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
  const path = join(app.getPath("logs"), `android-${kind}-${started}.log`);
  let kept = true;
  const log = (line: string): void => {
    if (!kept) return;
    try {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `${new Date().toISOString()} ${line}\n`);
    } catch {
      kept = false;
    }
  };
  log(`bootible ${app.getVersion()}: ${kind} on ${serial}`);
  try {
    const result = await work(log);
    log(resultLine(result));
    return kept ? { ...result, logPath: path } : result;
  } catch (error) {
    log(`Stopped by an error: ${(error as Error).message}`);
    throw error;
  }
}

function deps(sender?: WebContents, log?: (line: string) => void): ExecutorDeps {
  return {
    cancelled: () => stopRequested,
    adb,
    registry: loadRegistryEntries,
    resolveApk,
    stampFile,
    download,
    readReceipt,
    writeReceipt,
    emit: (event) => {
      log?.(stepLine(event));
      if (sender && !sender.isDestroyed()) sender.send(CHANNELS.androidStep, event);
    },
  };
}

export function androidPlan(
  serial: string | null,
  config: Partial<AndroidConfig>,
): Promise<AndroidPlanResult> {
  // An APK kept in the account counts as chosen; it is fetched when the setup runs.
  // A picture kept there is fetched now: the plan reads it, and it is small.
  return accountApks
    .resolve(config, false)
    .then((known) => accountPictures.resolve(known))
    .then((known) => planFor(deps(), serial, known));
}

export async function androidApply(
  sender: WebContents,
  req: AndroidApplyRequest,
): Promise<AndroidApplyResult> {
  stopRequested = false; // a cancel belongs to the run it was asked during
  // A dry run only reads the device, so it doesn't need a close guard, or the files.
  if (req.dryRun) {
    return applyAndroid(deps(sender), {
      ...req,
      config: await accountPictures.resolve(await accountApks.resolve(req.config, false)),
    });
  }
  return asJob("Setting up your Android device", () =>
    logged("setup", req.serial, async (log) =>
      applyAndroid(deps(sender, log), {
        ...req,
        config: await accountPictures.resolve(await accountApks.resolve(req.config, true)),
      }),
    ),
  );
}

/** Open the Google sign-in screen on the device, when the person asks. */
export function androidAccountOpen(serial: string): Promise<OpResult> {
  return openGoogleSignIn({ adb }, serial);
}

/** Open one app's Play Store page on the device, when the person asks. */
export function androidStoreOpen(serial: string, appId: string): Promise<OpResult> {
  return openStorePage({ adb }, serial, appId);
}

/** Type text into the box open on the device, when the person asks. It is a
 *  token, so it goes straight to adb: no step, and nothing in a log. */
export function androidType(serial: string, text: string): Promise<OpResult> {
  return typeOnDevice({ adb }, String(serial), String(text));
}

/** Which of the Play Store apps are on the device now. */
export function androidStoreCheck(serial: string, own: unknown): Promise<StoreCheckResult> {
  const packages = Array.isArray(own) ? own.filter((pkg) => typeof pkg === "string") : [];
  return storeAppsInstalled({ adb }, serial, packages);
}

/** The longest line worth sending the Play Store: a link or an app's name. */
const STORE_LINE_LIMIT = 300;

/** Find the Play Store app a typed line names (a link, a package or a name), on
 *  the Play Store's public pages. Nothing but the line is sent. */
export function androidStoreLookup(line: string): Promise<StoreLookup> {
  const catalog = androidCatalog();
  return lookUpStoreApp(
    String(line).slice(0, STORE_LINE_LIMIT),
    async (url) => {
      const res = await fetch(url, { headers: { "User-Agent": "bootible" } });
      return { status: res.status, text: await res.text() };
    },
    (pkg) => catalog.find((app) => androidPackages([app]).has(pkg))?.id,
  );
}

export async function androidUndo(
  sender: WebContents,
  serial: string,
): Promise<AndroidApplyResult> {
  return asJob("Putting your Android device's settings back", () =>
    logged("undo", serial, (log) => undoAndroid(deps(sender, log), serial)),
  );
}
