import { describe, expect, it } from "vitest";
import {
  assetPatternsFor,
  fdroidApkUrl,
  type GithubRelease,
  parseGithubAssetLinks,
  parseGithubFeedTags,
  pickGithubAsset,
  VENDOR_PAGE_HOSTS,
  vendorApkCandidates,
} from "./android-sources";
import { androidCatalog } from "./catalog";

const releases: GithubRelease[] = [
  {
    tag_name: "v2.0-beta",
    prerelease: true,
    assets: [{ name: "app-2.0.apk", browser_download_url: "https://x/2.0" }],
  },
  { tag_name: "v1.9", assets: [{ name: "notes.txt", browser_download_url: "https://x/n" }] },
  { tag_name: "v1.8", assets: [{ name: "app-1.8.apk", browser_download_url: "https://x/1.8" }] },
];

describe("pickGithubAsset", () => {
  it("takes the newest stable release with a matching asset", () => {
    expect(pickGithubAsset(releases, "^app-[\\d.]+\\.apk$")).toEqual({
      tag: "v1.8",
      name: "app-1.8.apk",
      url: "https://x/1.8",
    });
  });
  it("considers pre-releases when the project ships its builds that way", () => {
    expect(pickGithubAsset(releases, "^app-[\\d.]+\\.apk$", true)?.tag).toBe("v2.0-beta");
  });
  it("returns null when nothing matches", () => {
    expect(pickGithubAsset(releases, "\\.zip$")).toBeNull();
  });

  describe("per-processor builds ({abi} in the pattern)", () => {
    const perAbi: GithubRelease[] = [
      {
        tag_name: "v1.7.5",
        assets: ["arm64-v8a", "armeabi-v7a", "x86_64"].map((abi) => ({
          name: `app-${abi}-release.apk`,
          browser_download_url: `https://x/${abi}`,
        })),
      },
    ];
    const pattern = "^app-{abi}-release\\.apk$";

    it("takes the build for the device's preferred processor type", () => {
      expect(pickGithubAsset(perAbi, pattern, false, ["armeabi-v7a", "armeabi"])?.name).toBe(
        "app-armeabi-v7a-release.apk",
      );
      expect(pickGithubAsset(perAbi, pattern, false, ["x86_64", "arm64-v8a"])?.name).toBe(
        "app-x86_64-release.apk",
      );
    });

    it("takes the 64-bit ARM build when the device is unknown (a preview)", () => {
      expect(pickGithubAsset(perAbi, pattern)?.name).toBe("app-arm64-v8a-release.apk");
    });

    it("falls back to the 64-bit ARM build when none fits, so the device itself decides", () => {
      expect(pickGithubAsset(perAbi, pattern, false, ["mips"])?.name).toBe(
        "app-arm64-v8a-release.apk",
      );
    });

    it("prefers a fitting build in an older release over no fitting build in the newest", () => {
      const mixed: GithubRelease[] = [
        {
          tag_name: "v2",
          assets: [{ name: "app-arm64-v8a-release.apk", browser_download_url: "https://x/v2" }],
        },
        {
          tag_name: "v1",
          assets: [{ name: "app-armeabi-v7a-release.apk", browser_download_url: "https://x/v1" }],
        },
      ];
      expect(pickGithubAsset(mixed, pattern, false, ["armeabi-v7a"])?.tag).toBe("v1");
    });
  });
});

describe("assetPatternsFor", () => {
  it("leaves a pattern with no {abi} alone", () => {
    expect(assetPatternsFor("^a\\.apk$", ["armeabi-v7a"])).toEqual(["^a\\.apk$"]);
  });
  it("tries each device type, then 64-bit ARM, without repeats", () => {
    expect(assetPatternsFor("^a-{abi}\\.apk$", ["arm64-v8a", "armeabi-v7a"])).toEqual([
      "^a-arm64-v8a\\.apk$",
      "^a-armeabi-v7a\\.apk$",
    ]);
  });
});

describe("parseGithubAssetLinks", () => {
  it("reads download links from the expanded assets page", () => {
    const html = `<a href="/o/r/releases/download/v1/app%201.apk">x</a><a href="/o/r/archive/v1.zip">src</a>`;
    expect(parseGithubAssetLinks(html)).toEqual([
      { name: "app 1.apk", url: "https://github.com/o/r/releases/download/v1/app%201.apk" },
    ]);
  });
});

describe("fdroidApkUrl", () => {
  it("builds the repo URL from the suggested version code", () => {
    expect(fdroidApkUrl("org.fdroid.fdroid", { suggestedVersionCode: 2000053 })).toBe(
      "https://f-droid.org/repo/org.fdroid.fdroid_2000053.apk",
    );
    expect(fdroidApkUrl("x", {})).toBeNull();
  });
});

