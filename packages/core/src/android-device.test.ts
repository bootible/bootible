import { describe, expect, it } from "vitest";
import {
  ANDROID_PROBES,
  type AndroidFacts,
  identifyAndroidDevice,
  parseAdbDevices,
  parseAndroidFacts,
  parseGetprop,
  parsePackages,
  parsePhysicalSize,
  parseWmSize,
} from "./android-device";
import type { DeviceEntry } from "./registry";

const thor: DeviceEntry = {
  id: "ayn-thor",
  name: "AYN Thor",
  provisioning_models: ["android-host"],
  os: "android",
  adb_detect: { models: ["AYN Thor", "Thor"], vendor: "ayn", resolutions: ["1920x1080"] },
};

const GETPROP = `[ro.product.model]: [AYN Thor]
[ro.product.manufacturer]: [AYN]
[ro.build.version.release]: [13]
[ro.build.version.sdk]: [33]
[ro.board.platform]: [kalama]
[ro.soc.model]: []
`;

function facts(over: Partial<AndroidFacts> = {}): AndroidFacts {
  return {
    serial: "abc",
    deviceId: "abc",
    model: "AYN Thor",
    manufacturer: "AYN",
    androidVersion: "13",
    sdk: 33,
    soc: "kalama",
    abis: ["arm64-v8a"],
    resolution: "1080x1920",
    packages: ["com.odin.settings"],
    vendor: "ayn",
    settings: {},
    ...over,
  };
}

