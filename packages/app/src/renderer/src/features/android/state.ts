import type { AndroidAppOption, AndroidConfig, ObtainiumSeed, Profile } from "@bootible/core";
import { DEFAULT_ANDROID_CONFIG, normalizeAndroidConfig } from "@bootible/core/browser";
import type { ProfileBinding, ProfileState } from "../../lib/capabilities";
import { session } from "../../lib/session";

/** The Android choices: the single source of truth, seeded from core's defaults
 *  (deep-cloned so the screens can change them). */
export const androidState: AndroidConfig = structuredClone(DEFAULT_ANDROID_CONFIG);

// The Android app catalog, loaded once: it says which ids are emulators and
// which apps need a file from the user.
let catalog: AndroidAppOption[] | null = null;

/** Load the app catalog once. Rejects when it can't be read. */
export async function loadAndroidApps(): Promise<AndroidAppOption[]> {
  if (catalog) return catalog;
  const api = window.bootible;
  if (!api?.getAndroidApps) throw new Error("no bridge");
  catalog = await api.getAndroidApps();
  return catalog;
}

/** The catalog as last loaded; empty until loadAndroidApps has resolved. */
export function androidApps(): readonly AndroidAppOption[] {
  return catalog ?? [];
}

/** Tick or untick one app. */
export function setAndroidApp(id: string, on: boolean): void {
  const set = new Set(androidState.apps);
  if (on) set.add(id);
  else set.delete(id);
  androidState.apps = [...set];
}

/** Snapshot every choice into a Profile. Obtainium's tokens are passwords: they
 *  ride in `secrets` (locked by main, end to end in the account), never in ui. */
function capture(name: string): Profile {
  const { githubToken, gitlabToken, ...obtainium } = androidState.obtainium;
  return {
    name,
    deviceModel: session.deviceId || undefined,
    ui: JSON.parse(JSON.stringify({ ...androidState, obtainium })) as Record<string, unknown>,
    secrets: {
      ...(githubToken ? { obtainiumGithubToken: githubToken } : {}),
      ...(gitlabToken ? { obtainiumGitlabToken: gitlabToken } : {}),
    },
  };
}

/** Restore a saved profile. Anything it holds that this version no longer
 *  offers on screen (the AYN performance and fan modes) is kept as saved. */
function apply(profile: Profile): undefined {
  const ui = profile.ui as Partial<AndroidConfig>;
  // A token comes from the profile's secrets alone, whatever its choices hold.
  const obtainium = {
    ...ui.obtainium,
    githubToken: profile.secrets?.obtainiumGithubToken,
    gitlabToken: profile.secrets?.obtainiumGitlabToken,
  } as ObtainiumSeed;
  Object.assign(androidState, normalizeAndroidConfig({ ...ui, obtainium }));
  return undefined;
}

const state: ProfileState = { loadedName: "", status: "", statusKind: "success", baseline: null };

export const androidProfile: ProfileBinding = { capture, apply, state };
