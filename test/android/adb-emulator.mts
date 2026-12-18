// The PC app's Android setup (the android-host executor, over ADB) against a
// real Android emulator.
//   npx tsx test/android/adb-emulator.mts
// Needs a running emulator (ANDROID_SERIAL, or the only device adb lists) and the
// Android SDK (ANDROID_HOME) for its build tools.
//
//   npx tsx test/android/adb-emulator.mts --real
// The same setup against a real AYN Thor, plugged in with USB debugging allowed:
// no stand-in settings app, no model or screen size answered for it, and no apps
// unless one is named. It writes the controller settings and the child-process
// limit, checks them, and puts them back with Undo. It refuses an emulator, and
// more than one device unless ANDROID_SERIAL names one.
//
//   npx tsx test/android/adb-emulator.mts --real --app melonds
// Also installs that catalog app the way the PC app does: its real APK is found
// and downloaded from its source, then installed over the cable. The app is
// removed again at the end. It refuses an app the device already has.
//
// The emulator stands in for an AYN Thor. It gets a stand-in of AYN's settings
// app (com.odin.settings, how bootible tells an AYN device), and the read of its
// model and screen size is answered with the Thor's. Everything else is the
// emulator's own Android: identifying the device, installing apps, writing the
// AYN controller settings and the child-process limit, and putting them back.
// Apps are stand-in APKs built here with each catalog app's package name, so
// nothing is downloaded.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  type AndroidConfig,
  androidCatalog,
  type DeviceEntry,
  loadRegistry,
  normalizeAndroidConfig,
  type SetupStepEvent,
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
import { resolveApk } from "../../packages/app/src/main/apk-resolve.ts";
import { parseAdbDevices } from "../../packages/core/src/android-device.ts";
import { androidPackageFor } from "../../packages/core/src/catalog.ts";
import { adb as realAdb, run } from "./adb.mts";
import { chooseDevice } from "./thor-capture-lib.ts";

const repo = join(import.meta.dirname, "..", "..");
const { values: args } = parseArgs({
  options: { real: { type: "boolean", default: false }, app: { type: "string" } },
});
const real = args.real === true;
if (args.app && !real) {
  console.error("--app installs a real app, so it needs --real and a real device.");
  process.exit(2);
}
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? "";
if (!real && (!sdk || !existsSync(join(sdk, "build-tools")))) {
  console.error("No Android SDK was found. Set ANDROID_HOME to one with build-tools and a platform.");
  process.exit(2);
}
const work = mkdtempSync(join(tmpdir(), "bootible-adb-"));

function newest(dir: string, has: string): string {
  const found = readdirSync(dir)
    .filter((d) => existsSync(join(dir, d, has)))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const last = found.at(-1);
  if (!last) throw new Error(`No ${has} under ${dir}`);
  return join(dir, last);
}

/** The SDK tools and a throwaway signing key for stand-in APKs, made on first use. */
let tools: { buildTools: string; androidJar: string; keystore: string } | undefined;
function standInTools() {
  if (tools) return tools;
  const keystore = join(work, "stand-in.jks");
  run("keytool", [
    "-genkeypair", "-keystore", keystore, "-storepass", "stand-in", "-keypass", "stand-in",
    "-alias", "stand-in", "-keyalg", "RSA", "-keysize", "2048", "-validity", "1", "-dname", "CN=bootible stand-in",
  ]);
  tools = {
    buildTools: newest(join(sdk, "build-tools"), "aapt2"),
    androidJar: join(newest(join(sdk, "platforms"), "android.jar"), "android.jar"),
    keystore,
  };
  return tools;
}

