import type { DeckConfig, Profile } from "@bootible/core";
import { DEFAULT_DECK_CONFIG } from "@bootible/core/browser";
import type { ProfileBinding, ProfileState } from "../../lib/capabilities";
import { session } from "../../lib/session";

/** The Deck choices: the single source of truth (buildDeckBundle normalises).
 *  Seeded from core's DEFAULT_DECK_CONFIG (deep-cloned so the UI can mutate it),
 *  so the renderer never re-hardcodes the defaults. */
export const deckState: DeckConfig = structuredClone(DEFAULT_DECK_CONFIG);

/** Snapshot the whole Deck config into a Profile. The Sunshine password rides in
 *  `secrets` (DPAPI-encrypted by main, E2E in the cloud), never plaintext in ui. */
function capture(name: string): Profile {
  const ui = JSON.parse(JSON.stringify(deckState)) as Record<string, unknown>;
  const sun = ui.sunshine as { pass?: string } | undefined;
  if (sun) sun.pass = undefined;
  const pass = deckState.sunshine.pass ?? "";
  return {
    name,
    deviceModel: session.deviceId || undefined,
    ui,
    secrets: pass ? { sunshinePass: pass } : {},
  };
}

/** Restore a saved Deck profile into deckState. */
function apply(p: Profile): undefined {
  const { vnc, ...ui } = (p.ui ?? {}) as Partial<DeckConfig> & { vnc?: boolean };
  Object.assign(deckState, ui);
  // Profiles saved before Remote Desktop asked for "VNC remote desktop".
  deckState.rdp = ui.rdp ?? vnc ?? false;
  // Top-level optionals must be reset explicitly: JSON drops undefined keys, so a
  // profile saved without them wouldn't otherwise clear a currently-set value.
  deckState.hostname = (ui.hostname as string) || undefined;
  deckState.staticIp = (ui.staticIp as DeckConfig["staticIp"]) ?? undefined;
  deckState.wallpaperPath = (ui.wallpaperPath as string) || undefined;
  deckState.sunshine = { ...deckState.sunshine, pass: p.secrets?.sunshinePass || undefined };
  return undefined;
}

/** A profile keeps the wallpaper path of the computer that saved it. Clear it
 *  when it is not on this one, so the stick is never written without it. */
async function afterApply(): Promise<string | undefined> {
  const chosen = deckState.wallpaperPath;
  if (!chosen) return undefined;
  const missing = (await window.bootible?.missingImages?.([chosen])) ?? [];
  if (!missing.includes(chosen)) return undefined;
  deckState.wallpaperPath = undefined;
  return "its wallpaper is not on this computer, so choose it again";
}

const state: ProfileState = { loadedName: "", status: "", statusKind: "success", baseline: null };

export const deckProfile: ProfileBinding = { capture, apply, afterApply, state };
