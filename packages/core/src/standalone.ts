// A generated script that stands alone: downloaded from bootible.dev and run by
// hand, with no app beside it. It checks it is on the device it was made for,
// shows what it will do, and waits for one key before it changes anything.
// The words here are shared by the Windows and the Steam Deck script.

import { normaliseModel } from "./device-match";
import { psQuote } from "./ps-command";
import type { DeviceEntry } from "./registry";

export interface StandaloneOptions {
  /** The device's display name, e.g. "ROG Ally". */
  deviceName: string;
  /** The registry entry's detection data for the device check. */
  detect: DeviceEntry["detect"];
  /** Shown as "Made on bootible.dev, {madeOn}". */
  madeOn: string;
  /** A Sunshine password saved in the person's account and unlocked on their
   *  phone. The script sets it without asking, then takes it out of its own
   *  file (carried-password.ts). Never a password typed on the page. */
  sunshinePass?: string;
}

export const NOTHING_YET = "Nothing has changed yet.";
// A handheld has a Y button of its own, which is not this key (a real ROG Ally
// run read "Press Y" as the button).
export const PRESS_Y =
  "On the keyboard, type the letter Y to set up this device. Any other key stops. The Y button on the device is not the Y key.";
// Shown in place of PRESS_Y where the script can read a controller, so the device's
// own buttons answer. Only the named answers count there: a handheld's control
// software can turn a button into a key such as Enter, and that must not stop it.
export const PRESS_A =
  "Press A on the controller, or type the letter Y, to set up this device. Press B, or type N, to stop.";
export const PRESS_ANY = "Press any key to close.";
export const PRESS_ANY_OR_BUTTON = "Press any key, or A or B on the controller, to close.";
export const NOTHING_CHANGED = "Nothing was changed.";

export function wrongDevice(deviceName: string): string {
  return `This script was made for a ${deviceName}. This does not look like one.`;
}

export function madeOnLine(madeOn: string): string {
  return `Made on bootible.dev, ${madeOn}`;
}

/** A GitHub user name, or nothing: it goes into a URL on the device. */
export function githubUser(value: unknown): string {
  return typeof value === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(value.trim())
    ? value.trim()
    : "";
}

/** PowerShell that sets $bootIsDevice from the firmware's maker and model, the
 *  way the app recognises the machine it runs on (device-match.ts, stages 2-3).
 *  Empty when the registry gives nothing to check against. */
export function windowsDeviceCheck(detect: DeviceEntry["detect"]): string {
  const models = (detect?.models ?? []).map(normaliseModel).filter(Boolean);
  const maker = detect?.manufacturer?.trim();
  if (models.length === 0 && !maker) return "";
  const lines = [
    "$bootBios = Get-ItemProperty 'HKLM:\\HARDWARE\\DESCRIPTION\\System\\BIOS' -ErrorAction SilentlyContinue",
    "$bootIsDevice = $true",
  ];
  if (maker) {
    lines.push(
      `if (([string]$bootBios.SystemManufacturer) -notlike ${psQuote(`*${maker.replace(/[*?[\]`]/g, "")}*`)}) { $bootIsDevice = $false }`,
    );
  }
  if (models.length > 0) {
    lines.push(
      "$bootModel = ([string]$bootBios.SystemProductName).ToLower() -replace '[^a-z0-9]', ''",
      "$bootModelHit = $false",
      `foreach ($a in @(${models.map(psQuote).join(", ")})) { if ($bootModel -eq $a -or ($a.Length -ge 4 -and $bootModel.Contains($a))) { $bootModelHit = $true } }`,
      "if (-not $bootModelHit) { $bootIsDevice = $false }",
    );
  }
  return lines.join("\n");
}
