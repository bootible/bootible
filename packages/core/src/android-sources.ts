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

/** The newest release's asset matching `pattern`; pre-releases count only when
 *  the project ships its builds as pre-releases. */
export function pickGithubAsset(
  releases: readonly GithubRelease[],
  pattern: string,
  allowPrerelease = false,
): { tag: string; name: string; url: string } | null {
  const re = new RegExp(pattern);
  for (const r of releases) {
    if (r.draft || (r.prerelease && !allowPrerelease)) continue;
    const asset = r.assets.find((a) => re.test(a.name));
    if (asset) return { tag: r.tag_name, name: asset.name, url: asset.browser_download_url };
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
];

/**
 * Candidate APK URLs from a vendor's download page, newest first (the newest
 * listing can exist before its Android build does, so the caller tries each).
 * Returns [] for a page bootible doesn't know how to read.
 */
export function vendorApkCandidates(page: string, html: string): string[] {
  const host = new URL(page).host;
  if (host === "buildbot.libretro.com") {
    // /stable/<version>/android/RetroArch_aarch64.apk (the 64-bit ARM build).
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
      .map((v) => `https://buildbot.libretro.com/stable/${v}/android/RetroArch_aarch64.apk`);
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
  return [];
}
