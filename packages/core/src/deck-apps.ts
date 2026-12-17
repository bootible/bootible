/**
 * App catalog for SteamOS / Linux handhelds — a DERIVED VIEW of the unified
 * CATALOG (catalog.ts). Everything installs under the home folder, which survives
 * SteamOS updates. The desktop app offers these by id; the generated provision
 * script installs each chosen id from Flathub (`ref`), from the project's GitHub
 * release (`release`), or as a shortcut to a website (`webApp`).
 */
import { type AppCategory, type DeckRelease, deckCatalog } from "./catalog";

export interface FlatpakApp {
  /** Stable id used in DeckConfig.flatpakApps and the UI. */
  id: string;
  /** Flathub application id, for an app that is on Flathub. */
  ref?: string;
  /** The GitHub release file it installs from, for an app that isn't. */
  release?: DeckRelease;
  /** The website it opens, for a service with no app. */
  webApp?: { url: string };
  name: string;
  category: AppCategory;
  /** Recommended-on-by-default (only Flatseal, per v1). */
  recommended?: boolean;
  /** One line on what it is, and any limit worth knowing before choosing it. */
  desc?: string;
  note?: string;
}

/** The Deck app catalog — derived from CATALOG (every app but the modules).
 *  Password managers are excluded here: they have a dedicated Deck picker with a
 *  Flatpak/Distrobox method choice (see PASSWORD_MANAGERS), so listing them in the
 *  general apps picker too would double them up. */
export const FLATPAK_APPS: readonly FlatpakApp[] = deckCatalog()
  .filter((a) => (a.flatpak || a.deckRelease || a.webApp) && a.category !== "Password")
  .map((a) => ({
    id: a.id,
    ref: a.flatpak,
    release: a.deckRelease,
    webApp: a.webApp,
    name: a.name,
    category: a.category,
    recommended: a.recommended,
    desc: a.desc,
    note: a.note,
  }));

const APP_BY_ID = new Map(FLATPAK_APPS.map((a) => [a.id, a]));

/** Resolve chosen app ids to their Flathub refs, skipping unknown ids. */
export function flatpakRefs(ids: readonly string[]): string[] {
  return ids.map((id) => APP_BY_ID.get(id)?.ref).filter((r): r is string => !!r);
}

/** The chosen apps that aren't on Flathub: from a GitHub release, or a website. */
export function offFlathubApps(ids: readonly string[]): FlatpakApp[] {
  return ids.flatMap((id) => {
    const app = APP_BY_ID.get(id);
    return app && (app.release || app.webApp) ? [app] : [];
  });
}

/**
 * Decky Loader plugins. Rather than a hardcoded catalog (which rots — plugins
 * come and go, and hashes change every release), bootible **live-pulls** the
 * current list from the official store at runtime and lets the user pick. A small
 * recommended set seeds the defaults. `DeckConfig.decky.plugins` holds store
 * names (the store's `name` field), which the generated script resolves to a hash.
 */
export const DECKY_STORE_URL = "https://plugins.deckbrew.xyz/plugins";

/**
 * A plugin whose build in the Decky store is broken, with a fixed build to
 * install in its place. It applies only while the store still offers
 * `brokenStoreVersion`: once the store moves on, the store's build is used again.
 */
export interface DeckyPluginPin {
  /** The store's `name` for the plugin. */
  name: string;
  /** The store version that is broken. */
  brokenStoreVersion: string;
  /** What that version does wrong, to finish "version X is installed, which ...". */
  fault: string;
  /** The fixed build's version, for the log. */
  version: string;
  /** The fixed build's zip: one top folder, like a store zip. */
  url: string;
  /** SHA-256 of that zip. A different file is not installed. */
  sha256: string;
}

export const DECKY_PLUGIN_PINS: readonly DeckyPluginPin[] = [
  // The store's 2.0.5 (July 2025) crashes Game Mode on the current Steam client
  // whenever a game's page opens: it reads `component._owner.pendingProps`,
  // which Steam no longer provides (seen on a real Deck, 3 December 2026). The
  // fix is merged in EmuDeck/Emuchievements but no build of it is published and
  // the store has not moved. This is the community build from pull request 80,
  // made by GitHub Actions from the tagged commit; read before it was pinned.
  {
    name: "Emuchievements",
    brokenStoreVersion: "2.0.5",
    fault: "crashes Game Mode",
    version: "2.0.14",
    url: "https://github.com/jc214809/Emuchievements/releases/download/v2.0.14/Emuchievements.zip",
    sha256: "f073a13c9fad1ccbc415796c9b8843f44df194fb3021eb875663a8ceda585972",
  },
  // The store's 1.7.1-1 (October 2025) does not load on the current Steam
  // client: "Error loading plugin Game Theme Music (v1.7.1-1) TypeError: Cannot
  // convert a Symbol value to a string" (real Deck, 11 December 2026). Its repo,
  // OMGDuke/SDH-GameThemeMusic, was archived in June 2025. This is the release
  // from the MegalonVII fork, made by GitHub Actions from the tagged commit;
  // read before it was pinned, and it loads on that Deck. Its zip's top folder
  // is "Game Theme Music", not the store's "SDH-GameThemeMusic".
  {
    name: "Game Theme Music",
    brokenStoreVersion: "1.7.1-1",
    fault: "does not load",
    version: "1.8.2-1",
    url: "https://github.com/MegalonVII/SDH-GameThemeMusic/releases/download/1.8.2-1/SDH-GameThemeMusic.zip",
    sha256: "eca7512c608f2c340e12e19044a3c24425155e80859578cea0339ea0c764a036",
  },
];

