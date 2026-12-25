/**
 * Obtainium is an Android app that keeps apps up to date from where their makers
 * release them. bootible hands it a list of the chosen apps, so they stay current
 * after setup, and any other projects the person names by link.
 *
 * The list goes over in one `obtainium://apps/` link, which Obtainium shows with
 * a Continue button before it adds anything. It matches apps already on the
 * device by package, so nothing bootible installed is installed again. (Tried on
 * an AYN Thor with Obtainium 1.7.5.)
 *
 * Pure, no Node imports.
 */
import type { AndroidConfig } from "./android-config";
import { type AndroidInstall, androidPackageFor, type CatalogApp } from "./catalog";

export const OBTAINIUM_PACKAGE = "dev.imranr.obtainium";

/** Obtainium's own entry in the catalog. */
export const OBTAINIUM_APP_ID = "obtainium";

/** The one setting on Obtainium's row, in every bootible app. */
export const OBTAINIUM_SEED_LABEL = "Manage all GitHub and GitLab apps with Obtainium";
export const OBTAINIUM_SEED_DESC =
  "Gives Obtainium the list of every app you pick that comes from GitHub or GitLab. Obtainium installs them and keeps them up to date, so bootible installs only Obtainium and the rest. You tap Continue once on the device, then install each app from Obtainium's list.";

/** What stands for the device's processor type in a follow, until it is known. */
const ABI_SLOT = "{abi}";

/** How Obtainium follows one catalog app, before the device is known. The app on
 *  the device reads these from the export, so it works nothing out for itself. */
export interface ObtainiumFollowed {
  url: string;
  author: string;
  /** Obtainium's per-app settings, as JSON text. `{abi}` in it stands for the
   *  device's processor type. */
  additionalSettings?: string;
  overrideSource?: string;
}

/** One app in the list Obtainium is given, in its own import shape. */
export interface ObtainiumApp {
  /** The Android package. For a link the person added it is not known yet:
   *  Obtainium reads it from the APK when it installs the app. */
  id: string;
  url: string;
  author: string;
  name: string;
  /** Obtainium's per-app settings, as JSON text. */
  additionalSettings?: string;
  /** Obtainium's name for the kind of site, when the address alone doesn't say. */
  overrideSource?: string;
}

/** The sites whose projects a link can name. */
const LINK_HOSTS = ["github.com", "gitlab.com"] as const;

/** A project a link names. */
export interface RepoLink {
  /** The project's own address, without anything after its name. */
  url: string;
  author: string;
  name: string;
}

/** The project a pasted link names: a GitHub or GitLab project address, with or
 *  without the https:// and whatever follows the project's name (/releases, a
 *  .git ending). Null for anything else. */
export function parseRepoLink(text: string): RepoLink | null {
  return projectAt(text, LINK_HOSTS);
}

/** The project an address names: `host/author/name`. `hosts` limits which sites
 *  count; null takes any, for an address that comes from the catalog. */
function projectAt(text: string, hosts: readonly string[] | null): RepoLink | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  const host = parsed.host.toLowerCase().replace(/^www\./, "");
  if (hosts && !hosts.some((known) => known === host)) return null;
  const [author, repo] = parsed.pathname.split("/").filter(Boolean);
  const name = repo?.replace(/\.git$/, "");
  const part = /^[\w.-]+$/;
  if (!author || !name || !part.test(author) || !part.test(name)) return null;
  return { url: `https://${host}/${author}/${name}`, author, name };
}

/** Where Obtainium follows an app, and with which of its settings. Null for an
 *  app whose source Obtainium is not given (F-Droid, a maker's own page, the Play
 *  Store): bootible has not tried those in Obtainium. */
function tracked(
  android: AndroidInstall,
): { url: string; settings: Record<string, unknown>; overrideSource?: string } | null {
  const follow = android.obtainium;
  if (typeof follow === "string") return { url: follow, settings: {} };
  if (follow) {
    return {
      url: follow.url,
      settings: {
        ...(follow.prerelease ? { includePrereleases: true } : {}),
        ...(follow.apk ? { apkFilterRegEx: follow.apk } : {}),
      },
      overrideSource: follow.source,
    };
  }
  const source = android.source;
  if (source.kind !== "github") return null;
  return {
    url: `https://github.com/${source.repo}`,
    settings: {
      ...(source.prerelease ? { includePrereleases: true } : {}),
      // A project that ships several APKs in a release: the one bootible installs.
      apkFilterRegEx: source.assetPattern,
    },
  };
}

/** How Obtainium follows this app, or null when it is not given the app. */
export function obtainiumFollowed(android: AndroidInstall): ObtainiumFollowed | null {
  const source = tracked(android);
  // An address the catalog names with its kind of site can be on any host.
  const link = source ? projectAt(source.url, source.overrideSource ? null : LINK_HOSTS) : null;
  if (!source || !link) return null;
  return {
    url: link.url,
    author: link.author,
    ...(Object.keys(source.settings).length
      ? { additionalSettings: JSON.stringify(source.settings) }
      : {}),
    ...(source.overrideSource ? { overrideSource: source.overrideSource } : {}),
  };
}

/** A follow for a device with these processor types (preferred first). */
function forDevice(followed: ObtainiumFollowed, abis: readonly string[]): ObtainiumFollowed {
  const settings = followed.additionalSettings;
  if (settings === undefined) return followed;
  return { ...followed, additionalSettings: settings.replace(ABI_SLOT, abis[0] ?? "arm64-v8a") };
}

/** The list for Obtainium: every chosen app it can follow, then the person's own
 *  links that are not among them. `abis`: the device's processor types,
 *  preferred first. */
export function obtainiumApps(
  config: AndroidConfig,
  catalog: readonly CatalogApp[],
  abis: readonly string[] = [],
): ObtainiumApp[] {
  const apps: ObtainiumApp[] = [];
  for (const id of config.apps) {
    const app = catalog.find((a) => a.id === id);
    if (!app?.android) continue;
    const followed = obtainiumFollowed(app.android);
    if (!followed) continue;
    const { url, author, ...rest } = forDevice(followed, abis);
    apps.push({ id: androidPackageFor(app.android, abis), url, author, name: app.name, ...rest });
  }
  for (const text of config.obtainium.links) {
    const link = parseRepoLink(text);
    if (!link || apps.some((a) => a.url.toLowerCase() === link.url.toLowerCase())) continue;
    apps.push({
      id: `${link.author}.${link.name}`.toLowerCase(),
      url: link.url,
      author: link.author,
      name: link.name,
    });
  }
  return apps;
}

/** True when Obtainium installs the chosen apps it can follow, so bootible
 *  leaves them to it: its setting is on, and it is picked or on the device. */
export function obtainiumInstalls(
  config: AndroidConfig,
  packages: readonly string[] = [],
): boolean {
  return (
    config.obtainium.seed &&
    (config.apps.includes("obtainium") || packages.includes(OBTAINIUM_PACKAGE))
  );
}

/** The link that hands Obtainium the list. It holds no single quote, so it can
 *  sit inside single quotes in a shell command. */
export function obtainiumLink(apps: readonly ObtainiumApp[]): string {
  return `obtainium://apps/${encodeURIComponent(JSON.stringify(apps)).replace(/'/g, "%27")}`;
}

/** A short mark for a list, to tell whether the device was already given it. */
export function obtainiumStamp(apps: readonly ObtainiumApp[]): string {
  // FNV-1a, 32 bits: no secret here, only "is it the same list".
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(apps)) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return `${apps.length}-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
