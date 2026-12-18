/**
 * The pure half of the Thor capture (thor-capture.mts): which device to read, the
 * read-only commands, parsing their output, removing what identifies the unit, and
 * comparing what was read with what bootible claims about the Thor. No device and no
 * Node imports here, so all of it runs under test against fixture output.
 */
import {
  type AdbDevice,
  type AndroidFacts,
  ANDROID_VENDORS,
  identifyAndroidDevice,
  PROBED_SETTINGS,
  parseAndroidFacts,
  parseGetprop,
  parsePhysicalSize,
} from "../../packages/core/src/android-device.ts";
import { normaliseResolution } from "../../packages/core/src/device-match.ts";
import type { DeviceEntry } from "../../packages/core/src/registry.ts";
import {
  identifyingKey,
  REMOVED,
  type Redacted,
  redactGetprop,
  redactSettings,
  modelValues,
  scrubber,
  serialValues,
} from "../../packages/site/src/redact.ts";

/** Every command the capture runs, keyed by where its output is kept. All read-only. */
export const CAPTURE_COMMANDS = {
  getprop: "getprop",
  wmSize: "wm size",
  wmDensity: "wm density",
  displays: "dumpsys display",
  input: "dumpsys input",
  packages: "pm list packages",
  // The five read-only commands in docs/v2/research-ayn-thor-setup.md.
  "system/performance_mode": "settings get system performance_mode",
  "system/fan_mode": "settings get system fan_mode",
  "system/fan_speed": "settings get system fan_speed",
  "persist.vendor.debug.mode": "getprop persist.vendor.debug.mode",
  services: "service list",
  // The button-layout keys the PC app writes, and the rest of the settings tables,
  // where any AYN key nobody has listed yet would show up.
  "system/temp_abxy_layout_mode": "settings get system temp_abxy_layout_mode",
  "system/flip_button_layout": "settings get system flip_button_layout",
  "system/no_create_gamepad_button_layout": "settings get system no_create_gamepad_button_layout",
  "global/settings_enable_monitor_phantom_procs": "settings get global settings_enable_monitor_phantom_procs",
  settingsSystem: "settings list system",
  settingsSecure: "settings list secure",
  settingsGlobal: "settings list global",
} as const;

export type CaptureKey = keyof typeof CAPTURE_COMMANDS;
export type CaptureOutputs = Partial<Record<CaptureKey, string>>;

/** The only command shapes the capture runs, so nothing that writes can slip in. */
const READ_ONLY = /^(getprop( [\w.]+)?|wm (size|density)|dumpsys (display|input)|pm list packages|settings (get \w+ \w+|list \w+)|service list)$/;
export const isReadOnly = (command: string) => READ_ONLY.test(command.trim());

// ---------------------------------------------------------------------------
// Which device

export type Choice = { serial: string } | { error: string };

/** The one device to read. More than one, or only an emulator, needs --serial. */
export function chooseDevice(devices: readonly AdbDevice[], requested?: string): Choice {
  if (requested) {
    const d = devices.find((x) => x.serial === requested);
    if (!d) return { error: `No device with serial ${requested} is attached.` };
    if (d.state !== "device") return { error: stateHelp(d) };
    return { serial: d.serial };
  }
  const ready = devices.filter((d) => d.state === "device");
  if (ready.length === 0) {
    const waiting = devices.find((d) => d.state !== "device");
    return {
      error: waiting
        ? stateHelp(waiting)
        : "No device is attached. Turn on USB debugging on the Thor, plug it in and allow this PC.",
    };
  }
  if (ready.length > 1) {
    return {
      error: `More than one device is attached (${ready.map((d) => d.serial).join(", ")}). Pass --serial <serial> to choose one.`,
    };
  }
  const only = ready[0] as AdbDevice;
  if (only.serial.startsWith("emulator-")) {
    return { error: `${only.serial} is an emulator, not a Thor. Pass --serial ${only.serial} to capture it anyway.` };
  }
  return { serial: only.serial };
}

