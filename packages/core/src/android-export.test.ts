import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CHILD_PROCESS_APPS, DEFAULT_ANDROID_CONFIG, DUAL_SCREEN_APPS } from "./android-config";
import {
  ANDROID_EXPORT_PATH,
  androidExport,
  androidExportText,
  OBTAINIUM_FIXTURE_PATH,
  obtainiumFixture,
  obtainiumFixtureText,
  PROFILES_FIXTURE_PATH,
  profilesFixture,
  profilesFixtureText,
} from "./android-export";
import { androidCatalog } from "./catalog";
import { loadRegistry } from "./registry";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const schema = JSON.parse(readFileSync(`${root}schemas/device.schema.json`, "utf8"));
const registry = loadRegistry(`${root}registry/devices`, schema);

describe("androidExport", () => {
  const out = androidExport(registry);
  const apps = out.groups.flatMap((g) => g.apps);

  it("carries every Android app once, in its group", () => {
    expect(apps.map((a) => a.id).sort()).toEqual(
      androidCatalog()
        .map((a) => a.id)
        .sort(),
    );
  });

  it("marks the dual-screen apps and the default selection", () => {
    expect(apps.filter((a) => a.dualScreen).map((a) => a.id)).toEqual(
      expect.arrayContaining(
        DUAL_SCREEN_APPS.filter((id) => androidCatalog().some((a) => a.id === id)),
      ),
    );
    expect(out.defaultApps).toEqual(DEFAULT_ANDROID_CONFIG.apps);
    // The app on the device ticks what is recommended: never a file the person brings.
    expect(apps.filter((a) => a.recommended && a.android.source.kind === "byo")).toEqual([]);
  });

  it("names the Thor with its ADB model aliases and vendor", () => {
    const thor = out.devices.find((d) => d.id === "ayn-thor");
    expect(thor?.adbDetect.models).toContain("AYN Thor");
    expect(thor?.adbDetect.vendor).toBe("ayn");
    expect(out.vendors.ayn?.settingsPackage).toBe("com.odin.settings");
  });

  it("carries the device settings' choices by the PC app's names", () => {
    expect(out.settings.performance.map((o) => o.id)).toEqual([
      "unchanged",
      "standard",
      "medium",
      "high",
    ]);
    expect(out.settings.fan.find((o) => o.id === "sports")?.label).toBe("Sport");
    expect(out.settings.controllerStyle[0]).toEqual({ id: "unchanged", label: "Leave as is" });
    expect(out.settings.autoRotate.map((o) => o.id)).toEqual(["unchanged", "off", "on"]);
  });

  it("says what the dual-screen setting does, in the PC app's words", () => {
    expect(out.settings.dualScreenHelp).toBe(
      "Sets Azahar to show the game on the top screen and the touch screen on the bottom. " +
        "Azahar RF and WatermelonDS use both screens without being set. " +
        "bootible doesn't set Cemu and melonDS yet.",
    );
  });

  it("leaves the dual-screen layouts off what only a PC does: the handheld sets them", () => {
    const azahar = profilesFixture().filter((p) => p.apps.includes("azahar"));
    expect(azahar.length).toBeGreaterThan(0);
    for (const p of profilesFixture()) {
      expect(p.needsPc.filter((label) => label.startsWith("Use both screens"))).toEqual([]);
    }
  });

  it("is what the Android app has committed (run `npm run export:android`)", () => {
    const committed = readFileSync(`${root}${ANDROID_EXPORT_PATH}`, "utf8").replace(/\r\n/g, "\n");
    expect(committed).toBe(androidExportText(registry));
  });

  it("gives each app Obtainium follows its address, and Obtainium's own words", () => {
    const followed = (id: string) => apps.find((a) => a.id === id)?.obtainium;
    expect(followed("obtainium")).toEqual({
      url: "https://github.com/ImranR98/Obtainium",
      author: "ImranR98",
      additionalSettings: JSON.stringify({ apkFilterRegEx: "^app-{abi}-release\\.apk$" }),
    });
    // The Play Store, F-Droid and a maker's own page are not Obtainium's to follow.
    expect(followed("chrome")).toBeUndefined();
    expect(followed("fdroid")).toBeUndefined();
    expect(out.obtainium.app).toBe("obtainium");
    expect(apps.find((a) => a.id === out.obtainium.app)?.android.package).toBe(
      out.obtainium.package,
    );
    expect(out.obtainium.label).toBe("Manage all GitHub and GitLab apps with Obtainium");
  });
});

describe("profilesFixture", () => {
  it("is what the Android app's tests have committed (run `npm run export:android`)", () => {
    const committed = readFileSync(`${root}${PROFILES_FIXTURE_PATH}`, "utf8").replace(
      /\r\n/g,
      "\n",
    );
    expect(committed).toBe(profilesFixtureText());
  });

  it("has a profile that uses every step only the PC does", () => {
    const [everything] = profilesFixture();
    expect(everything?.needsPc).toEqual([
      "Turn off the child-process limit",
      "Turn on auto-rotate",
      "Set the Nintendo button layout",
      "Set the performance mode",
      "Set the fan mode",
      "Put your backgrounds in Pictures/wallpapers",
      "Add your backgrounds to Cocoon",
      "Point ES-DE at the emulators EmuDeck installed",
    ]);
    expect(everything?.missing).toEqual(["an-app-from-a-newer-bootible"]);
    expect(everything?.storeApps.map((a) => a.package)).toEqual([
      "com.example.game",
      "org.example.tool",
    ]);
  });

  it("has a profile with nothing for a PC to do, and one whose values are the wrong kind", () => {
    const cases = profilesFixture();
    expect(cases.some((c) => c.needsPc.length === 0)).toBe(true);
    const broken = cases.find((c) => c.what === "values of the wrong kind");
    expect(broken?.apps).toEqual(DEFAULT_ANDROID_CONFIG.apps);
  });
});

describe("androidExport, for saved profiles", () => {
  const out = androidExport(registry);

  it("names the devices that are not Android handhelds", () => {
    expect(out.otherDevices.map((d) => d.id)).toEqual(["rog-ally", "steamdeck"]);
    expect(out.otherDevices.every((d) => d.name.length > 0)).toBe(true);
    expect(out.devices.some((d) => out.otherDevices.some((o) => o.id === d.id))).toBe(false);
  });

  it("lists the apps that need the child-process limit off", () => {
    expect(out.childProcessApps).toEqual([...CHILD_PROCESS_APPS]);
  });
});

describe("obtainiumFixture", () => {
  it("is what the Android app's tests have committed (run `npm run export:android`)", () => {
    const committed = readFileSync(`${root}${OBTAINIUM_FIXTURE_PATH}`, "utf8").replace(
      /\r\n/g,
      "\n",
    );
    expect(committed).toBe(obtainiumFixtureText());
  });

  it("covers a device on each processor type, and one that is not known", () => {
    const cases = obtainiumFixture();
    expect(cases.map((c) => c.abis[0])).toEqual([
      "arm64-v8a",
      "arm64-v8a",
      "armeabi-v7a",
      undefined,
    ]);
    for (const c of cases) {
      expect(c.link.startsWith("obtainium://apps/")).toBe(true);
      // No processor type left unfilled.
      expect(decodeURIComponent(c.link)).not.toContain("{abi}");
    }
  });
});
