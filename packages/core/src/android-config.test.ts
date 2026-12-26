import { describe, expect, it } from "vitest";
import {
  CHILD_PROCESS_APPS,
  cocoonPictureId,
  DEFAULT_ANDROID_CONFIG,
  DUAL_SCREEN_APPS,
  DUAL_SCREEN_SELF,
  DUAL_SCREEN_SET,
  dualScreenHelp,
  normalizeAndroidConfig,
} from "./android-config";
import { androidCatalog, catalogApp } from "./catalog";

describe("android config", () => {
  it("defaults to the recommended Android apps, presets on, AYN settings untouched", () => {
    expect(DEFAULT_ANDROID_CONFIG.apps).toContain("obtainium");
    // EmuDeck is the desktop default, but on Android it is the person's own file.
    expect(DEFAULT_ANDROID_CONFIG.apps).not.toContain("emudeck");
    const android = new Set(androidCatalog().map((a) => a.id));
    for (const id of DEFAULT_ANDROID_CONFIG.apps) expect(android.has(id), id).toBe(true);
    expect(DEFAULT_ANDROID_CONFIG.dualScreenPresets).toBe(true);
    expect(DEFAULT_ANDROID_CONFIG.liftChildProcessLimit).toBe(false);
    expect(DEFAULT_ANDROID_CONFIG.ayn).toEqual({
      performance: "unchanged",
      fan: "unchanged",
      controllerStyle: "unchanged",
    });
  });

  it("fills a missing config from the defaults", () => {
    expect(normalizeAndroidConfig(undefined)).toEqual(DEFAULT_ANDROID_CONFIG);
    expect(normalizeAndroidConfig({})).toEqual(DEFAULT_ANDROID_CONFIG);
  });

  it("drops unknown, desktop-only and duplicate app ids", () => {
    const cfg = normalizeAndroidConfig({
      apps: ["azahar", "nope", "powertoys", "azahar", "retrodeck"],
    });
    expect(cfg.apps).toEqual(["azahar"]);
  });

  it("keeps valid AYN settings and resets invalid ones", () => {
    const cfg = normalizeAndroidConfig({
      ayn: { performance: "high", fan: "turbo" as never, controllerStyle: "xbox" },
    });
    expect(cfg.ayn).toEqual({ performance: "high", fan: "unchanged", controllerStyle: "xbox" });
  });

  it("only targets dual-screen presets at emulators with an Android build", () => {
    for (const id of DUAL_SCREEN_APPS) {
      const app = catalogApp(id);
      expect(app?.category, id).toBe("Emulator");
      expect(app?.android, id).toBeDefined();
    }
  });

  it("sorts every dual-screen emulator into set, needs nothing, or not yet", () => {
    for (const id of [...DUAL_SCREEN_SET, ...DUAL_SCREEN_SELF]) {
      expect(DUAL_SCREEN_APPS, id).toContain(id);
    }
    expect(DUAL_SCREEN_SET.filter((id) => DUAL_SCREEN_SELF.includes(id))).toEqual([]);
  });

  it("says what the dual-screen setting does for each emulator, and promises no more", () => {
    const apps = androidCatalog();
    const help = dualScreenHelp(apps);
    expect(help).toBe(
      "Sets Azahar to show the game on the top screen and the touch screen on the bottom. " +
        "Azahar RF and WatermelonDS use both screens without being set. " +
        "bootible doesn't set Cemu and melonDS yet.",
    );
    // Every dual-screen emulator is named once, by its name without the brackets.
    for (const id of DUAL_SCREEN_APPS) {
      const name = catalogApp(id)?.name.replace(/ \(.*\)$/, "") ?? "";
      expect(help.split(new RegExp(`\\b${name}\\b(?! RF)`)).length, id).toBe(2);
    }
  });

  it("leaves out a sentence that has no emulator, and one the catalog lacks", () => {
    expect(dualScreenHelp([])).toBe("");
    expect(dualScreenHelp([{ id: "azahar", name: "Azahar (3DS)" }])).toBe(
      "Sets Azahar to show the game on the top screen and the touch screen on the bottom.",
    );
    expect(
      dualScreenHelp([
        { id: "melonds", name: "melonDS (Nintendo DS)" },
        { id: "cemu", name: "Cemu (Wii U)" },
      ]),
    ).toBe("bootible doesn't set melonDS and Cemu yet.");
    expect(dualScreenHelp([{ id: "chrome", name: "Chrome" }])).toBe("");
  });

  it("turns auto-rotate off unless a saved choice says otherwise", () => {
    expect(DEFAULT_ANDROID_CONFIG.autoRotate).toBe("off");
    expect(normalizeAndroidConfig({}).autoRotate).toBe("off");
    expect(normalizeAndroidConfig({ autoRotate: "unchanged" }).autoRotate).toBe("unchanged");
    expect(normalizeAndroidConfig({ autoRotate: "on" }).autoRotate).toBe("on");
    expect(normalizeAndroidConfig({ autoRotate: true as never }).autoRotate).toBe("off");
  });

  it("keeps a saved child-process choice and defaults a bad one", () => {
    expect(normalizeAndroidConfig({ liftChildProcessLimit: true }).liftChildProcessLimit).toBe(
      true,
    );
    expect(
      normalizeAndroidConfig({ liftChildProcessLimit: "yes" as never }).liftChildProcessLimit,
    ).toBe(false);
  });

  it("only lists Android apps as needing the child-process limit lifted", () => {
    const android = new Set(androidCatalog().map((a) => a.id));
    expect(CHILD_PROCESS_APPS).toContain("droiddeck");
    for (const id of CHILD_PROCESS_APPS) expect(android.has(id), id).toBe(true);
  });
});

