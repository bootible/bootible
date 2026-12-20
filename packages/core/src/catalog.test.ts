import { describe, expect, it } from "vitest";
import {
  androidCatalog,
  androidCategory,
  CATALOG,
  catalogApp,
  deckCatalog,
  groupByCategory,
  windowsCatalog,
} from "./catalog";

describe("CATALOG", () => {
  it("has unique ids", () => {
    const ids = CATALOG.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every entry installs somehow (winget, flatpak, module, android, a GitHub release, the maker's site or a web app)", () => {
    for (const a of CATALOG) {
      expect(
        Boolean(
          a.winget ||
            a.flatpak ||
            a.module ||
            a.android ||
            a.githubRelease ||
            a.deckRelease ||
            a.makerDownload ||
            a.webApp,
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
    // EmuDeck has an Android app of its own, which the person brings
    expect(android.has("emudeck")).toBe(true);
    expect(CATALOG.find((a) => a.id === "emudeck")?.android?.source.kind).toBe("byo");
    // A desktop-only manager (RetroDeck) stays off Android
    expect(android.has("retrodeck")).toBe(false);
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

  it("offers the port launchers on Windows, the Deck and Android", () => {
    for (const id of ["quiver", "decompbuddy", "recomplauncher"]) {
      for (const list of [windowsCatalog(), deckCatalog(), androidCatalog()]) {
        expect(
          list.some((a) => a.id === id),
          id,
        ).toBe(true);
      }
    }
  });

  it("offers Amazon Luna where it can be a shortcut: Windows and the Deck", () => {
    expect(windowsCatalog().some((a) => a.id === "luna")).toBe(true);
    expect(deckCatalog().some((a) => a.id === "luna")).toBe(true);
    expect(androidCatalog().some((a) => a.id === "luna")).toBe(false);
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
    ["quiver", ["QuiverLauncher_4.3.0_arm64.apk"]],
    ["recomplauncher", ["RecompLauncher_0.95.0-beta.2_arm64.apk"]],
    ["azahar-rf", ["azahar-rf-333d9c782.apk"]],
    ["nx2arm", ["nx2arm-v0.5.0-alpha01.apk", "nx2arm-v0.4.1-alpha07.apk"]],
    ["switchunative", ["SwitchUNative-1.0.25.apk"]],
    ["xrecomp", ["xrecomp-v0.19.9.apk"]],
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
    // A test build, and the rolling build named by its commit.
    expect("azahar-rf-b4888ba34-rc.apk").not.toMatch(pattern("azahar-rf"));
    expect("xrecomp-71d49150.apk").not.toMatch(pattern("xrecomp"));
  });
});

describe("desktop release file patterns", () => {
  // Real file names from each project's GitHub releases, read December 2026.
  const released: Record<string, { windows: string; deck: string; beside: string[] }> = {
    quiver: {
      windows: "QuiverLauncher_4.3.0_x64-setup.exe",
      deck: "QuiverLauncher_4.3.0_x86_64.flatpak",
      beside: [
        "QuiverLauncher_4.3.0_x64-setup.exe.sig",
        "QuiverLauncher_4.3.0_x86_64.flatpak.sig",
        "QuiverLauncher_4.3.0_amd64.AppImage",
        "QuiverLauncher-win-Portable.zip",
      ],
    },
    decompbuddy: {
      windows: "Decomp.Buddy.Setup.0.38.0.exe",
      deck: "Decomp.Buddy-x86_64.flatpak",
      beside: ["Decomp.Buddy.0.38.0.Portable.exe", "Decomp.Buddy.Setup.0.38.0.exe.blockmap"],
    },
    recomplauncher: {
      windows: "RecompLauncher_0.95.0-beta.2_x64-setup.exe",
      deck: "RecompLauncher_0.95.0-beta.2_amd64.AppImage",
      beside: [
        "RecompLauncher_0.95.0-beta.2_amd64.deb",
        "RecompLauncher_0.95.0-beta.2_aarch64.dmg",
      ],
    },
  };

  for (const [id, files] of Object.entries(released)) {
    it(`${id} matches its installer and its Deck file, and nothing beside them`, () => {
      const windows = new RegExp(catalogApp(id)?.githubRelease?.assetPattern ?? "^$");
      const deck = new RegExp(catalogApp(id)?.deckRelease?.assetPattern ?? "^$");
      expect(files.windows).toMatch(windows);
      expect(files.deck).toMatch(deck);
      for (const other of [...files.beside, files.deck]) expect(other).not.toMatch(windows);
      for (const other of [...files.beside, files.windows]) expect(other).not.toMatch(deck);
    });
  }
});

describe("Android groups: front ends, game launchers and utilities", () => {
  const groupOf = (id: string) => {
    const app = catalogApp(id);
    if (!app) throw new Error(id);
    return androidCategory(app);
  };

  it("lists device front ends apart from the apps that run or install games", () => {
    for (const id of ["cocoon", "consolelauncher", "daijisho", "neostation", "jump", "esde"]) {
      expect(groupOf(id), id).toBe("Frontend");
    }
    for (const id of [
      "gamenative",
      "gamehublite",
      "droiddeck",
      "quiver",
      "decompbuddy",
      "recomplauncher",
    ]) {
      expect(groupOf(id), id).toBe("Launcher");
    }
    for (const id of ["argosy", "mjolnir", "obtainium"]) expect(groupOf(id), id).toBe("Utility");
  });

  it("keeps ES-DE with the emulators on a desktop", () => {
    expect(catalogApp("esde")?.category).toBe("Emulator");
    expect(groupByCategory(androidCatalog(), androidCategory).map((g) => g.meta.label)).toContain(
      "Front ends",
    );
    expect(groupByCategory(windowsCatalog()).map((g) => g.meta.label)).not.toContain("Front ends");
  });

  it("ES-DE Companion adds to ES-DE, and every such app names one in its own group", () => {
    expect(catalogApp("esde-companion")?.android?.under).toBe("esde");
    for (const app of androidCatalog()) {
      const parent = app.android?.under;
      if (!parent) continue;
      const found = androidCatalog().find((a) => a.id === parent);
      expect(found, app.id).toBeTruthy();
      if (found) expect(androidCategory(found), app.id).toBe(androidCategory(app));
    }
  });
});
