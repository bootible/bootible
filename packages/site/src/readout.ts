/**
 * The device check's read-out: raw adb command output in, what the owner sees on
 * screen out. Pure, so it runs in the browser and under test with no device.
 */
import {
  ANDROID_VENDORS,
  type AndroidFacts,
  identifyAndroidDevice,
  parseAndroidFacts,
  parseGetprop,
  parsePhysicalSize,
} from "@bootible/core/android-device";
import { knownHandheld } from "@bootible/core/known-handhelds";
import { buildSighting, type SightingResult } from "@bootible/core/sighting";

/** Commands the check runs, in order. All read-only. */
export const CHECK_COMMANDS = {
  getprop: "getprop",
  packages: "pm list packages",
  size: "wm size",
} as const;

/** Extra commands for the saved report only. */
export const REPORT_COMMANDS = {
  displays: "dumpsys display",
  system: "settings list system",
  secure: "settings list secure",
  global: "settings list global",
} as const;

export type Outputs = Partial<
  Record<keyof typeof CHECK_COMMANDS | keyof typeof REPORT_COMMANDS, string>
>;

export interface ReadOut {
  make: string;
  model: string;
  device: string;
  brand: string;
  productName: string;
  androidVersion: string;
  sdk: number;
  soc: string;
  /** ro.board.platform: the chip platform's name, which makers also reuse as the device ID. */
  platform: string;
  abis: string[];
  /** ro.build.display.id, then " (" + ro.build.version.incremental + ")" when present. */
  firmware: string;
  /** ANDROID_VENDORS name when that vendor's settings package is installed. */
  vendorApp?: string;
  /** Physical sizes; one entry until the second display read is confirmed on a Thor. */
  screens: string[];
  /** ro.serialno, else ro.boot.serialno. Shown on screen only; never sent and never put in the saved report. */
  serial: string;
}

/** The subset of a registry entry that recognition reads. */
export interface RegistryDevice {
  id: string;
  name: string;
  adb_detect?: { models: string[]; vendor?: string; resolutions?: string[] };
}

/** Whether a sighting carries screen sizes. Off until the second display read is
 *  confirmed on a Thor, so a sighting is make, model, device, chip and platform only. */
export const SEND_SCREENS = false;

function facts(outputs: Outputs): AndroidFacts {
  return parseAndroidFacts("", outputs);
}

function firmware(props: Readonly<Record<string, string>>): string {
  const display = props["ro.build.display.id"] ?? "";
  const incremental = props["ro.build.version.incremental"];
  if (!display) return "";
  return incremental ? `${display} (${incremental})` : display;
}

export function buildReadOut(outputs: Outputs): ReadOut {
  const props = parseGetprop(outputs.getprop ?? "");
  const f = facts(outputs);
  const physical = parsePhysicalSize(outputs.size ?? "");
  const vendorApp = f.vendor ? ANDROID_VENDORS[f.vendor]?.name : undefined;
  return {
    make: f.manufacturer,
    model: f.model,
    device: props["ro.product.device"] ?? "",
    brand: props["ro.product.brand"] ?? "",
    productName: props["ro.product.name"] ?? "",
    androidVersion: f.androidVersion,
    sdk: f.sdk,
    soc: f.soc,
    platform: props["ro.board.platform"] ?? "",
    abis: f.abis,
    firmware: firmware(props),
    ...(vendorApp ? { vendorApp } : {}),
    screens: physical ? [physical] : [],
    serial: f.deviceId || (props["ro.boot.serialno"] ?? ""),
  };
}

/** The registry device this is, or null. */
export function recognise(
  registry: readonly RegistryDevice[],
  outputs: Outputs,
): { id: string; name: string } | null {
  const match = identifyAndroidDevice(registry, facts(outputs));
  return match ? { id: match.id, name: match.name } : null;
}

/** The name of a handheld bootible can name but does not set up yet, or null. */
export function knownName(outputs: Outputs): string | null {
  const f = facts(outputs);
  return knownHandheld(f.manufacturer, f.model)?.name ?? null;
}

/** The sighting to send: make, model, device, chip and platform, plus screens only when SEND_SCREENS. */
export function sightingFor(outputs: Outputs): SightingResult {
  return buildSighting(parseGetprop(outputs.getprop ?? ""), buildReadOut(outputs).screens, {
    sendScreens: SEND_SCREENS,
  });
}