describe("android config: bring-your-own APK files", () => {
  it("keeps files only for bring-your-own apps, and drops empty ones", () => {
    const cfg = normalizeAndroidConfig({
      apkFiles: { jump: "C:/Jump.apk", obtainium: "C:/o.apk", nope: "C:/x.apk", empty: "" },
    });
    expect(cfg.apkFiles).toEqual({ jump: "C:/Jump.apk" });
  });
});

describe("android config: Cocoon backgrounds", () => {
  it("has none unless a saved choice names a picture for a screen", () => {
    expect(DEFAULT_ANDROID_CONFIG.cocoonBackgrounds).toEqual({ top: "", bottom: "" });
    expect(normalizeAndroidConfig({}).cocoonBackgrounds).toEqual({ top: "", bottom: "" });
    expect(
      normalizeAndroidConfig({ cocoonBackgrounds: { top: "C:/pics/top.png" } as never })
        .cocoonBackgrounds,
    ).toEqual({ top: "C:/pics/top.png", bottom: "" });
    expect(
      normalizeAndroidConfig({ cocoonBackgrounds: { top: 3, bottom: null } as never })
        .cocoonBackgrounds,
    ).toEqual({ top: "", bottom: "" });
  });

  it("names a picture kept in the account by an id made from its contents", () => {
    const sha = "0123456789ABCDEF0123456789abcdef".repeat(2);
    expect(cocoonPictureId(sha)).toBe("cocoon-0123456789abcdef0123456789abcdef");
  });

  it("keeps a kept picture's id only beside that screen's picture", () => {
    const id = cocoonPictureId("ab".repeat(32));
    expect(DEFAULT_ANDROID_CONFIG.cocoonBackgroundFiles).toEqual({ top: "", bottom: "" });
    expect(normalizeAndroidConfig({}).cocoonBackgroundFiles).toEqual({ top: "", bottom: "" });
    expect(
      normalizeAndroidConfig({
        cocoonBackgrounds: { top: "C:/pics/top.png", bottom: "" },
        cocoonBackgroundFiles: { top: id, bottom: id },
      }).cocoonBackgroundFiles,
    ).toEqual({ top: id, bottom: "" });
    expect(
      normalizeAndroidConfig({
        cocoonBackgrounds: { top: "C:/pics/top.png", bottom: "C:/pics/b.png" },
        cocoonBackgroundFiles: { top: "apk-esde", bottom: 7 } as never,
      }).cocoonBackgroundFiles,
    ).toEqual({ top: "", bottom: "" });
  });
});