/** Default-on picks for a new user (store names). */
export const RECOMMENDED_DECKY_PLUGINS: readonly string[] = [
  "PowerTools",
  "ProtonDB Badges",
  "SteamGridDB",
];

/** One plugin as surfaced to the picker (projected from the live store entry). */
export interface DeckyStorePlugin {
  name: string;
  author: string;
  description: string;
  tags: string[];
  version: string;
  downloads: number;
  imageUrl?: string;
}

interface RawStorePlugin {
  name?: string;
  author?: string;
  description?: string;
  tags?: string[];
  visible?: boolean;
  downloads?: number;
  image_url?: string;
  versions?: { name?: string; hash?: string }[];
}

/**
 * Fetch the live Decky plugin list for the picker. Public + unauthenticated;
 * pass a fetch impl (Electron main / tests). Hidden (visible:false) entries are
 * dropped and the list is sorted by popularity.
 */
export async function fetchDeckyPlugins(
  fetchImpl: typeof fetch = fetch,
): Promise<DeckyStorePlugin[]> {
  const res = await fetchImpl(DECKY_STORE_URL);
  if (!res.ok) throw new Error(`Decky store ${res.status}`);
  const raw = (await res.json()) as RawStorePlugin[];
  return raw
    .filter((p) => p.visible !== false && p.name)
    .map((p) => ({
      name: p.name as string,
      author: p.author ?? "",
      description: p.description ?? "",
      tags: p.tags ?? [],
      version: p.versions?.[0]?.name ?? "",
      downloads: p.downloads ?? 0,
      imageUrl: p.image_url,
    }))
    .sort((a, b) => b.downloads - a.downloads);
}

/**
 * Saved plugin names the store no longer lists. A profile keeps store names, and
 * a plugin can be renamed, hidden or pulled after it was saved; the Deck then
 * logs "plugin not found" and Verify fails it, so the picker warns up front.
 */
export function missingDeckyPlugins(
  saved: readonly string[],
  store: readonly Pick<DeckyStorePlugin, "name">[],
): string[] {
  const listed = new Set(store.map((p) => p.name));
  return saved.filter((name) => !listed.has(name));
}

/**
 * Password managers, installable two ways (per the v1 distrobox role): as a
 * Flatpak (simple, limited) or in a Distrobox Arch container (full features —
 * system auth, SSH agent). `bin` is the binary used for which/distrobox-export.
 */
export interface PasswordManager {
  id: string;
  name: string;
  /** Flathub ref, or a full .flatpakref URL when flatpakIsRef is set (1Password). */
  flatpak: string;
  flatpakIsRef?: boolean;
  /** The app id the .flatpakref installs, where flatpakIsRef is set. */
  flatpakAppId?: string;
  /** Distrobox package + whether it comes from the AUR (yay) vs pacman. */
  pkg: string;
  aur: boolean;
  bin: string;
}

export const PASSWORD_MANAGERS: readonly PasswordManager[] = [
  {
    id: "1password",
    name: "1Password",
    flatpak: "https://downloads.1password.com/linux/flatpak/1Password.flatpakref",
    flatpakIsRef: true,
    flatpakAppId: "com.onepassword.OnePassword",
    pkg: "1password",
    aur: true,
    bin: "1password",
  },
  {
    id: "bitwarden",
    name: "Bitwarden",
    flatpak: "com.bitwarden.desktop",
    // `bitwarden-desktop` doesn't exist on Arch; the desktop client is `bitwarden`
    // in the official extra repo (yay resolves it fine). The old name failed on a
    // real Deck run with "No AUR package found for bitwarden-desktop".
    pkg: "bitwarden",
    aur: true,
    bin: "bitwarden",
  },
  {
    id: "keepassxc",
    name: "KeePassXC",
    flatpak: "org.keepassxc.KeePassXC",
    pkg: "keepassxc",
    aur: false,
    bin: "keepassxc",
  },
  {
    id: "protonpass",
    name: "Proton Pass",
    flatpak: "me.proton.Pass",
    pkg: "proton-pass",
    aur: true,
    bin: "proton-pass",
  },
] as const;

const PM_BY_ID = new Map(PASSWORD_MANAGERS.map((p) => [p.id, p]));

/** Resolve chosen password-manager ids, skipping unknown ids. */
/** The id `flatpak info` knows an installed password manager by. */
export function passwordManagerAppId(pm: PasswordManager): string {
  return pm.flatpakIsRef && pm.flatpakAppId ? pm.flatpakAppId : pm.flatpak;
}

export function passwordManagers(ids: readonly string[]): PasswordManager[] {
  return ids.map((id) => PM_BY_ID.get(id)).filter((p): p is PasswordManager => !!p);
}
