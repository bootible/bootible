/**
 * ADB on this PC: finding (or fetching) adb, and the real dependencies for the
 * android-host executor (android-executor.ts): running adb, resolving and
 * downloading APKs, and the per-device receipt of settings to put back.
 */
import { execFile } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import {
  type AdbDevice,
  type AdbStatus,
  type AndroidApplyRequest,
  type AndroidApplyResult,
  type AndroidConfig,
  type AndroidPlanResult,
  CHANNELS,
  parseAdbDevices,
} from "@bootible/core";
import { app, type WebContents } from "electron";
import {
  type AdbResult,
  applyAndroid,
  type ExecutorDeps,
  planFor,
  type ReceiptEntry,
  undoAndroid,
} from "./android-executor";
import { resolveApk } from "./apk-resolve";
import { loadRegistryEntries } from "./registry";

/** Google's own platform-tools download (the SDK Platform Tools release page
 *  links this exact URL). */
const PLATFORM_TOOLS_URL =
  "https://dl.google.com/android/repository/platform-tools-latest-windows.zip";

const userDir = (...p: string[]) => join(app.getPath("userData"), ...p);

/** Where adb can be: bootible's own copy, an Android SDK, then PATH. */
function adbCandidates(): { path: string; origin: AdbStatus["origin"] }[] {
  const list: { path: string; origin: AdbStatus["origin"] }[] = [
    { path: userDir("platform-tools", "adb.exe"), origin: "bootible" },
  ];
  for (const sdk of [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Android", "Sdk"),
  ]) {
    if (sdk) list.push({ path: join(sdk, "platform-tools", "adb.exe"), origin: "sdk" });
  }
  return list;
}

function run(file: string, args: string[], timeoutMs = 60_000): Promise<AdbResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
        resolve({
          code,
          stdout: String(stdout),
          stderr: String(stderr || (err && !stdout ? err.message : "")),
        });
      },
    );
  });
}

let adbPath: string | null = null;

/** Find a working adb, remembering it. */
export async function adbStatus(): Promise<AdbStatus> {
  const tries = [
    ...adbCandidates().filter((c) => existsSync(c.path)),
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
 *  platform-tools/ folder; Windows' own tar.exe unpacks zips. */
export async function installAdb(): Promise<AdbStatus> {
  mkdirSync(userDir(), { recursive: true });
  const zip = userDir("platform-tools.zip");
  await downloadTo(PLATFORM_TOOLS_URL, zip);
  const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const r = await run(tar, ["-xf", zip, "-C", userDir()], 120_000);
  if (r.code !== 0) throw new Error(`Couldn't unpack platform-tools: ${r.stderr || r.stdout}`);
  return adbStatus();
}

async function adb(args: string[]): Promise<AdbResult> {
  if (!adbPath && !(await adbStatus()).found) {
    return { code: 127, stdout: "", stderr: "ADB isn't installed on this PC" };
  }
  // Installs can take minutes for a large APK; everything else is quick.
  return run(adbPath as string, args, args.includes("install") ? 600_000 : 60_000);
}

export async function listAndroidDevices(): Promise<AdbDevice[]> {
  const r = await adb(["devices", "-l"]);
  return r.code === 0 ? parseAdbDevices(r.stdout) : [];
}

async function downloadTo(url: string, file: string): Promise<void> {
  const res = await fetch(url, { headers: { "User-Agent": "bootible" } });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
  await pipeline(Readable.fromWeb(res.body as WebReadableStream), createWriteStream(file));
}

async function download(url: string, pkg: string): Promise<string> {
  const dir = userDir("android-apks");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${pkg}.apk`);
  await downloadTo(url, file);
  return file;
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

function deps(sender?: WebContents): ExecutorDeps {
  return {
    adb,
    registry: loadRegistryEntries,
    resolveApk,
    download,
    readReceipt,
    writeReceipt,
    emit: (event) => {
      if (sender && !sender.isDestroyed()) sender.send(CHANNELS.androidStep, event);
    },
  };
}

export function androidPlan(
  serial: string | null,
  config: Partial<AndroidConfig>,
): Promise<AndroidPlanResult> {
  return planFor(deps(), serial, config);
}

export async function androidApply(
  sender: WebContents,
  req: AndroidApplyRequest,
): Promise<AndroidApplyResult> {
  const result = await applyAndroid(deps(sender), req);
  if (!sender.isDestroyed()) sender.send(CHANNELS.androidDone, result);
  return result;
}

export async function androidUndo(
  sender: WebContents,
  serial: string,
): Promise<AndroidApplyResult> {
  const result = await undoAndroid(deps(sender), serial);
  if (!sender.isDestroyed()) sender.send(CHANNELS.androidDone, result);
  return result;
}
