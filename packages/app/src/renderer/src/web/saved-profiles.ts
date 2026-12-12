import type { DeviceEntry, GithubKeysResult, Profile, ProfilePayload } from "@bootible/core";
import {
  APP_GROUPS,
  baseById,
  DEFAULT_DECK_CONFIG,
  FLATPAK_APPS,
  usesDeckCarrier,
} from "@bootible/core/browser";
import { deckProfile, deckState } from "../features/deck/config";
import { rogProfile } from "../features/rog/profile";
import { rog } from "../lib/rog-state";
import { session } from "../lib/session";
import { scriptable } from "./bridge";

// A profile saved from the bootible app, read from the person's account, turned
// into the setup page's choices. Loading goes through the same bindings the app
// uses, so the last step makes the script a person would get by choosing the
// same things on each screen.

const NOT_HERE = "Set this one up from the bootible app.";
export const NO_PASSWORDS =
  "Saved passwords aren't included. The script asks for them when it runs.";
const INSTALL_ONLY = "Install choices, Wi-Fi and wallpaper in this profile aren't used here.";

export interface SavedRow {
  id: string;
  name: string;
  deviceName: string;
  usable: boolean;
  why?: string;
}

/** Rows for the list, newest first. A profile whose device the page cannot script is usable: false. */
export function savedRows(
  list: readonly ProfilePayload[],
  registry: readonly DeviceEntry[],
): SavedRow[] {
  return [...list]
    .sort((a, b) => b.updated_at - a.updated_at)
    .map((p) => {
      const entry = registry.find((d) => d.id === p.device_id);
      const row: SavedRow = {
        id: p.id,
        name: p.name,
        deviceName: entry?.name ?? p.device_id ?? "",
        usable: entry !== undefined && scriptable(entry),
      };
      if (!row.usable) row.why = NOT_HERE;
      return row;
    });
}

/** `ui_json` as an object; anything else (a list, null, broken JSON) is no choices. */
function parseUi(json: string): Record<string, unknown> {
  try {
    const ui: unknown = JSON.parse(json);
    return ui && typeof ui === "object" && !Array.isArray(ui)
      ? (ui as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** The Profile the bindings take: ui parsed (an object, else {}), secrets always {}. */
export function toProfile(p: ProfilePayload): Profile {
  return {
    name: p.name,
    deviceModel: p.device_id ?? undefined,
    baseId: p.base_id ?? undefined,
    ui: parseUi(p.ui_json),
    // Passwords stay locked in the account; the handheld's read never has them.
    secrets: {},
  };
}

/** True when the profile holds a choice only the app's clean install uses. */
function hasInstallOnlyChoices(ui: Record<string, unknown>): boolean {
  const set = (k: string) => typeof ui[k] === "string" && (ui[k] as string).trim() !== "";
  return (
    ui.edition === "pro" ||
    ui.accountMode === "microsoft" ||
    ["acctUser", "wifiSsid", "wallpaperPath", "lockscreenPath"].some(set)
  );
}

/** How long a GitHub lookup may take before the profile loads without it. */
const GITHUB_LOOKUP_MS = 5_000;

/** Look the GitHub user's keys up, as the SSH screen does when a name is typed,
 *  so the script carries the same keys. A failed or slow lookup leaves the
 *  script to fetch them on the device, so a blocked GitHub never holds up the
 *  load. */
async function lookUpGithubKeys(user: string): Promise<void> {
  Object.assign(rog.github, {
    fetchedFor: user,
    keys: [],
    failed: false,
    notFound: false,
    pending: undefined,
  });
  if (!user) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), GITHUB_LOOKUP_MS);
  });
  let found: GithubKeysResult | null | undefined;
  try {
    found = await Promise.race([window.bootible?.githubKeys?.(user), slow]);
  } catch {
    found = null;
  } finally {
    clearTimeout(timer);
  }
  // Another profile was loaded while this lookup was out; its keys are not this one's.
  if (rog.github.fetchedFor !== user) return;
  if (found?.ok) {
    rog.github.keys = found.keys;
    rog.github.notFound = found.notFound === true;
  } else {
    rog.github.failed = true;
  }
}

/** Selects the profile's device, loads bases for Windows, applies the profile. Returns notes to show. */
export async function loadSaved(p: ProfilePayload): Promise<{ notes: string[] }> {
  const profile = toProfile(p);
  const { notes, os } = await loadChoices(p.device_id ?? "", profile);
  if (usesDeckCarrier(os) ? deckState.sunshine.enabled : rog.sunshineEnabled)
    notes.push(NO_PASSWORDS);
  if (hasInstallOnlyChoices(profile.ui)) notes.push(INSTALL_ONLY);
  return { notes };
}

/** Selects the device and applies the choices, through the same bindings the
 *  screens use. Shared by a profile from the account and the choices the page
 *  kept for a reload (web/keep). */
export async function loadChoices(
  deviceId: string,
  profile: Profile,
): Promise<{ notes: string[]; os: string }> {
  const device = deviceId ? await window.bootible?.selectDevice?.(deviceId) : null;
  if (!deviceId || !device) throw new Error(`${deviceId || "No device"} can't be set up here.`);
  session.deviceId = deviceId;
  session.deviceName = device.name;
  session.deviceOs = device.os;
  const notes = usesDeckCarrier(device.os) ? loadDeck(profile) : await loadWindows(profile);
  return { notes, os: device.os };
}

/** The selected device's choices as a profile, passwords included (in
 *  `secrets`). Null before a device is picked. */
export function currentChoices(): Profile | null {
  if (!session.deviceId) return null;
  return (usesDeckCarrier(session.deviceOs) ? deckProfile : rogProfile).capture("");
}

// The generators name every picked app id in the script, even one with nothing
// to install. An id the picker does not offer (renamed, or saved by a newer
// app) is dropped on load, as the picker itself would never have kept it.

function loadDeck(profile: Profile): string[] {
  // Start from the defaults, so a choice the profile leaves out is not kept
  // from whatever was on the page before.
  for (const key of Object.keys(deckState)) Reflect.deleteProperty(deckState, key);
  Object.assign(deckState, structuredClone(DEFAULT_DECK_CONFIG));
  const note = deckProfile.apply(profile);
  const offered = new Set(FLATPAK_APPS.map((a) => a.id));
  const apps: unknown = deckState.flatpakApps;
  deckState.flatpakApps = Array.isArray(apps) ? apps.filter((id) => offered.has(id)) : [];
  return note ? [note] : [];
}

async function loadWindows(profile: Profile): Promise<string[]> {
  const notes: string[] = [];
  rog.baseOptions = (await window.bootible?.getBases?.()) ?? [];
  const saved = rog.baseOptions.find((b) => b.id === profile.baseId);
  const base = saved ?? rog.baseOptions.find((b) => b.recommended) ?? rog.baseOptions[0];
  // Nothing is picked on the way here: the saved profile is the pick, so a
  // base left over from earlier on the page must not win over it.
  rog.selectedBaseId = "";
  const note = rogProfile.apply({ ...profile, baseId: base?.id });
  if (note) notes.push(note);
  if (profile.baseId && !saved && base) {
    const was = baseById(profile.baseId)?.label ?? profile.baseId;
    notes.push(
      `This profile uses the “${was}” base, which only the bootible app can set up. This page will set it up as “${base.label}”.`,
    );
  }
  const offered = new Set(APP_GROUPS.flatMap((g) => g.apps.map((a) => a.id)));
  for (const id of rog.selectedApps) if (!offered.has(id)) rog.selectedApps.delete(id);
  await lookUpGithubKeys(rog.githubUser);
  return notes;
}
