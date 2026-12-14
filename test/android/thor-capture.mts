// Reads everything bootible needs to know about an AYN Thor over ADB, in one go.
//   npx tsx test/android/thor-capture.mts [--serial <serial>]
// Needs adb on PATH and one Thor plugged in with USB debugging allowed.
//
// Read-only: getprop, wm, dumpsys, settings get/list, service list, pm list, a find
// for emulator settings files and adb pull of each. Nothing is written to the device.
// It refuses to run when more than one device, or only an emulator, is attached,
// unless --serial names the one to read.
//
// Writes capture.json, each command's output and the pulled settings files to a new
// folder in the temp directory (printed at the end), with serial numbers, MAC
// addresses, account and device names removed. Then prints what differs from
// bootible's claims about the Thor (registry/devices/ayn-thor.yml and the
// button-layout keys the PC app writes).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { androidCatalog, type DeviceEntry, loadRegistry } from "@bootible/core";
import { parseAdbDevices, parsePackages } from "../../packages/core/src/android-device.ts";
import { adb } from "./adb.mts";
import {
  CAPTURE_COMMANDS,
  type CaptureKey,
  type CaptureOutputs,
  chooseDevice,
  compareWithRegistry,
  emulatorPackages,
  factsFrom,
  formatComparison,
  isEmulator,
  isReadOnly,
  localPathFor,
  ownerOf,
  parseDensity,
  parseFoundFiles,
  parseInputDevices,
  parseScreens,
  parseServices,
  redactCapture,
  settingsFindCommand,
  settingValue,
} from "./thor-capture-lib.ts";

const repo = join(import.meta.dirname, "..", "..");
const { values: args } = parseArgs({ options: { serial: { type: "string" } } });

const devices = await adb(["devices", "-l"]);
if (devices.code !== 0) {
  console.error(`adb did not run: ${devices.stderr.trim()}. Install the Android platform tools and put adb on PATH.`);
  process.exit(2);
}
const choice = chooseDevice(parseAdbDevices(devices.stdout), args.serial);
if ("error" in choice) {
  console.error(choice.error);
  process.exit(2);
}
const { serial } = choice;

const shell = async (command: string) => {
  const r = await adb(["-s", serial, "shell", command]);
  return r.code === 0 ? r.stdout : `${r.stdout}${r.stdout && !r.stdout.endsWith("\n") ? "\n" : ""}(exit ${r.code}) ${r.stderr.trim()}\n`;
};

const outputs: CaptureOutputs = {};
for (const [key, command] of Object.entries(CAPTURE_COMMANDS) as [CaptureKey, string][]) {
  if (!isReadOnly(command)) throw new Error(`Not a read-only command: ${command}`);
  outputs[key] = await shell(command);
  if (key === "getprop" && !args.serial && isEmulator(outputs.getprop ?? "")) {
    console.error(`${serial} is an emulator, not a Thor. Pass --serial ${serial} to capture it anyway.`);
    process.exit(2);
  }
}
console.log(`Read ${Object.keys(outputs).length} commands from the device.`);

// Emulators and frontends: bootible's catalog by package name, and the usual names.
const catalogPackages = androidCatalog().flatMap((a) =>
  a.android ? [a.android.package, ...Object.values(a.android.abiPackages ?? {})] : [],
);
const emulators = emulatorPackages(parsePackages(outputs.packages ?? ""), catalogPackages);
const find = settingsFindCommand(emulators);
const found = parseFoundFiles((await adb(["-s", serial, "shell", find])).stdout);
console.log(`${emulators.length} emulators and frontends installed; ${found.length} settings files found.`);

const pulled = mkdtempSync(join(tmpdir(), "bootible-thor-pull-"));
const files: Record<string, string> = {};
const notPulled: string[] = [];
for (const path of found) {
  const local = join(pulled, localPathFor(path));
  mkdirSync(dirname(local), { recursive: true });
  const r = await adb(["-s", serial, "pull", path, local]);
  if (r.code === 0) files[localPathFor(path)] = readFileSync(local, "utf8");
  else notPulled.push(`${path}: ${r.stderr.trim()}`);
}
// The pulled copies still hold unredacted values; only the redacted ones are kept.
rmSync(pulled, { recursive: true, force: true });

const registry = loadRegistry(
  join(repo, "registry/devices"),
  JSON.parse(readFileSync(join(repo, "schemas/device.schema.json"), "utf8")),
) as DeviceEntry[];
const checks = compareWithRegistry(registry, outputs);
const facts = factsFrom(serial, outputs);
const redacted = redactCapture(outputs, files);

const out = mkdtempSync(join(tmpdir(), "bootible-thor-capture-"));
const capture = {
  capturedAt: new Date().toISOString(),
  by: "test/android/thor-capture.mts",
  device: {
    manufacturer: facts.manufacturer,
    model: facts.model,
    androidVersion: facts.androidVersion,
    sdk: facts.sdk,
    soc: facts.soc,
    abis: facts.abis,
    vendor: facts.vendor ?? null,
  },
  screens: {
    wmSize: redacted.outputs.wmSize?.trim(),
    density: parseDensity(outputs.wmDensity ?? ""),
    displays: parseScreens(outputs.displays ?? ""),
  },
  inputDevices: parseInputDevices(outputs.input ?? ""),
  settings: Object.fromEntries(
    (Object.keys(CAPTURE_COMMANDS) as CaptureKey[])
      .filter((k) => k.includes("/") || k.startsWith("persist."))
      .map((k) => [k, settingValue(outputs[k]) ?? null]),
  ),
  services: Object.keys(parseServices(outputs.services ?? "")),
  emulators: emulators.map((pkg) => ({
    package: pkg,
    settingsFiles: Object.keys(files).filter((p) => ownerOf(`/sdcard/${p}`) === pkg),
  })),
  sharedSettingsFiles: Object.keys(files).filter((p) => !emulators.includes(ownerOf(`/sdcard/${p}`))),
  notPulled,
  comparison: checks,
};
writeFileSync(join(out, "capture.json"), `${JSON.stringify(capture, null, 2)}\n`);
mkdirSync(join(out, "commands"));
for (const [key, text] of Object.entries(redacted.outputs)) {
  const command = CAPTURE_COMMANDS[key as CaptureKey];
  writeFileSync(join(out, "commands", `${key.replace(/[/.]/g, "_")}.txt`), `$ ${command}\n${text}`);
}
for (const [path, text] of Object.entries(redacted.files)) {
  const local = join(out, "files", path);
  mkdirSync(dirname(local), { recursive: true });
  writeFileSync(local, text);
}

console.log("");
console.log(formatComparison(checks));
console.log("");
if (notPulled.length) console.log(`${notPulled.length} files could not be pulled; see notPulled in capture.json.`);
console.log(`Capture written to ${out}`);
