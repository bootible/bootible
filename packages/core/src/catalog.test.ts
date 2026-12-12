import { describe, expect, it } from "vitest";
import { androidCatalog, CATALOG, catalogApp, deckCatalog, windowsCatalog } from "./catalog";

describe("CATALOG", () => {
  it("has unique ids", () => {
    const ids = CATALOG.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every entry installs somehow (winget, flatpak, module, android, a GitHub release or the maker's site)", () => {
    for (const a of CATALOG) {
      expect(
        Boolean(
          a.winget || a.flatpak || a.module || a.android || a.githubRelease || a.makerDownload,
        ),
        `${a.id} has no install method`,
      ).toBe(true);
    }
  });

  it("derives an Android view from the android install method only", () => {
    const android = new Set(androidCatalog().map((a) => a.id));
    // Android-only
    expect(android.has("obtainium")).toBe(true);
    expect(windowsCatalog().some((a) => a.id === "obtainium")).toBe(false);
    expect(deckCatalog().some((a) => a.id === "obtainium")).toBe(false);
    // Shared apps gain an Android build alongside their desktop ones
    expect(android.has("moonlight")).toBe(true);
    // A module (EmuDeck) is a desktop install, never pushed over ADB
    expect(android.has("emudeck")).toBe(false);
    // Desktop-only apps stay off Android
    expect(android.has("powertoys")).toBe(false);
  });

  it("every Android install names a package and a usable source", () => {
    const packages = new Set<string>();
    for (const a of CATALOG) {
      if (!a.android) continue;
      const { package: pkg, source } = a.android;
      expect(pkg, `${a.id} package`).toMatch(/^[a-zA-Z][\w]*(\.[a-zA-Z_][\w]*)+$/);
      expect(packages.has(pkg), `${a.id} reuses package ${pkg}`).toBe(false);
      packages.add(pkg);
      if (a.android.abiPackages) {
        // A 64-bit device also lists 32-bit types, so its own build must be listed.
        expect(a.android.abiPackages["arm64-v8a"], `${a.id} 64-bit build`).toBe(pkg);
        for (const p of Object.values(a.android.abiPackages)) {
          expect(p, `${a.id} abiPackages`).toMatch(/^[a-zA-Z][\w]*(\.[a-zA-Z_][\w]*)+$/);
        }
      }
      if (source.kind === "github") {
        expect(source.repo, `${a.id} repo`).toMatch(/^[\w.-]+\/[\w.-]+$/);
        expect(() => new RegExp(source.assetPattern), `${a.id} assetPattern`).not.toThrow();
        expect(source.assetPattern, `${a.id} names one processor type`).not.toMatch(
          /arm64-v8a|armeabi|x86_64/,
        );
        expect(source.assetPattern, `${a.id} matches an APK`).toMatch(/apk\$$/);
      }
      if (source.kind === "vendor") {
        expect(source.page, `${a.id} page`).toMatch(/^https:\/\//);
      }
    }
  });

  it("derives a Windows view (winget/module) and a Deck view (flatpak/module)", () => {
    const win = new Set(windowsCatalog().map((a) => a.id));
    const deck = new Set(deckCatalog().map((a) => a.id));
    // Windows-only
    expect(win.has("powertoys")).toBe(true);
    expect(deck.has("powertoys")).toBe(false);
    // Deck-only
    expect(deck.has("retrodeck")).toBe(true);
    expect(win.has("retrodeck")).toBe(false);
    expect(deck.has("heroic")).toBe(true);
    expect(win.has("heroic")).toBe(false);
    // module apps (EmuDeck) appear on both
    expect(win.has("emudeck")).toBe(true);
    expect(deck.has("emudeck")).toBe(true);
  });

  it("closes the parity gaps the design called out", () => {
    // Chrome replaces Chromium, on both platforms; Opera on both
    expect(catalogApp("chromium")).toBeUndefined();
    for (const id of ["chrome", "opera"]) {
      const a = catalogApp(id);
      expect(a?.winget, `${id} winget`).toBeTruthy();
      expect(a?.flatpak, `${id} flatpak`).toBeTruthy();
    }
    // Plex + Jellyfin now on Windows too
    expect(catalogApp("plex")?.winget).toBeTruthy();
    expect(catalogApp("jellyfin")?.winget).toBeTruthy();
    // Individual emulators reach the Deck (flatpak)
    for (const id of ["retroarch", "dolphin", "pcsx2", "ppsspp", "duckstation"]) {
      expect(catalogApp(id)?.flatpak, `${id} flatpak`).toBeTruthy();
    }
  });
});

describe("Android release file patterns", () => {
  // Real file names from each project's GitHub releases, read December 2026.
  const released: [string, string[]][] = [
    ["pulse", ["PULSE-v2.0.4.apk"]],
    ["wayfinder", ["wayfinder-1.5.apk"]],
    ["thorvolumelink", ["ThorVolumeLink-v0.2.4-standard.apk"]],
    ["thortune", ["ThorTune_1.1.2_release.apk"]],
    ["odintools", ["OdinTools-1.3.1.apk"]],
    ["mimir", ["Mimir.v1.4.1.apk"]],
    ["clustertune", ["ClusterTune-v1.5.0.apk"]],
    ["cocoon", ["cocoon-beta-3-13.apk", "cocoon-312.apk", "cocon-311.apk"]],
    ["argosy", ["argosy-v3.5.0.apk"]],
  ];

  for (const [id, files] of released) {
    it(`${id} matches its release file`, () => {
      const source = catalogApp(id)?.android?.source;
      expect(source?.kind, `${id} source`).toBe("github");
      const pattern = new RegExp(source?.kind === "github" ? source.assetPattern : "^$");
      for (const f of files) expect(f, `${id}`).toMatch(pattern);
    });
  }

  it("skips the files beside the one bootible installs", () => {
    const pattern = (id: string) => {
      const source = catalogApp(id)?.android?.source;
      return new RegExp(source?.kind === "github" ? source.assetPattern : "^$");
    };
    // The Lite build is a different app; the per-processor Argosy builds are not needed.
    expect("ThorVolumeLink-v0.2.4-lite.apk").not.toMatch(pattern("thorvolumelink"));
    expect("SHA256SUMS.txt").not.toMatch(pattern("thorvolumelink"));
    expect("argosy-v3.5.0-arm64.apk").not.toMatch(pattern("argosy"));
    expect("ClusterTune-v1.5.0.apk.sha256").not.toMatch(pattern("clustertune"));
  });
});