describe("vendorApkCandidates", () => {
  it("lists RetroArch's newest stable versions first, by version not page order", () => {
    const html = `<a href="/stable/1.9.9/">1.9.9</a><a href="/stable/1.22.2/">1.22.2</a><a href="/stable/1.22.1/">1.22.1</a>`;
    expect(vendorApkCandidates("https://buildbot.libretro.com/stable/", html)).toEqual([
      "https://buildbot.libretro.com/stable/1.22.2/android/RetroArch_aarch64.apk",
      "https://buildbot.libretro.com/stable/1.22.1/android/RetroArch_aarch64.apk",
      "https://buildbot.libretro.com/stable/1.9.9/android/RetroArch_aarch64.apk",
    ]);
  });
  it("takes RetroArch's 32-bit build for its 32-bit package", () => {
    const html = `<a href="/stable/1.22.2/">1.22.2</a>`;
    const page = "https://buildbot.libretro.com/stable/";
    expect(vendorApkCandidates(page, html, "com.retroarch.ra32")).toEqual([
      "https://buildbot.libretro.com/stable/1.22.2/android/RetroArch_ra32.apk",
    ]);
    expect(vendorApkCandidates(page, html, "com.retroarch.aarch64")).toEqual([
      "https://buildbot.libretro.com/stable/1.22.2/android/RetroArch_aarch64.apk",
    ]);
  });
  it("lists PPSSPP's APKs without the VR build", () => {
    const html = `href="https://www.ppsspp.org/files/1_20_4/ppsspp.apk" href="https://www.ppsspp.org/files/1_20_4/ppsspp_vr.apk" href="https://www.ppsspp.org/files/1_20_3/ppsspp.apk"`;
    expect(vendorApkCandidates("https://www.ppsspp.org/download/", html)).toEqual([
      "https://www.ppsspp.org/files/1_20_4/ppsspp.apk",
      "https://www.ppsspp.org/files/1_20_3/ppsspp.apk",
    ]);
  });
  it("takes Eden's standard build from its release feed", () => {
    const feed = JSON.stringify({
      tag_name: "v0.2.1",
      assets: [
        { name: "Eden-Android-v0.2.1-legacy.apk", browser_download_url: "https://e/legacy" },
        { name: "Eden-Android-v0.2.1-standard.apk", browser_download_url: "https://e/standard" },
      ],
    });
    expect(vendorApkCandidates("https://stable.eden-emu.dev/latest/release.json", feed)).toEqual([
      "https://e/standard",
    ]);
    expect(
      vendorApkCandidates("https://stable.eden-emu.dev/latest/release.json", "<html>"),
    ).toEqual([]);
  });
  it("takes Banana Native's newest release from Eden's site, a preview included", () => {
    const page =
      "https://git.eden-emu.dev/api/v1/repos/Wick3dPhant0m/BananaNative/releases?limit=10";
    const list = JSON.stringify([
      {
        tag_name: "r0.4.0-preview",
        prerelease: true,
        assets: [
          { name: "banana-native-0.4.0-preview.apk", browser_download_url: "https://b/preview" },
        ],
      },
      {
        tag_name: "v0.3.54",
        prerelease: false,
        assets: [{ name: "banana-native-v0.3.54.apk", browser_download_url: "https://b/old" }],
      },
    ]);
    expect(vendorApkCandidates(page, list)).toEqual(["https://b/preview"]);
    expect(vendorApkCandidates(page, "<html>")).toEqual([]);
    expect(vendorApkCandidates(page, "{}")).toEqual([]);
  });
  it("takes the Android build Decomp Buddy's page links, past the desktop ones", () => {
    const apk =
      "https://github.com/TanookiStudios/decomp-buddy/releases/download/v0.30.4/Decomp.Buddy-Android-0.1.0.apk";
    const html = `<a href="https://github.com/TanookiStudios/decomp-buddy/releases/latest/download/Decomp.Buddy-x86_64.flatpak">Deck</a><a href="${apk}">Android</a>`;
    expect(vendorApkCandidates("https://decompbuddy.com/download", html)).toEqual([apk]);
    expect(vendorApkCandidates("https://decompbuddy.com/download", "<html>")).toEqual([]);
  });
  it("takes PokeDaisy's release from its page, not the beta", () => {
    const html = `<a href="/dl/v1.7.2-beta.3/PokeDaisy-1.7.2-beta.3.apk">Beta</a><a href="/dl/v1.7.1/PokeDaisy-1.7.1.apk">Android</a>`;
    expect(vendorApkCandidates("https://pokedaisy.com/", html)).toEqual([
      "https://pokedaisy.com/dl/v1.7.1/PokeDaisy-1.7.1.apk",
    ]);
    expect(vendorApkCandidates("https://pokedaisy.com/", "<html>")).toEqual([]);
  });
  it("builds Firefox's address from Mozilla's version list, for the device's processor", () => {
    const page = "https://product-details.mozilla.org/1.0/mobile_versions.json";
    const json = JSON.stringify({ alpha_version: "164.0a1", version: "162.0.1" });
    const apk = (abi: string) =>
      `https://ftp.mozilla.org/pub/fenix/releases/162.0.1/android/fenix-162.0.1-android-${abi}/fenix-162.0.1.multi.android-${abi}.apk`;
    expect(vendorApkCandidates(page, json)).toEqual([apk("arm64-v8a")]);
    expect(vendorApkCandidates(page, json, "", ["armeabi-v7a", "armeabi"])).toEqual([
      apk("armeabi-v7a"),
      apk("arm64-v8a"),
    ]);
    expect(vendorApkCandidates(page, JSON.stringify({ version: "../evil" }))).toEqual([]);
    expect(vendorApkCandidates(page, "<html>")).toEqual([]);
  });
  it("takes the address in Signal's feed, only from Signal's own server", () => {
    const page = "https://updates.signal.org/android/latest.json";
    const url =
      "https://updates.signal.org/android/Signal-Android-website-prod-universal-release-8.39.5.apk";
    expect(vendorApkCandidates(page, JSON.stringify({ versionCode: 1, url }))).toEqual([url]);
    expect(vendorApkCandidates(page, JSON.stringify({ url: "https://evil.test/a.apk" }))).toEqual(
      [],
    );
    expect(vendorApkCandidates(page, "null")).toEqual([]);
  });
  it("takes VLC's build for the device's processor from its folder listing", () => {
    const page = "https://get.videolan.org/vlc-android/last/";
    const html = ["arm64-v8a", "armeabi-v7a", "x86", "x86_64"]
      .flatMap((abi) => ["", ".sha256"].map((end) => `VLC-Android-3.7.1-${abi}.apk${end}`))
      .map((file) => `<a href="${file}">${file}</a>`)
      .join("\n");
    const apk = (abi: string) => `${page}VLC-Android-3.7.1-${abi}.apk`;
    expect(vendorApkCandidates(page, html)).toEqual([apk("arm64-v8a")]);
    expect(vendorApkCandidates(page, html, "", ["x86_64", "x86"])).toEqual([
      apk("x86_64"),
      apk("x86"),
      apk("arm64-v8a"),
    ]);
    expect(vendorApkCandidates(page, "<html>")).toEqual([]);
  });
  it("returns nothing for an unknown page", () => {
    expect(vendorApkCandidates("https://example.org/", "x")).toEqual([]);
  });
});

