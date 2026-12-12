// The PC app's Android setup (the android-host executor, over ADB) against a
// real Android emulator.
//   npx tsx test/android/adb-emulator.mts
// Needs a running emulator (ANDROID_SERIAL, or the only device adb lists) and the
// Android SDK (ANDROID_HOME) for its build tools.
//
// The emulator stands in for an AYN Thor. It gets a stand-in of AYN's settings
// app (com.odin.settings, how bootible tells an AYN device), and the read of its
// model and screen size is answered with the Thor's. Everything else is the
// emulator's own Android: identifying the device, installing apps, writing the
// AYN controller settings and the child-process limit, and putting them back.
// Apps are stand-in APKs built here with each catalog app's package name, so
// nothing is downloaded.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AndroidConfig,
  type AndroidStepEvent,
  androidCatalog,
  type DeviceEntry,
  loadRegistry,
  normalizeAndroidConfig,
} from "@bootible/core";
import {
  type AdbResult,
  applyAndroid,
  type ExecutorDeps,
  planFor,
  probe,
  type ReceiptEntry,
  undoAndroid,
} from "../../packages/app/src/main/android-executor.ts";
import { androidPackageFor } from "../../packages/core/src/catalog.ts";

const repo = join(import.meta.dirname, "..", "..");
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? "";
if (!sdk || !existsSync(join(sdk, "build-tools"))) {
  console.error("No Android SDK was found. Set ANDROID_HOME to one with build-tools and a platform.");
  process.exit(2);
}
const work = mkdtempSync(join(tmpdir(), "bootible-adb-"));

function run(cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.stdout || r.error?.message}`);
  return r.stdout;
}

function newest(dir: string, has: string): string {
  const found = readdirSync(dir)
    .filter((d) => existsSync(join(dir, d, has)))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const last = found.at(-1);
  if (!last) throw new Error(`No ${has} under ${dir}`);
  return join(dir, last);
}

const buildTools = newest(join(sdk, "build-tools"), "aapt2");
const androidJar = join(newest(join(sdk, "platforms"), "android.jar"), "android.jar");
const keystore = join(work, "stand-in.jks");
run("keytool", [
  "-genkeypair", "-keystore", keystore, "-storepass", "stand-in", "-keypass", "stand-in",
  "-alias", "stand-in", "-keyalg", "RSA", "-keysize", "2048", "-validity", "1", "-dname", "CN=bootible stand-in",
]);

/** A signed APK with no code that installs as `pkg`. */
function standInApk(pkg: string): string {
  const dir = join(work, pkg);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "AndroidManifest.xml"),
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${pkg}" android:versionCode="1" android:versionName="stand-in"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="33"/><application android:hasCode="false" android:label="${pkg}"/></manifest>`,
  );
  run(join(buildTools, "aapt2"), ["link", "-o", join(dir, "unsigned.apk"), "-I", androidJar, "--manifest", join(dir, "AndroidManifest.xml")]);
  run(join(buildTools, "zipalign"), ["-f", "4", join(dir, "unsigned.apk"), join(dir, "aligned.apk")]);
  const apk = join(dir, `${pkg}.apk`);
  run(join(buildTools, "apksigner"), ["sign", "--ks", keystore, "--ks-pass", "pass:stand-in", "--out", apk, join(dir, "aligned.apk")]);
  return apk;
}

const realAdb = (args: string[]): Promise<AdbResult> => {
  const r = spawnSync("adb", args, { encoding: "utf8", timeout: 120_000 });
  return Promise.resolve({ code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? r.error?.message ?? "" });
};

/** adb, with the model and screen size read as the Thor's. */
const asThor = async (args: string[]): Promise<AdbResult> => {
  const r = await realAdb(args);
  const cmd = args.slice(args.indexOf("shell") + 1).join(" ");
  if (args.includes("shell") && cmd === "getprop") {
    return {
      ...r,
      stdout: r.stdout
        .replace(/^\[ro\.product\.model\]: \[.*\]$/m, "[ro.product.model]: [AYN Thor]")
        .replace(/^\[ro\.product\.manufacturer\]: \[.*\]$/m, "[ro.product.manufacturer]: [AYN]"),
    };
  }
  if (args.includes("shell") && cmd === "wm size") return { ...r, stdout: "Physical size: 1920x1080\n" };
  return r;
};

const serial =
  process.env.ANDROID_SERIAL ??
  run("adb", ["devices"])
    .split("\n")
    .map((l) => l.split("\t"))
    .find((p) => p[1]?.trim() === "device")?.[0];
if (!serial) throw new Error("No emulator is running.");

const registry = loadRegistry(
  join(repo, "registry/devices"),
  JSON.parse(readFileSync(join(repo, "schemas/device.schema.json"), "utf8")),
) as DeviceEntry[];

const receipts = new Map<string, ReceiptEntry[]>();
const events: AndroidStepEvent[] = [];
const apks = new Map<string, string>();
const deps = (adb: ExecutorDeps["adb"]): ExecutorDeps => ({
  adb,
  registry: () => registry,
  resolveApk: async (pkg) => `stand-in://${pkg}`,
  download: async (_url, pkg) => {
    const apk = apks.get(pkg);
    if (!apk) throw new Error(`No stand-in APK for ${pkg}`);
    return apk;
  },
  readReceipt: (id) => [...(receipts.get(id) ?? [])],
  writeReceipt: (id, entries) => receipts.set(id, entries),
  emit: (e) => events.push(e),
});

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};
const setting = async (key: string) =>
  (await realAdb(["-s", serial, "shell", "settings", "get", ...key.split("/")])).stdout.trim();