function stateHelp(d: AdbDevice): string {
  return d.state === "unauthorized"
    ? `${d.serial} has not allowed this PC yet. Accept the USB debugging prompt on its screen.`
    : `${d.serial} is ${d.state}. Unplug it and plug it in again.`;
}

/** An emulator says so in its properties, whatever adb calls it. */
export function isEmulator(getprop: string): boolean {
  const p = parseGetprop(getprop);
  return p["ro.kernel.qemu"] === "1" || p["ro.boot.qemu"] === "1" || /^(goldfish|ranchu)$/.test(p["ro.hardware"] ?? "");
}

// ---------------------------------------------------------------------------
// Parsing

export interface Screen {
  name: string;
  width: number;
  height: number;
  density?: number;
  type?: string;
  /** The default display, where apps open unless told otherwise. */
  isDefault: boolean;
}

/** Each panel in `dumpsys display`, from its DisplayDeviceInfo line (one per physical
 *  display; the same panel can be listed more than once, so they are kept by uniqueId). */
export function parseScreens(dumpsys: string): Screen[] {
  const seen = new Map<string, Screen>();
  for (const line of dumpsys.split(/\r?\n/)) {
    const m = line.match(/DisplayDeviceInfo\{"([^"]*)": uniqueId="([^"]*)", (\d+) x (\d+)/);
    if (!m) continue;
    const [, name = "", id = "", w, h] = m;
    if (seen.has(id)) continue;
    const density = line.match(/\bdensity (\d+)/)?.[1];
    const type = line.match(/\btype (\w+)/)?.[1];
    seen.set(id, {
      name,
      width: Number(w),
      height: Number(h),
      ...(density ? { density: Number(density) } : {}),
      ...(type ? { type } : {}),
      isDefault: /FLAG_DEFAULT_DISPLAY/.test(line),
    });
  }
  return [...seen.values()];
}

/** `wm density`: "Physical density: 420", and an override when one is set. */
export function parseDensity(out: string): { physical?: number; override?: number } {
  const physical = out.match(/Physical density:\s*(\d+)/)?.[1];
  const override = out.match(/Override density:\s*(\d+)/)?.[1];
  return {
    ...(physical ? { physical: Number(physical) } : {}),
    ...(override ? { override: Number(override) } : {}),
  };
}

export interface InputDevice {
  name: string;
  classes: string;
  identifier?: string;
  keyLayoutFile?: string;
  keyCharacterMapFile?: string;
}

/** The input devices in the Event Hub section of `dumpsys input`: what the buttons are
 *  and which key layout file maps them. */
export function parseInputDevices(dumpsys: string): InputDevice[] {
  const lines = dumpsys.split(/\r?\n/);
  const start = lines.findIndex((l) => /^Event Hub State:/.test(l.trim()));
  if (start < 0) return [];
  const devices: InputDevice[] = [];
  let current: InputDevice | undefined;
  let deviceIndent = -1;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const head = line.match(/^(\s+)-?\d+: (.+)$/);
    if (head?.[1] && head[2] && (deviceIndent < 0 || head[1].length === deviceIndent)) {
      deviceIndent = head[1].length;
      current = { name: head[2].trim(), classes: "" };
      devices.push(current);
      continue;
    }
    const field = line.match(/^\s+(\w+):\s*(.*)$/);
    if (!current || !field?.[1]) continue;
    const value = (field[2] ?? "").trim();
    if (field[1] === "Classes") current.classes = value;
    else if (field[1] === "Identifier") current.identifier = value;
    else if (field[1] === "KeyLayoutFile" && value) current.keyLayoutFile = value;
    else if (field[1] === "KeyCharacterMapFile" && value) current.keyCharacterMapFile = value;
  }
  return devices;
}

/** `settings get` prints "null" for a key that is not there. */
export function settingValue(out: string | undefined): string | null | undefined {
  if (out === undefined) return undefined;
  const v = out.trim();
  return v === "" || v === "null" ? null : v;
}