describe("probe output parsing", () => {
  it("reads getprop lines, including empty values", () => {
    expect(parseGetprop(GETPROP)).toMatchObject({
      "ro.product.model": "AYN Thor",
      "ro.soc.model": "",
    });
  });

  it("reads pm list packages", () => {
    expect(parsePackages("package:com.odin.settings\r\npackage:org.ppsspp.ppsspp\n")).toEqual([
      "com.odin.settings",
      "org.ppsspp.ppsspp",
    ]);
  });

  it("prefers wm size's override over the physical size", () => {
    expect(parseWmSize("Physical size: 1080x1920\n")).toBe("1080x1920");
    expect(parseWmSize("Physical size: 1080x1920\nOverride size: 720x1280\n")).toBe("720x1280");
  });

  it("reads the physical size and ignores an override", () => {
    expect(parsePhysicalSize("Physical size: 1080x1920\nOverride size: 720x1280\n")).toBe(
      "1080x1920",
    );
    expect(parsePhysicalSize("")).toBeUndefined();
  });

  it("builds facts: vendor from its settings app, chip from the board when soc is empty, unset settings as null", () => {
    const f = parseAndroidFacts("abc", {
      getprop: GETPROP,
      packages: "package:com.odin.settings\n",
      size: "Physical size: 1080x1920",
      "global/settings_enable_monitor_phantom_procs": "null\n",
      "system/temp_abxy_layout_mode": "1\n",
    });
    expect(f).toMatchObject({
      model: "AYN Thor",
      sdk: 33,
      soc: "kalama",
      vendor: "ayn",
      resolution: "1080x1920",
    });
    expect(f.settings).toEqual({
      "global/settings_enable_monitor_phantom_procs": null,
      "system/temp_abxy_layout_mode": "1",
    });
  });

  it("reads the processor types the device runs, falling back to the single abi prop", () => {
    const list = parseAndroidFacts("abc", {
      getprop: `${GETPROP}[ro.product.cpu.abilist]: [armeabi-v7a,armeabi]
`,
    });
    expect(list.abis).toEqual(["armeabi-v7a", "armeabi"]);
    const single = parseAndroidFacts("abc", {
      getprop: `${GETPROP}[ro.product.cpu.abi]: [armeabi-v7a]
`,
    });
    expect(single.abis).toEqual(["armeabi-v7a"]);
    expect(parseAndroidFacts("abc", { getprop: GETPROP }).abis).toEqual([]);
  });

  it("only probes with read commands", () => {
    for (const cmd of Object.values(ANDROID_PROBES)) {
      expect(cmd).toMatch(
        /^(getprop|pm list packages|wm size|settings get |grep -l |ls -d |cat |dumpsys account )/,
      );
      expect(cmd).not.toMatch(/[^2]>|\b(sed|rm|mv|cp|tee)\b/);
    }
  });

  it("reads whether the device is signed in to Google, and nothing of whose account it is", () => {
    const read = (googleAccount?: string) =>
      parseAndroidFacts("abc", { getprop: GETPROP, googleAccount }).googleAccount;
    expect(read("Accounts: 2\ntype=com.google\n")).toBe(true);
    expect(read("Accounts: 1\n")).toBe(false);
    expect(read("Accounts: 0\n")).toBe(false);
    // Another person on the device with none, and the owner with one.
    expect(read("Accounts: 1\ntype=com.google\nAccounts: 0\n")).toBe(true);
    // The device listed nothing, or the probe didn't run: not known.
    expect(read("")).toBeUndefined();
    expect(read()).toBeUndefined();
    // The probe keeps the count and the kind of each account, and drops the rest.
    expect(ANDROID_PROBES.googleAccount).toContain("grep -E -o 'Accounts: [0-9]+|type=com");
  });

  it("reads the mark of the list Obtainium was given", () => {
    const read = (obtainium?: string) =>
      parseAndroidFacts("abc", { getprop: GETPROP, obtainium }).obtainiumMarker;
    expect(read("2-0a1b2c3d\n")).toBe("2-0a1b2c3d");
    expect(read("")).toBe("");
    // The probe didn't run: not known, which is not the same as no mark.
    expect(read()).toBeUndefined();
  });

  it("reads Azahar's settings files, their layout and their second display", () => {
    const found = parseAndroidFacts("abc", {
      getprop: GETPROP,
      azahar: `/sdcard/Azahar/config/config.ini:layout_option = 1
/sdcard/Azahar/config/config.ini:secondary_display_layout = 4
/storage/4A07-84D5/My 3DS/config/config.ini:layout_option =
/storage/4A07-84D5/My 3DS/config/config.ini:secondary_display_layout=1
/sdcard/Old/config/config.ini:secondary_display_layout = 4
`,
    });
    // A file with no layout line has nothing to set, so it is not listed.
    expect(found.azaharConfigs).toEqual([
      { path: "/sdcard/Azahar/config/config.ini", layout: "1", second: "4" },
      { path: "/storage/4A07-84D5/My 3DS/config/config.ini", layout: "", second: "1" },
    ]);
    expect(parseAndroidFacts("abc", { getprop: GETPROP, azahar: "" }).azaharConfigs).toEqual([]);
    expect(parseAndroidFacts("abc", { getprop: GETPROP }).azaharConfigs).toBeUndefined();
  });

  it("reads whether Cocoon has a themes folder and what bootible's theme holds", () => {
    const read = (cocoon?: string) => parseAndroidFacts("abc", { getprop: GETPROP, cocoon }).cocoon;
    expect(read("/sdcard/Cocoon/themes\ntop=1a2b3c bottom=-\n")).toEqual({
      themes: true,
      marker: "top=1a2b3c bottom=-",
    });
    expect(read("/sdcard/Cocoon/themes\n")).toEqual({ themes: true, marker: "" });
    expect(read("")).toEqual({ themes: false, marker: "" });
    expect(read()).toBeUndefined();
  });

  it("reads which backgrounds are in Pictures/wallpapers and bootible's mark for them", () => {
    const read = (wallpapers?: string) =>
      parseAndroidFacts("abc", { getprop: GETPROP, wallpapers }).wallpapers;
    expect(read("top=1a2b3c bottom=-\ntop.png\nholiday.jpg\n")).toEqual({
      marker: "top=1a2b3c bottom=-",
      files: ["top.png", "holiday.jpg"],
    });
    expect(read("")).toEqual({ marker: "", files: [] });
    expect(read()).toBeUndefined();
  });
});

describe("parseAdbDevices", () => {
  it("lists USB and wireless devices with their state and model", () => {
    const out = `List of devices attached
R5CT1234      device usb:1-1 product:thor model:AYN_Thor device:thor transport_id:1
192.168.1.20:41235 unauthorized transport_id:2
adb-XYZ._adb-tls-connect._tcp device product:p model:Pixel_7 device:panther transport_id:3

`;
    expect(parseAdbDevices(out)).toEqual([
      { serial: "R5CT1234", state: "device", model: "AYN Thor", wireless: false },
      { serial: "192.168.1.20:41235", state: "unauthorized", wireless: true },
      {
        serial: "adb-XYZ._adb-tls-connect._tcp",
        state: "device",
        model: "Pixel 7",
        wireless: true,
      },
    ]);
  });
});

describe("identifyAndroidDevice", () => {
  it("identifies a Thor by model and AYN settings app", () => {
    expect(identifyAndroidDevice([thor], facts())?.id).toBe("ayn-thor");
  });

  it("does not match a non-AYN device that reports the same model", () => {
    expect(identifyAndroidDevice([thor], facts({ vendor: undefined, packages: [] }))).toBeNull();
  });

  it("does not match another AYN device", () => {
    expect(identifyAndroidDevice([thor], facts({ model: "AYN Odin2" }))).toBeNull();
  });
});
