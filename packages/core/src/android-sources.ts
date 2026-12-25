/**
 * Where each Android APK downloads from: the parsing half of resolving an
 * AndroidSource to a URL. The main process fetches the pages and feeds them in;
 * keeping the parsing here keeps it testable without the network.
 *
 * Pure, no Node imports.
 */

/** The fields bootible reads from GitHub's releases API (newest first). */
export interface GithubRelease {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  assets: { name: string; browser_download_url: string }[];
}

/** The build taken when the device is unknown or no build fits it: the one most
 *  handhelds run. An install that doesn't fit is then refused by the device
 *  itself, which bootible reports as a skip with the reason. */
const DEFAULT_ABI = "arm64-v8a";

/** The asset patterns to try, best first. A project that ships one build per
 *  processor type puts `{abi}` in its pattern ("app-{abi}-release.apk"); that is
 *  filled with each of the device's types in its own order, then the default. */
export function assetPatternsFor(pattern: string, abis: readonly string[]): string[] {
  if (!pattern.includes("{abi}")) return [pattern];
  return [...new Set([...abis, DEFAULT_ABI])].map((abi) =>
    pattern.replace("{abi}", abi.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
}

/** The newest release's asset matching `pattern`; pre-releases count only when
 *  the project ships its builds as pre-releases. With `{abi}` in the pattern, a
 *  build for the device (`abis`, preferred first) wins over a newer release
 *  without one. */
export function pickGithubAsset(
  releases: readonly GithubRelease[],
  pattern: string,
  allowPrerelease = false,
  abis: readonly string[] = [],
): { tag: string; name: string; url: string } | null {
  const usable = releases.filter((r) => !r.draft && (!r.prerelease || allowPrerelease));
  for (const p of assetPatternsFor(pattern, abis)) {
    const re = new RegExp(p);
    for (const r of usable) {
      const asset = r.assets.find((a) => re.test(a.name));
      if (asset) return { tag: r.tag_name, name: asset.name, url: asset.browser_download_url };
    }
  }
  return null;
}

/** Asset links on GitHub's `releases/expanded_assets/<tag>` page, for when the API
 *  refuses (60 calls an hour per address). */
export function parseGithubAssetLinks(html: string): { name: string; url: string }[] {
  return [...html.matchAll(/href="(\/[^"]+\/releases\/download\/[^"]+)"/g)].flatMap((m) => {
    const path = m[1];
    const name = path?.split("/").pop();
    return path && name
      ? [{ name: decodeURIComponent(name), url: `https://github.com${path}` }]
      : [];
  });
}

/** The newest tags in a project's `releases.atom` feed, newest first. Unlike the
 *  releases/latest page it lists pre-releases, and it has no hourly limit. */
export function parseGithubFeedTags(atom: string): string[] {
  return [
    ...new Set(
      [...atom.matchAll(/\/releases\/tag\/([^"<]+)"/g)].flatMap((m) =>
        m[1] ? [decodeURIComponent(m[1])] : [],
      ),
    ),
  ];
}

/** f-droid.org's suggested build: /api/v1/packages/<pkg> gives the version code,
 *  and the repo serves <pkg>_<code>.apk. */
export function fdroidApkUrl(pkg: string, apiJson: unknown): string | null {
  const code = (apiJson as { suggestedVersionCode?: unknown } | null)?.suggestedVersionCode;
  return typeof code === "number" ? `https://f-droid.org/repo/${pkg}_${code}.apk` : null;
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** The vendor pages vendorApkCandidates can read, by host. */
export const VENDOR_PAGE_HOSTS: readonly string[] = [
  "buildbot.libretro.com",
  "www.ppsspp.org",
  "stable.eden-emu.dev",
  "git.eden-emu.dev",
  "decompbuddy.com",
  "product-details.mozilla.org",
  "updates.signal.org",
  "get.videolan.org",
  "pokedaisy.com",
];

/** The string in a JSON object's `key`, or null for anything else. */
function jsonString(text: string, key: string): string | null {
  try {
    const value = (JSON.parse(text) as Record<string, unknown> | null)?.[key];
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/** The device's processor types then the default, of those a vendor builds for. */
function abisFrom(built: readonly string[], abis: readonly string[]): string[] {
  return [...new Set([...abis, DEFAULT_ABI])].filter((abi) => built.includes(abi));
}

/**
 * Candidate APK URLs from a vendor's download page, newest first (the newest
 * listing can exist before its Android build does, so the caller tries each).
 * Returns [] for a page bootible doesn't know how to read. `pkg`: the package
 * wanted, for a vendor whose per-processor builds are separate apps. `abis`: the
 * device's processor types, preferred first, for a vendor with a build per type.
 */
export function vendorApkCandidates(
  page: string,
  html: string,
  pkg = "",
  abis: readonly string[] = [],
): string[] {
  const host = new URL(page).host;
  if (host === "buildbot.libretro.com") {
    // /stable/<version>/android/RetroArch_<build>.apk, the build named by the
    // package: com.retroarch.ra32 is RetroArch_ra32.apk (32-bit ARM); anything
    // else gets RetroArch_aarch64.apk (64-bit ARM).
    const build = pkg === "com.retroarch.ra32" ? "ra32" : "aarch64";
    const versions = [
      ...new Set(
        [...html.matchAll(/href="\/stable\/(\d+(?:\.\d+)+)\/"/g)].flatMap((m) =>
          m[1] ? [m[1]] : [],
        ),
      ),
    ];
    return versions
      .sort((a, b) => compareVersions(b, a))
      .slice(0, 3)
      .map((v) => `https://buildbot.libretro.com/stable/${v}/android/RetroArch_${build}.apk`);
  }
  if (host === "www.ppsspp.org") {
    // The page lists each version's ppsspp.apk (and a VR build), newest first.
    return [
      ...new Set(
        [
          ...html.matchAll(/href="(https:\/\/www\.ppsspp\.org\/files\/[\w.]+\/ppsspp\.apk)"/g),
        ].flatMap((m) => (m[1] ? [m[1]] : [])),
      ),
    ].slice(0, 3);
  }
  if (host === "product-details.mozilla.org") {
    const v = jsonString(html, "version");
    if (!v || !/^\d+(\.\d+)+$/.test(v)) return [];
    return abisFrom(["arm64-v8a", "armeabi-v7a", "x86_64"], abis).map(
      (abi) =>
        `https://ftp.mozilla.org/pub/fenix/releases/${v}/android/fenix-${v}-android-${abi}/fenix-${v}.multi.android-${abi}.apk`,
    );
  }
  if (host === "updates.signal.org") {
    const url = jsonString(html, "url");
    return url?.startsWith("https://updates.signal.org/android/") ? [url] : [];
  }
  if (host === "get.videolan.org") {
    // A folder listing with one APK per processor type; each address sends the
    // download to a mirror near the person.
    return abisFrom(["arm64-v8a", "armeabi-v7a", "x86_64", "x86"], abis).flatMap((abi) => {
      const file = new RegExp(`href="(VLC-Android-[\\d.]+-${abi}\\.apk)"`).exec(html)?.[1];
      return file ? [`https://get.videolan.org/vlc-android/last/${file}`] : [];
    });
  }
  if (host === "pokedaisy.com") {
    // The page links the newest release and the newest beta: the release is the
    // one whose version has no -beta ending.
    const apk = /href="(\/dl\/v([\d.]+)\/PokeDaisy-\2\.apk)"/.exec(html)?.[1];
    return apk ? [`https://pokedaisy.com${apk}`] : [];
  }
  if (host === "decompbuddy.com") {
    // Its page links the current Android build on GitHub, which is in an older
    // release than the desktop ones.
    const apk =
      /https:\/\/github\.com\/TanookiStudios\/decomp-buddy\/releases\/download\/[\w.-]+\/[\w.-]+\.apk/.exec(
        html,
      );
    return apk ? [apk[0]] : [];
  }
  if (host === "stable.eden-emu.dev") {
    // A GitHub-shaped release feed (its GitHub releases are blocked, HTTP 451):
    // the standard build, not the chromeos / legacy / optimized ones.
    let release: GithubRelease;
    try {
      release = JSON.parse(html) as GithubRelease;
    } catch {
      return [];
    }
    const hit = pickGithubAsset([release], "^Eden-Android-v[\\d.]+-standard\\.apk$");
    return hit ? [hit.url] : [];
  }
  if (host === "git.eden-emu.dev") {
    // A Forgejo site's release list: GitHub-shaped, newest first. Banana Native
    // is the project read from it, and its team has shipped previews only, so
    // the newest release counts whether or not it is a preview.
    let releases: unknown;
    try {
      releases = JSON.parse(html);
    } catch {
      return [];
    }
    if (!Array.isArray(releases)) return [];
    const hit = pickGithubAsset(
      releases as GithubRelease[],
      "^banana-native-[\\w.-]+\\.apk$",
      true,
    );
    return hit ? [hit.url] : [];
  }
  return [];
}