/** A signed APK with no code that installs as `pkg`. */
function standInApk(pkg: string): string {
  const { buildTools, androidJar, keystore } = standInTools();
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

/** adb, with the model and screen size read as the Thor's. A real Thor answers for itself. */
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
const thorAdb = real ? realAdb : asThor;

function pickSerial(): string {
  const attached = parseAdbDevices(run("adb", ["devices", "-l"]));
  if (real) {
    const choice = chooseDevice(attached, process.env.ANDROID_SERIAL);
    if ("error" in choice) throw new Error(choice.error);
    return choice.serial;
  }
  const serial = process.env.ANDROID_SERIAL ?? attached.find((d) => d.state === "device")?.serial;
  if (!serial) throw new Error("No emulator is running.");
  return serial;
}
const serial = pickSerial();

const registry = loadRegistry(
  join(repo, "registry/devices"),
  JSON.parse(readFileSync(join(repo, "schemas/device.schema.json"), "utf8")),
) as DeviceEntry[];

const receipts = new Map<string, ReceiptEntry[]>();
const events: SetupStepEvent[] = [];
const apks = new Map<string, string>();
const deps = (adb: ExecutorDeps["adb"]): ExecutorDeps => ({
  adb,
  registry: () => registry,
  resolveApk: real ? resolveApk : async (pkg) => `stand-in://${pkg}`,
  stampFile: () => null,
  download: async (url, pkg) => {
    if (real) {
      const res = await fetch(url, { headers: { "User-Agent": "bootible" } });
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      const apk = join(work, `${pkg}.apk`);
      await writeFile(apk, Buffer.from(await res.arrayBuffer()));
      return apk;
    }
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

const facts = await probe(deps(realAdb), serial);
console.log(`${real ? "device" : "emulator"}: ${facts.model}, Android ${facts.androidVersion} (API ${facts.sdk}), ${facts.abis.join(" ")}`);
if (!real) {
  // 1. As itself, the emulator is a device bootible doesn't know, so nothing is changed.
  const unknown = await applyAndroid(deps(realAdb), {
    serial,
    config: normalizeAndroidConfig({ liftChildProcessLimit: true }),
    dryRun: false,
  });
  check(Boolean(unknown.blocked) && unknown.ok === 0, `an unknown device is refused (${unknown.blocked})`);

  // 2. Dressed as a Thor: AYN's settings app is there, and the model reads as the Thor's.
  run("adb", ["-s", serial, "install", "-r", standInApk("com.odin.settings")]);
}
const apps = real
  ? androidCatalog().filter((a) => a.android && a.id === args.app)
  : androidCatalog()
      .filter((a) => a.android && ["github", "fdroid"].includes(a.android.source.kind))
      .slice(0, 3);
if (args.app && apps.length === 0) {
  console.error(`The catalog has no Android app with the id ${args.app}.`);
  process.exit(2);
}
const wanted = apps.map((a) => androidPackageFor(a.android as NonNullable<typeof a.android>, facts.abis));
for (const pkg of wanted) {
  if (!real) apks.set(pkg, standInApk(pkg));
  else if (facts.packages.includes(pkg)) {
    console.error(`${pkg} is already on the device, so installing it would prove nothing.`);
    process.exit(2);
  }
}
// Whichever layout the device doesn't have, so the step has something to change.
const style = (await setting("system/temp_abxy_layout_mode")) === "1" ? "xbox" : "nintendo";
const layout = style === "xbox" ? { abxy: "0", flip: "1" } : { abxy: "1", flip: "0" };
const config: AndroidConfig = normalizeAndroidConfig({
  apps: apps.map((a) => a.id),
  liftChildProcessLimit: true,
  ayn: { performance: "high", fan: "sports", controllerStyle: style },
});
const before = Object.fromEntries(
  await Promise.all(
    [
      "global/settings_enable_monitor_phantom_procs",
      "system/temp_abxy_layout_mode",
      "system/flip_button_layout",
      "system/no_create_gamepad_button_layout",
      "system/performance_mode",
      "system/fan_mode",
    ].map(async (k) => [k, await setting(k)] as const),
  ),
);

const plan = await planFor(deps(thorAdb), serial, config);
check(plan.device?.id === "ayn-thor", `it is recognised as the AYN Thor (${plan.device?.id ?? "not recognised"})`);
check(plan.facts?.vendor === "ayn", `AYN's settings app is found (${plan.facts?.vendor ?? "none"})`);

const applied = await applyAndroid(deps(thorAdb), { serial, config, dryRun: false });
for (const e of events.filter((e) => e.status !== "running")) console.log(`  ${e.status}: ${e.label}${e.detail ? ` (${e.detail})` : ""}`);
check(!applied.blocked && applied.failed === 0, `the setup applies with no failed steps (${applied.ok} ok, ${applied.skipped} skipped, ${applied.failed} failed)`);
const packages = (await realAdb(["-s", serial, "shell", "pm", "list", "packages"])).stdout;
for (const pkg of wanted) check(packages.includes(`package:${pkg}\n`) || packages.includes(`package:${pkg}\r`), `${pkg} is installed`);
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
check((await setting("system/temp_abxy_layout_mode")) === layout.abxy, `the ${style} button layout is set`);
check((await setting("system/flip_button_layout")) === layout.flip, `the button flip is set for ${style}`);
check((await setting("system/performance_mode")) === "2", "the performance mode is High Performance");
check((await setting("system/fan_mode")) === "5", "the fan mode is Sport, after the firmware's own reset");

// 3. Again: nothing fails and every change keeps its first undo.
events.length = 0;
const again = await applyAndroid(deps(thorAdb), { serial, config, dryRun: false });
check(again.failed === 0, `applying again fails nothing (${again.ok} ok, ${again.skipped} skipped)`);
const receipt = receipts.get(plan.facts?.deviceId ?? "") ?? [];
check(new Set(receipt.map((r) => r.id)).size === receipt.length, "each change is in the undo list once");

// 4. Undo puts every setting back as it was.
const undone = await undoAndroid(deps(thorAdb), serial);
check(undone.failed === 0, `Undo puts everything back (${undone.ok} ok, ${undone.failed} failed)`);
for (const [key, was] of Object.entries(before)) {
  // A performance mode that was never set goes back to Standard, which is what it ran in.
  const expected = key === "system/performance_mode" && was === "null" ? "0" : was;
  check((await setting(key)) === expected, `${key} is back to ${expected}`);
}

// Apps are not part of Undo, so the ones this run installed are removed here.
for (const pkg of real ? wanted : [...wanted, "com.odin.settings"]) {
  const removed = await realAdb(["-s", serial, "uninstall", pkg]);
  if (real) check(removed.code === 0, `${pkg} is removed again`);
}

const summary = [
  real ? "### PC app's Android setup on a real AYN Thor" : "### PC app's Android setup on an emulator dressed as the AYN Thor",
  "",
  `Android ${facts.androidVersion} (API ${facts.sdk}), ${facts.abis.join(" ")}. Apps: ${wanted.join(", ") || "none"}.`,
  "",
  failures.length === 0 ? "All checks passed." : failures.map((f) => `- FAIL: ${f}`).join("\n"),
];
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
process.exit(failures.length > 0 ? 1 : 0);
