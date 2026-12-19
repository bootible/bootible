import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ANDROID_CONFIG, DUAL_SCREEN_APPS } from "./android-config";
import { ANDROID_EXPORT_PATH, androidExport, androidExportText } from "./android-export";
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

  it("is what the Android app has committed (run `npm run export:android`)", () => {
    const committed = readFileSync(`${root}${ANDROID_EXPORT_PATH}`, "utf8").replace(/\r\n/g, "\n");
    expect(committed).toBe(androidExportText(registry));
  });
});
