/**
 * What bootible reads off an Android device over ADB, and how it decides which
 * registry device that is. Nothing here changes the device: every probe is a
 * read (getprop, pm list, wm size, settings get).
 *
 * Pure, no Node imports: the main process runs the probes and hands the raw
 * output here. See docs/v2/research-handheld-toolkit.md for where the vendor
 * packages and settings keys come from.
 */
import { matchModel } from "./device-match";
import { ESDE_PROBE, type EsdeFacts, parseEsde } from "./esde-rules";
import type { DeviceEntry } from "./registry";

/** Handheld makers recognised by their own settings app, which is a firmer sign
 *  than a model string (Handheld Toolkit tells AYN and Retroid apart this way). */
export const ANDROID_VENDORS: Readonly<Record<string, { name: string; settingsPackage: string }>> =
  {
    ayn: { name: "AYN", settingsPackage: "com.odin.settings" },
    retroid: { name: "Retroid", settingsPackage: "com.rp.settings" },
  };

/** Settings bootible reads before changing them, so each change can be undone or
 *  skipped when it is already in place. `namespace/key`. */
export const PROBED_SETTINGS = [
  "global/settings_enable_monitor_phantom_procs",
  "system/temp_abxy_layout_mode",
  "system/flip_button_layout",
  "system/no_create_gamepad_button_layout",
  "system/performance_mode",
  "system/fan_mode",
  "system/accelerometer_rotation",
] as const;
export type ProbedSetting = (typeof PROBED_SETTINGS)[number];

/** Where Azahar's settings file can be: inside the folder the person chose on its
 *  first run, on internal storage or a card, at most two folders down. Azahar is
 *  told apart from other Citra forks by a key only it writes. */
const AZAHAR_CONFIG_GLOBS =
  "/sdcard/*/config/config.ini /sdcard/*/*/config/config.ini /storage/*-*/*/config/config.ini";
const AZAHAR_PROBE = `grep -l '^secondary_display_layout' ${AZAHAR_CONFIG_GLOBS} 2>/dev/null | while read -r f; do grep -H -m1 '^layout_option' "$f"; grep -H -m1 '^secondary_display_layout' "$f"; done`;

/** One Azahar settings file: its landscape layout, and what it shows on the
 *  second display (each "" when never set). */
export interface AzaharConfigFile {
  path: string;
  layout: string;
  second: string;
}

/** `path:layout_option = N` and `path:secondary_display_layout = N` lines from
 *  the Azahar probe. A file with no layout line has nothing to set, so it is
 *  left out. */
export function parseAzaharConfigs(out: string): AzaharConfigFile[] {
  const files = new Map<string, { layout?: string; second: string }>();
  const lines = out.matchAll(/^(\/.+):(layout_option|secondary_display_layout) *= *(\S*)\s*$/gm);
  for (const [, path, key, value = ""] of lines) {
    if (!path) continue;
    const file = files.get(path) ?? { second: "" };
    if (key === "layout_option") file.layout = value;
    else file.second = value;
    files.set(path, file);
  }
  return [...files].flatMap(([path, { layout, second }]) =>
    layout === undefined ? [] : [{ path, layout, second }],
  );
}

/** Cocoon (the home app for two screens) keeps its themes in a folder on shared
 *  storage, made the first time it is opened. A theme is a folder there. */
export const COCOON_THEMES_DIR = "/sdcard/Cocoon/themes";
/** The theme bootible writes: a name and eight hex digits, the way Cocoon names
 *  the ones it downloads. */
export const COCOON_THEME_DIR = `${COCOON_THEMES_DIR}/bootible-b0071b1e`;
/** A file bootible leaves in its theme saying which pictures it holds. */
export const COCOON_MARKER_FILE = `${COCOON_THEME_DIR}/.bootible`;
const COCOON_PROBE = `ls -d ${COCOON_THEMES_DIR} 2>/dev/null; cat ${COCOON_MARKER_FILE} 2>/dev/null; true`;

/** Cocoon's themes folder as found on the device. */
export interface CocoonFacts {
  /** The themes folder is there: Cocoon has been opened and set up. */
  themes: boolean;
  /** What bootible's theme holds ("" when bootible has not written one). */
  marker: string;
}

/** The themes folder line and bootible's marker line from the Cocoon probe. */
export function parseCocoon(out: string): CocoonFacts {
  const lines = out.split(/\r?\n/).map((line) => line.trim());
  return {
    themes: lines.includes(COCOON_THEMES_DIR),
    marker: lines.find((line) => /^top=\S+ bottom=\S+$/.test(line)) ?? "",
  };
}

/** bootible's own folder on the device, for the marks it leaves. */
export const BOOTIBLE_MARKER_DIR = "/sdcard/.bootible";