/** `service list`: "12\tname: [interface]" lines, as name → interface. */
export function parseServices(out: string): Record<string, string> {
  const services: Record<string, string> = {};
  for (const m of out.matchAll(/^\d+\s+([^:\s]+):\s*\[(.*)\]\s*$/gm)) {
    if (m[1]) services[m[1]] = m[2] ?? "";
  }
  return services;
}

// ---------------------------------------------------------------------------
// Emulators and frontends, and their settings files

/** Emulators, frontends and launchers by package name. bootible's own catalog
 *  supplies the rest (see thor-capture.mts). */
const EMULATOR_PACKAGE =
  /retroarch|dolphin|ppsspp|melonds|drastic|azahar|citra|lime3ds|cemu|eden|yuzu|suyu|sudachi|sx2|duckstation|vita3k|mupen|m64|flycast|redream|winlator|gamenative|cocoon|es_de|esde|daijisho|beacon|consolelauncher|iisu|mjolnir|obtainium|pegasus|launcher/i;

/** Settings folders outside Android/data that the setup guides name (RetroArch's
 *  shared folder, ES-DE, PPSSPP's PSP folder). */
export const SHARED_SETTINGS_FOLDERS = ["/sdcard/RetroArch", "/sdcard/ES-DE", "/sdcard/PSP/SYSTEM"];

/** Settings-shaped file names: the formats the Thor guides' emulators keep settings in. */
const SETTINGS_FILE = ["*.ini", "*.cfg", "*.conf", "*.xml", "*.json", "*.toml", "*.yaml", "*.yml"];
/** No settings file is this big; anything larger is a save, a cache or a game list. */
export const MAX_SETTINGS_FILE_KB = 512;
/** More than this is not settings any more. */
export const MAX_SETTINGS_FILES = 200;

export function emulatorPackages(installed: readonly string[], catalog: readonly string[]): string[] {
  const known = new Set(catalog);
  return installed.filter((p) => known.has(p) || EMULATOR_PACKAGE.test(p)).sort();
}

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** A read-only `find` over each package's Android/data and Android/media folders and the
 *  shared folders, listing settings-shaped files only. Missing folders print to stderr. */
export function settingsFindCommand(packages: readonly string[]): string {
  const roots = [
    ...packages.flatMap((p) => [`/sdcard/Android/data/${p}`, `/sdcard/Android/media/${p}`]),
    ...SHARED_SETTINGS_FOLDERS,
  ];
  const names = SETTINGS_FILE.map((n) => `-name ${shellQuote(n)}`).join(" -o ");
  return `find ${roots.map(shellQuote).join(" ")} -maxdepth 6 -type f \\( ${names} \\) -size -${MAX_SETTINGS_FILE_KB}k`;
}

/** The files `find` listed, in order, capped, and only ones under the folders it searched. */
export function parseFoundFiles(out: string): string[] {
  return out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("/sdcard/") && !l.split("/").includes(".."))
    .slice(0, MAX_SETTINGS_FILES);
}

/** Where a device file is kept in the capture folder: its path under /sdcard. */
export function localPathFor(devicePath: string): string {
  return devicePath.replace(/^\/sdcard\//, "").replace(/[<>:"|?*\\]/g, "_");
}

/** The package a settings file belongs to, or the shared folder it is in. */
export function ownerOf(devicePath: string): string {
  return devicePath.match(/^\/sdcard\/Android\/(?:data|media)\/([^/]+)/)?.[1] ?? devicePath.split("/")[2] ?? "";
}

// ---------------------------------------------------------------------------
// Removing what identifies the unit

/** Key and value lines in any of the shapes settings files and dumpsys use. Each pattern
 *  has three groups: what comes before the value (with the key in it), the key, the value. */
const KEYED_VALUE: readonly RegExp[] = [
  // XML: <string name="key">value</string>
  /(<\w+[^>]*\bname="([^"]+)"[^>]*>)([^<]*)(?=<\/)/g,
  // XML: name="key" value="value"
  /(\bname="([^"]+)"[^>]*?\bvalue=")([^"]*)(?=")/g,
  // JSON: "key": "value"
  /("([^"]+)"\s*:\s*")([^"]*)(?=")/g,
  // ini, cfg, toml, yaml and dumpsys: key = value, key: value
  /^(\s*([\w.-]+)\s*[=:]\s*)(.+)$/gm,
];