describe("Obtainium's list in the config", () => {
  it("is on by default, with no extra links", () => {
    expect(DEFAULT_ANDROID_CONFIG.obtainium).toEqual({ seed: true, links: [] });
    expect(normalizeAndroidConfig({}).obtainium).toEqual({ seed: true, links: [] });
  });

  it("keeps the links that name a project, tidied, once each", () => {
    expect(
      normalizeAndroidConfig({
        obtainium: {
          seed: false,
          links: [
            "github.com/owner/one/releases",
            "https://github.com/owner/one",
            "nonsense",
            7,
            "https://gitlab.com/group/two.git",
          ],
        } as never,
      }).obtainium,
    ).toEqual({
      seed: false,
      links: ["https://github.com/owner/one", "https://gitlab.com/group/two"],
    });
  });

  it("falls back to the defaults for values of the wrong kind", () => {
    expect(
      normalizeAndroidConfig({ obtainium: { seed: "yes", links: "x" } as never }).obtainium,
    ).toEqual({ seed: true, links: [] });
  });
});

describe("normalizeAndroidConfig: the person's own Play Store apps", () => {
  it("has none by default, and keeps only real packages from a saved setup", () => {
    expect(normalizeAndroidConfig(undefined).storeApps).toEqual([]);
    expect(
      normalizeAndroidConfig({
        storeApps: [
          { package: "com.chucklefish.stardewvalley", name: "Stardew Valley" },
          { package: "not a package", name: "x" },
        ],
      }).storeApps,
    ).toEqual([{ package: "com.chucklefish.stardewvalley", name: "Stardew Valley" }]);
  });

  it("drops one that bootible lists itself, so the tick in that list is the only say", () => {
    const authy = { package: "com.authy.authy", name: "Twilio Authy Authenticator" };
    const stardew = { package: "com.chucklefish.stardewvalley", name: "Stardew Valley" };
    // Unticked in bootible's list: it must not come back through this one.
    expect(normalizeAndroidConfig({ apps: [], storeApps: [authy, stardew] }).storeApps).toEqual([
      stardew,
    ]);
    // Ticked: the app's own step covers it.
    const ticked = normalizeAndroidConfig({ apps: ["authy"], storeApps: [authy] });
    expect(ticked.apps).toEqual(["authy"]);
    expect(ticked.storeApps).toEqual([]);
    // The Play Store's copy of an app bootible installs from elsewhere counts too.
    expect(
      normalizeAndroidConfig({
        storeApps: [{ package: "org.telegram.messenger", name: "Telegram" }],
      }).storeApps,
    ).toEqual([]);
  });
});

describe("normalizeAndroidConfig: an app that adds to another", () => {
  it("keeps ES-DE Companion with ES-DE, and drops it without", () => {
    expect(normalizeAndroidConfig({ apps: ["esde-companion", "esde"] }).apps).toEqual([
      "esde-companion",
      "esde",
    ]);
    expect(normalizeAndroidConfig({ apps: ["esde-companion", "cocoon"] }).apps).toEqual(["cocoon"]);
  });
});

describe("Obtainium's tokens and proxy in a config", () => {
  it("are left out unless they are set, so a saved profile reads as it did", () => {
    expect(Object.keys(normalizeAndroidConfig({}).obtainium)).toEqual(["seed", "links"]);
  });

  it("are kept when they can be used and dropped when they can't", () => {
    const { obtainium } = normalizeAndroidConfig({
      obtainium: {
        seed: true,
        links: [],
        githubToken: " ghp_example ",
        gitlabToken: "",
        githubProxy: "https://gh-proxy.com/",
      },
    });
    expect(obtainium).toEqual({
      seed: true,
      links: [],
      githubToken: "ghp_example",
      githubProxy: "gh-proxy.com",
    });
  });
});