/** Where the chosen backgrounds go so any app's picture chooser finds them. */
export const WALLPAPERS_DIR = "/sdcard/Pictures/wallpapers";
/** A file saying which pictures bootible put there. */
export const WALLPAPERS_MARKER_FILE = `${BOOTIBLE_MARKER_DIR}/wallpapers`;
const WALLPAPERS_PROBE = `cat ${WALLPAPERS_MARKER_FILE} 2>/dev/null; echo; ls ${WALLPAPERS_DIR} 2>/dev/null; true`;

/** The backgrounds folder as found on the device. */
export interface WallpaperFacts {
  /** Which pictures bootible put there ("" when it has put none). */
  marker: string;
  /** The names of the files in the folder. */
  files: string[];
}

/** bootible's mark line and the folder's file names from the backgrounds probe. */
export function parseWallpapers(out: string): WallpaperFacts {
  const lines = out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const mark = /^top=\S+ bottom=\S+$/;
  return {
    marker: lines.find((line) => mark.test(line)) ?? "",
    files: lines.filter((line) => !mark.test(line)),
  };
}

/** A file bootible leaves on the device saying which list Obtainium was given. */
export const OBTAINIUM_MARKER_DIR = BOOTIBLE_MARKER_DIR;
export const OBTAINIUM_MARKER_FILE = `${OBTAINIUM_MARKER_DIR}/obtainium`;
const OBTAINIUM_PROBE = `cat ${OBTAINIUM_MARKER_FILE} 2>/dev/null; true`;

/** Whether the device is signed in to Google. Only the count of accounts and
 *  the kind of each leave the device, never an account's name. */
const GOOGLE_ACCOUNT_PROBE =
  "dumpsys account 2>/dev/null | grep -E -o 'Accounts: [0-9]+|type=com\\.google'; true";

/** Open Android's own "add a Google account" screen on the device. */
export const GOOGLE_SIGN_IN_COMMAND =
  "am start -a android.settings.ADD_ACCOUNT_SETTINGS --esa account_types com.google";

/** The Play Store's package: a device without it has no use for a Google account here. */
export const PLAY_STORE_PACKAGE = "com.android.vending";

/** The read-only shell commands behind AndroidFacts, keyed by what they answer. */
export const ANDROID_PROBES: Readonly<Record<string, string>> = {
  getprop: "getprop",
  packages: "pm list packages",
  size: "wm size",
  azahar: AZAHAR_PROBE,
  cocoon: COCOON_PROBE,
  wallpapers: WALLPAPERS_PROBE,
  obtainium: OBTAINIUM_PROBE,
  esde: ESDE_PROBE,
  googleAccount: GOOGLE_ACCOUNT_PROBE,
  ...Object.fromEntries(
    PROBED_SETTINGS.map((s) => {
      const [ns, key] = s.split("/");
      return [s, `settings get ${ns} ${key}`];
    }),
  ),
};

export interface AndroidFacts {
  /** adb's serial for this connection (an ip:port one changes with each
   *  wireless connection). */
  serial: string;
  /** The device's own serial number (ro.serialno), stable across connections;
   *  falls back to the adb serial. */
  deviceId: string;
  model: string;
  manufacturer: string;
  /** "13", "14", … */
  androidVersion: string;
  /** API level: 33 = Android 13. 0 when unknown. */
  sdk: number;
  /** Chip name (ro.soc.model, else ro.board.platform), e.g. "SM8550" or "kalama". */
  soc: string;
  /** Processor types the device runs, preferred first ("arm64-v8a",
   *  "armeabi-v7a", …); empty when unknown. */
  abis: string[];
  /** Screen size as `wm size` reports it ("1080x1920"), override first. */
  resolution?: string;
  packages: string[];
  /** ANDROID_VENDORS id, when that vendor's settings app is installed. */
  vendor?: string;
  /** Each probed setting's value; null when unset ("null" from `settings get`). */
  settings: Partial<Record<ProbedSetting, string | null>>;
  /** Azahar's settings files, once it has been opened and given a folder.
   *  Undefined when the probe didn't run. */
  azaharConfigs?: AzaharConfigFile[];
  /** Cocoon's themes folder. Undefined when the probe didn't run. */
  cocoon?: CocoonFacts;
  /** The backgrounds folder in Pictures. Undefined when the probe didn't run. */
  wallpapers?: WallpaperFacts;
  /** The mark of the list Obtainium was last given ("" when none was).
   *  Undefined when the probe didn't run. */
  obtainiumMarker?: string;
  /** ES-DE's folder, its rules file and EmuDeck's builds. Undefined when the
   *  probe didn't run. */
  esde?: EsdeFacts;
  /** Whether the device is signed in to Google. Undefined when the device
   *  didn't say (the probe didn't run, or listed no accounts at all). */
  googleAccount?: boolean;
}

/** Whether the account list names a Google account; undefined when the device
 *  gave no account list to read. */
export function parseGoogleAccount(out: string): boolean | undefined {
  if (!/Accounts: \d+/.test(out)) return undefined;
  return out.includes("type=com.google");
}