describe("parseGithubFeedTags", () => {
  it("lists the tags newest first, once each", () => {
    const link = (tag: string) =>
      `<link rel="alternate" type="text/html" href="https://github.com/o/r/releases/tag/${tag}"/>`;
    expect(
      parseGithubFeedTags(link("v0.95.0-beta.2") + link("v0.95.0-beta.2") + link("v1%2Bb")),
    ).toEqual(["v0.95.0-beta.2", "v1+b"]);
    expect(parseGithubFeedTags("<feed/>")).toEqual([]);
  });
});

describe("apps the Play Store has and bootible downloads itself", () => {
  it("only the ones with no download of their own are left to the Play Store", () => {
    const play = androidCatalog()
      .filter((a) => a.android?.source.kind === "play")
      .map((a) => a.id);
    expect(play.sort()).toEqual([
      "1password",
      "authy",
      "chatgpt",
      "chrome",
      "claude",
      "cyberghost",
      "discord",
      "duckstation",
      "expressvpn",
      "geforcenow",
      "gemini",
      "google-authenticator",
      "microsoft-authenticator",
      "opera",
      "plex",
      "spotify",
      "surfshark",
      "tunnelbear",
      "xbox",
    ]);
  });
  it("Bitwarden's releases are told from its authenticator's by their tag", () => {
    const source = androidCatalog().find((a) => a.id === "bitwarden")?.android?.source;
    const tags = source?.kind === "github" ? new RegExp(source.tagPattern ?? "^$") : /^$/;
    expect(tags.test("v2026.12.0-bwpm")).toBe(true);
    expect(tags.test("v2026.12.0-bwa")).toBe(false);
  });
});

describe("catalog vendor sources", () => {
  it("every vendor page in the catalog is one bootible can read", () => {
    for (const app of androidCatalog()) {
      const src = app.android?.source;
      if (src?.kind === "vendor") expect(VENDOR_PAGE_HOSTS).toContain(new URL(src.page).host);
    }
  });
});