/** Removes the value of every identifying key in a settings file or dumpsys listing. */
export function redactKeyed(text: string): Redacted {
  const removed: string[] = [];
  let out = text;
  for (const pattern of KEYED_VALUE) {
    out = out.replace(pattern, (whole, before: string, key: string, value: string) => {
      if (!identifyingKey(key) || value.trim() === "" || value.includes(REMOVED)) return whole;
      removed.push(value.trim().replace(/^"|"$/g, ""));
      return `${before}${/^\s*"/.test(value) ? `"${REMOVED}"` : REMOVED}`;
    });
  }
  return { text: out, removed };
}

/** `dumpsys display` in full, which the capture needs for both screens, but with every
 *  quoted name taken out except the built-in panels' own: remembered cast targets and
 *  attached monitors can carry names their owner chose ("Lounge TV"). */
export function redactDisplays(text: string): Redacted {
  const panels = new Set(parseScreens(text).filter((s) => s.type === "INTERNAL").map((s) => s.name));
  const named = text.replace(/"([^"]*)"/g, (whole, name: string) =>
    name === "" || panels.has(name) ? whole : `"${REMOVED}"`,
  );
  return redactKeyed(named);
}

const asIs = (text: string): Redacted => ({ text, removed: [] });

const REDACTOR: Record<CaptureKey, (text: string) => Redacted> = {
  getprop: redactGetprop,
  wmSize: asIs,
  wmDensity: asIs,
  displays: redactDisplays,
  input: redactKeyed,
  packages: asIs,
  "system/performance_mode": asIs,
  "system/fan_mode": asIs,
  "system/fan_speed": asIs,
  "persist.vendor.debug.mode": asIs,
  services: asIs,
  "system/temp_abxy_layout_mode": asIs,
  "system/flip_button_layout": asIs,
  "system/no_create_gamepad_button_layout": asIs,
  "global/settings_enable_monitor_phantom_procs": asIs,
  settingsSystem: redactSettings,
  settingsSecure: redactSettings,
  settingsGlobal: redactSettings,
};

/** Every output and pulled file with the unit's identifying values removed. A value
 *  removed by key in one place is removed everywhere else it appears. */
export function redactCapture(
  outputs: CaptureOutputs,
  files: Readonly<Record<string, string>>,
): { outputs: CaptureOutputs; files: Record<string, string> } {
  const first = Object.entries(outputs).map(([k, v]) => [k, REDACTOR[k as CaptureKey](v ?? "")] as const);
  const firstFiles = Object.entries(files).map(([path, text]) => [path, redactKeyed(text)] as const);
  const scrub = scrubber(
    [
      ...serialValues(outputs.getprop ?? ""),
      ...[...first, ...firstFiles].flatMap(([, r]) => r.removed),
    ],
    modelValues(outputs.getprop ?? ""),
  );
  return {
    outputs: Object.fromEntries(first.map(([k, r]) => [k, scrub(r.text)])),
    files: Object.fromEntries(firstFiles.map(([p, r]) => [p, scrub(r.text)])),
  };
}

// ---------------------------------------------------------------------------
// What was read against what bootible claims

export interface ClaimCheck {
  /** What is being compared. */
  claim: string;
  /** Where bootible makes the claim. */
  source: string;
  expected: string;
  found: string;
  matches: boolean;
}

/** The button-layout keys the PC app writes (packages/core/src/android-device.ts). */
export const BUTTON_LAYOUT_KEYS = PROBED_SETTINGS.filter((k) => /button|abxy/.test(k));

const REGISTRY = "registry/devices/ayn-thor.yml";