/** `[key]: [value]` lines from getprop. */
export function parseGetprop(out: string): Record<string, string> {
  const props: Record<string, string> = {};
  for (const m of out.matchAll(/^\[([^\]]+)\]: \[(.*)\]\s*$/gm)) {
    if (m[1]) props[m[1]] = m[2] ?? "";
  }
  return props;
}

/** Package names from `pm list packages` ("package:com.foo"). */
export function parsePackages(out: string): string[] {
  return [...out.matchAll(/^package:(\S+)/gm)].flatMap((m) => (m[1] ? [m[1]] : []));
}

/** `wm size` prints "Physical size: WxH" and, when changed, "Override size: WxH";
 *  the override is what apps draw at. */
export function parseWmSize(out: string): string | undefined {
  const override = out.match(/Override size:\s*(\d+x\d+)/);
  return (override ?? out.match(/Physical size:\s*(\d+x\d+)/))?.[1];
}

/** The panel's own size from `wm size`, ignoring any override. */
export function parsePhysicalSize(out: string): string | undefined {
  return out.match(/Physical size:\s*(\d+x\d+)/)?.[1];
}

/** Build the facts from each probe's raw output (missing output = unknown). */
export function parseAndroidFacts(
  serial: string,
  outputs: Readonly<Record<string, string | undefined>>,
): AndroidFacts {
  const props = parseGetprop(outputs.getprop ?? "");
  const packages = parsePackages(outputs.packages ?? "");
  const vendor = Object.entries(ANDROID_VENDORS).find(([, v]) =>
    packages.includes(v.settingsPackage),
  )?.[0];
  const account = parseGoogleAccount(outputs.googleAccount ?? "");
  const settings: AndroidFacts["settings"] = {};
  for (const s of PROBED_SETTINGS) {
    const raw = outputs[s];
    if (raw === undefined) continue;
    const v = raw.trim();
    settings[s] = v === "" || v === "null" ? null : v;
  }
  return {
    serial,
    deviceId: props["ro.serialno"] || serial,
    model: props["ro.product.model"] ?? "",
    manufacturer: props["ro.product.manufacturer"] ?? "",
    androidVersion: props["ro.build.version.release"] ?? "",
    sdk: Number(props["ro.build.version.sdk"]) || 0,
    soc: props["ro.soc.model"] || props["ro.board.platform"] || "",
    abis: (props["ro.product.cpu.abilist"] || props["ro.product.cpu.abi"] || "")
      .split(",")
      .filter(Boolean),
    resolution: parseWmSize(outputs.size ?? ""),
    packages,
    vendor,
    settings,
    ...(outputs.azahar === undefined ? {} : { azaharConfigs: parseAzaharConfigs(outputs.azahar) }),
    ...(outputs.cocoon === undefined ? {} : { cocoon: parseCocoon(outputs.cocoon) }),
    ...(outputs.wallpapers === undefined
      ? {}
      : { wallpapers: parseWallpapers(outputs.wallpapers) }),
    ...(outputs.obtainium === undefined ? {} : { obtainiumMarker: outputs.obtainium.trim() }),
    ...(outputs.esde === undefined ? {} : { esde: parseEsde(outputs.esde) }),
    ...(account === undefined ? {} : { googleAccount: account }),
  };
}

/** One line of `adb devices -l`. */
export interface AdbDevice {
  serial: string;
  /** "device" when ready; "unauthorized" until the USB-debugging prompt is
   *  accepted; "offline" otherwise. */
  state: string;
  /** The model as adb reports it (underscores for spaces), when connected. */
  model?: string;
  /** Wireless debugging connections have an ip:port serial. */
  wireless: boolean;
}

export function parseAdbDevices(out: string): AdbDevice[] {
  const devices: AdbDevice[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(
      /^(\S+)\s+(device|unauthorized|offline|recovery|sideload|no permissions)\b(.*)$/,
    );
    if (!m?.[1] || !m[2]) continue;
    const model = m[3]?.match(/\bmodel:(\S+)/)?.[1]?.replace(/_/g, " ");
    devices.push({
      serial: m[1],
      state: m[2],
      ...(model ? { model } : {}),
      wireless: /:\d+$/.test(m[1]) || m[1].includes("._adb-tls-connect."),
    });
  }
  return devices;
}

/** The registry device these facts identify, or null. A device whose entry names
 *  a vendor must have that vendor's settings app, so a phone that happens to be
 *  called "Thor" never matches. */
export function identifyAndroidDevice<T extends Pick<DeviceEntry, "id" | "adb_detect">>(
  registry: readonly T[],
  facts: AndroidFacts,
): T | null {
  const candidates = registry.filter(
    (e) => e.adb_detect && (!e.adb_detect.vendor || e.adb_detect.vendor === facts.vendor),
  );
  const id = matchModel(
    candidates.map((e) => ({
      id: e.id,
      models: e.adb_detect?.models ?? [],
      resolutions: e.adb_detect?.resolutions,
    })),
    facts.model,
    facts.resolution,
  );
  return candidates.find((e) => e.id === id) ?? null;
}