// 1. As itself, the emulator is a device bootible doesn't know, so nothing is changed.
const facts = await probe(deps(realAdb), serial);
console.log(`emulator: ${facts.model}, Android ${facts.androidVersion} (API ${facts.sdk}), ${facts.abis.join(" ")}`);
const unknown = await applyAndroid(deps(realAdb), {
  serial,
  config: normalizeAndroidConfig({ liftChildProcessLimit: true }),
  dryRun: false,
});
check(Boolean(unknown.blocked) && unknown.ok === 0, `an unknown device is refused (${unknown.blocked})`);

// 2. Dressed as a Thor: AYN's settings app is there, and the model reads as the Thor's.
run("adb", ["-s", serial, "install", "-r", standInApk("com.odin.settings")]);
const apps = androidCatalog()
  .filter((a) => a.android && ["github", "fdroid"].includes(a.android.source.kind))
  .slice(0, 3);
for (const a of apps) {
  const pkg = androidPackageFor(a.android as NonNullable<typeof a.android>, facts.abis);
  apks.set(pkg, standInApk(pkg));
}
const config: AndroidConfig = normalizeAndroidConfig({
  apps: apps.map((a) => a.id),
  liftChildProcessLimit: true,
  ayn: { performance: "high", fan: "unchanged", controllerStyle: "nintendo" },
});
const before = Object.fromEntries(
  await Promise.all(
    [
      "global/settings_enable_monitor_phantom_procs",
      "system/temp_abxy_layout_mode",
      "system/flip_button_layout",
      "system/no_create_gamepad_button_layout",
    ].map(async (k) => [k, await setting(k)] as const),
  ),
);

const plan = await planFor(deps(asThor), serial, config);
check(plan.device?.id === "ayn-thor", `it is recognised as the AYN Thor (${plan.device?.id ?? "not recognised"})`);
check(plan.facts?.vendor === "ayn", `AYN's settings app is found (${plan.facts?.vendor ?? "none"})`);

const applied = await applyAndroid(deps(asThor), { serial, config, dryRun: false });
for (const e of events.filter((e) => e.status !== "running")) console.log(`  ${e.status}: ${e.label}${e.detail ? ` (${e.detail})` : ""}`);
check(!applied.blocked && applied.failed === 0, `the setup applies with no failed steps (${applied.ok} ok, ${applied.skipped} skipped, ${applied.failed} failed)`);
const packages = (await realAdb(["-s", serial, "shell", "pm", "list", "packages"])).stdout;
for (const pkg of apks.keys()) check(packages.includes(`package:${pkg}\n`) || packages.includes(`package:${pkg}\r`), `${pkg} is installed`);
// Android 12 (API 31) added the child-process limit; before it the step is skipped.
const sdkLevel = Number((await realAdb(["-s", serial, "shell", "getprop", "ro.build.version.sdk"])).stdout.trim());
if (sdkLevel >= 31) {
  check((await setting("global/settings_enable_monitor_phantom_procs")) === "false", "the child-process limit is off");
} else {
  check(
    events.some((e) => e.id === "child-process-limit" && e.status === "skipped"),
    `the child-process limit is skipped on API ${sdkLevel}, which has none`,
  );
}
check((await setting("system/temp_abxy_layout_mode")) === "1", "the Nintendo button layout is set");
check((await setting("system/flip_button_layout")) === "0", "the button flip is set for Nintendo");
check(
  events.some((e) => e.id === "performance-mode" && e.status === "skipped"),
  "the performance mode is skipped with its reason, not written",
);

// 3. Again: nothing fails and every change keeps its first undo.
events.length = 0;
const again = await applyAndroid(deps(asThor), { serial, config, dryRun: false });
check(again.failed === 0, `applying again fails nothing (${again.ok} ok, ${again.skipped} skipped)`);
const receipt = receipts.get(plan.facts?.deviceId ?? "") ?? [];
check(new Set(receipt.map((r) => r.id)).size === receipt.length, "each change is in the undo list once");

// 4. Undo puts every setting back as it was.
const undone = await undoAndroid(deps(asThor), serial);
check(undone.failed === 0, `Undo puts everything back (${undone.ok} ok, ${undone.failed} failed)`);
for (const [key, was] of Object.entries(before)) {
  check((await setting(key)) === was, `${key} is back to ${was}`);
}

for (const pkg of [...apks.keys(), "com.odin.settings"]) await realAdb(["-s", serial, "uninstall", pkg]);

const summary = [
  "### PC app's Android setup on an emulator dressed as the AYN Thor",
  "",
  `Android ${facts.androidVersion} (API ${facts.sdk}), ${facts.abis.join(" ")}. Apps: ${[...apks.keys()].join(", ")}.`,
  "",
  failures.length === 0 ? "All checks passed." : failures.map((f) => `- FAIL: ${f}`).join("\n"),
];
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
process.exit(failures.length > 0 ? 1 : 0);
