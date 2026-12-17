/**
 * Resolve an Android app's source to the APK URL to download: the network half
 * of core's android-sources.ts. No Electron imports, so a script can check every
 * catalog source live.
 */
import {
  type AndroidSource,
  fdroidApkUrl,
  type GithubRelease,
  parseGithubAssetLinks,
  parseGithubFeedTags,
  pickGithubAsset,
  vendorApkCandidates,
} from "@bootible/core";

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": "bootible" } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.text();
}

async function reachable(url: string): Promise<boolean> {
  const res = await fetch(url, { method: "HEAD", headers: { "User-Agent": "bootible" } }).catch(
    () => null,
  );
  return !!res?.ok;
}

/** The newest matching asset: GitHub's API first, its release pages when the API
 *  refuses (60 unauthenticated calls an hour, shared by the whole network). */
async function githubApk(
  repo: string,
  pattern: string,
  prerelease: boolean,
  tagPattern: string | undefined,
  abis: readonly string[],
): Promise<string> {
  const api = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=20`, {
    headers: { "User-Agent": "bootible", Accept: "application/vnd.github+json" },
  }).catch(() => null);
  if (api?.ok) {
    const hit = pickGithubAsset((await api.json()) as GithubRelease[], pattern, prerelease, abis);
    if (hit) return hit.url;
    throw new Error(`No release asset of ${repo} matches ${pattern}`);
  }
  const tags =
    prerelease || tagPattern
      ? parseGithubFeedTags(await fetchText(`https://github.com/${repo}/releases.atom`))
          .filter((tag) => !tagPattern || new RegExp(tagPattern).test(tag))
          .slice(0, 3)
      : (
          await fetch(`https://github.com/${repo}/releases/latest`, {
            headers: { "User-Agent": "bootible" },
          })
        ).url
          .split("/tag/")
          .slice(1);
  if (!tags.length) throw new Error(`Couldn't read ${repo}'s latest release`);
  for (const tag of tags) {
    const assets = parseGithubAssetLinks(
      await fetchText(`https://github.com/${repo}/releases/expanded_assets/${tag}`),
    );
    const release: GithubRelease = {
      tag_name: tag,
      assets: assets.map((a) => ({ name: a.name, browser_download_url: a.url })),
    };
    const hit = pickGithubAsset([release], pattern, true, abis);
    if (hit) return hit.url;
  }
  throw new Error(`No asset of ${repo} ${tags[0]} matches ${pattern}`);
}

/** The APK URL for a source. `abis`: the device's processor types, preferred
 *  first, for a project that ships one build per type. */
export async function resolveApk(
  pkg: string,
  source: AndroidSource,
  abis: readonly string[] = [],
): Promise<string> {
  switch (source.kind) {
    case "github":
      return githubApk(
        source.repo,
        source.assetPattern,
        !!source.prerelease,
        source.tagPattern,
        abis,
      );
    case "fdroid": {
      const url = fdroidApkUrl(
        pkg,
        JSON.parse(await fetchText(`https://f-droid.org/api/v1/packages/${pkg}`)),
      );
      if (!url) throw new Error(`F-Droid has no build of ${pkg}`);
      return url;
    }
    case "vendor": {
      const page = await fetchText(source.page);
      for (const url of vendorApkCandidates(source.page, page, pkg, abis)) {
        if (await reachable(url)) return url;
      }
      throw new Error(`No APK found on ${source.page}`);
    }
    case "url":
      if (await reachable(source.url)) return source.url;
      throw new Error(`${source.url} isn't answering`);
    case "play":
      throw new Error("Play Store apps install on the device");
    case "byo":
      throw new Error(`Get the APK from ${source.page}, then choose it in bootible`);
  }
}