/** The facts bootible's own probe would build from this capture. */
export function factsFrom(serial: string, outputs: CaptureOutputs): AndroidFacts {
  return parseAndroidFacts(serial, {
    getprop: outputs.getprop,
    packages: outputs.packages,
    size: outputs.wmSize,
    ...Object.fromEntries(PROBED_SETTINGS.map((k) => [k, outputs[k]])),
  });
}

/** Each claim bootible makes about the Thor, against what the device says. */
export function compareWithRegistry(
  registry: readonly DeviceEntry[],
  outputs: CaptureOutputs,
): ClaimCheck[] {
  const thor = registry.find((e) => e.id === "ayn-thor");
  const detect = thor?.adb_detect;
  const facts = factsFrom("capture", outputs);
  const models = detect?.models ?? [];
  const sizes = (detect?.resolutions ?? []).map((r) => normaliseResolution(r));
  const listed = (w: number, h: number) => sizes.includes(normaliseResolution(`${w}x${h}`));
  const physical = parsePhysicalSize(outputs.wmSize ?? "");
  const vendorPackage = detect?.vendor ? ANDROID_VENDORS[detect.vendor]?.settingsPackage : undefined;
  const recognised = identifyAndroidDevice(registry, facts)?.id ?? "not recognised";
  const checks: ClaimCheck[] = [
    {
      claim: "Model string (getprop ro.product.model)",
      source: `${REGISTRY} adb_detect.models`,
      expected: models.join(" or ") || "(none)",
      found: facts.model || "(empty)",
      matches: models.some((m) => m.trim().toLowerCase() === facts.model.trim().toLowerCase()),
    },
    {
      claim: "AYN's settings app",
      source: `${REGISTRY} adb_detect.vendor`,
      expected: vendorPackage ?? "(no vendor)",
      found: vendorPackage && facts.packages.includes(vendorPackage) ? vendorPackage : "not installed",
      matches: vendorPackage !== undefined && facts.packages.includes(vendorPackage),
    },
    {
      claim: "Recognised by the PC app",
      source: "identifyAndroidDevice (packages/core/src/android-device.ts)",
      expected: "ayn-thor",
      found: recognised,
      matches: recognised === "ayn-thor",
    },
    {
      claim: "Screen size (wm size)",
      source: `${REGISTRY} adb_detect.resolutions`,
      expected: (detect?.resolutions ?? []).join(" or ") || "(none)",
      found: physical ?? "(not read)",
      matches: physical !== undefined && sizes.includes(normaliseResolution(physical)),
    },
  ];
  parseScreens(outputs.displays ?? "").forEach((s, i) => {
    checks.push({
      claim: `Screen ${i + 1} "${s.name}"${s.isDefault ? " (default)" : ""} (dumpsys display)`,
      source: `${REGISTRY} adb_detect.resolutions`,
      expected: (detect?.resolutions ?? []).join(" or ") || "(none)",
      found: `${s.width}x${s.height}${s.density ? `, ${s.density} dpi` : ""}`,
      matches: listed(s.width, s.height),
    });
  });
  for (const key of [...BUTTON_LAYOUT_KEYS, "system/performance_mode", "system/fan_mode"] as const) {
    const value = settingValue(outputs[key]);
    checks.push({
      claim: `Setting ${key} exists`,
      source: "PROBED_SETTINGS (packages/core/src/android-device.ts)",
      expected: "a value",
      found: value === undefined ? "(not read)" : (value ?? "not set"),
      matches: typeof value === "string",
    });
  }
  return checks;
}

/** The comparison as text, one line per claim, differences marked. */
export function formatComparison(checks: readonly ClaimCheck[]): string {
  const differ = checks.filter((c) => !c.matches).length;
  return [
    differ === 0
      ? "Everything bootible claims about the Thor matches the device."
      : `${differ} of ${checks.length} claims differ from the device:`,
    ...checks.map(
      (c) =>
        `${c.matches ? "  same   " : "  DIFFERS"} ${c.claim}: expected ${c.expected}, found ${c.found}  [${c.source}]`,
    ),
  ].join("\n");
}
