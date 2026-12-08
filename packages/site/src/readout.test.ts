import { ANDROID_VENDORS } from "@bootible/core/android-device";
import { describe, expect, it } from "vitest";
import { buildReadOut, knownName, type Outputs, recognise, sightingFor } from "./readout";

const getprop = [
  "[ro.product.manufacturer]: [AYN]",
  "[ro.product.model]: [AYN Thor]",
  "[ro.product.device]: [thor]",
  "[ro.product.brand]: [AYN]",
  "[ro.product.name]: [thor_global]",
  "[ro.build.version.release]: [13]",
  "[ro.build.version.sdk]: [33]",
  "[ro.soc.model]: [SM8550]",
  "[ro.board.platform]: [kalama]",
  "[ro.product.cpu.abilist]: [arm64-v8a,armeabi-v7a]",
  "[ro.build.display.id]: [Thor-1.0.0.377]",
  "[ro.build.version.incremental]: [20260208]",
  "[ro.serialno]: [AB12CD34EF]",
  "[ro.boot.serialno]: [AB12CD34EF]",
  "[sys.usb.config.extra]: [dev-AB12CD34EF-adb]",
  "[persist.vendor.bt.address]: [22:22:AA:BB:CC:DD]",
].join("\n");

const outputs: Outputs = {
  getprop,
  packages: "package:com.odin.settings\npackage:com.android.chrome\n",
  size: "Physical size: 1080x1920\nOverride size: 720x1280\n",
  displays: 'DisplayDeviceInfo{"Built-in": uniqueId="local:1", macAddress 22:22:AA:BB:CC:DD}',
  secure: "android_id=9f8e7d6c5b4a3210\nbluetooth_name=Living room Thor\nscreensaver_enabled=1\n",
  global: "device_name=Thor-AB12CD34EF\nadb_enabled=1\n",
  system: "screen_brightness=120\n",
};

const registry = [
  {
    id: "ayn-thor",
    name: "AYN Thor",
    adb_detect: { models: ["AYN Thor", "Thor"], vendor: "ayn", resolutions: ["1920x1080"] },
  },
];

describe("buildReadOut", () => {
  it("reads the facts off the command output", () => {
    const ayn = ANDROID_VENDORS.ayn;
    expect(ayn?.name).toEqual(expect.any(String));
    expect(buildReadOut(outputs)).toEqual({
      make: "AYN",
      model: "AYN Thor",
      device: "thor",
      brand: "AYN",
      productName: "thor_global",
      androidVersion: "13",
      sdk: 33,
      soc: "SM8550",
      platform: "kalama",
      abis: ["arm64-v8a", "armeabi-v7a"],
      firmware: "Thor-1.0.0.377 (20260208)",
      vendorApp: ayn?.name,
      screens: ["1080x1920"],
      serial: "AB12CD34EF",
    });
  });

  it("returns empty values and does not throw when nothing was read", () => {
    expect(buildReadOut({})).toEqual({
      make: "",
      model: "",
      device: "",
      brand: "",
      productName: "",
      androidVersion: "",
      sdk: 0,
      soc: "",
      platform: "",
      abis: [],
      firmware: "",
      screens: [],
      serial: "",
    });
  });

  it("shows the firmware build alone when there is no incremental", () => {
    const readOut = buildReadOut({ getprop: "[ro.build.display.id]: [Thor-1.0.0.377]" });
    expect(readOut.firmware).toBe("Thor-1.0.0.377");
  });

  it("falls back to ro.boot.serialno for the serial", () => {
    const readOut = buildReadOut({ getprop: "[ro.boot.serialno]: [ZX98YW76VU]" });
    expect(readOut.serial).toBe("ZX98YW76VU");
  });

  it("prefers ro.serialno over ro.boot.serialno", () => {
    const readOut = buildReadOut({
      getprop: "[ro.serialno]: [AB12CD34EF]\n[ro.boot.serialno]: [ZX98YW76VU]",
    });
    expect(readOut.serial).toBe("AB12CD34EF");
  });
});

describe("recognise", () => {
  it("finds the registry device", () => {
    expect(recognise(registry, outputs)).toEqual({ id: "ayn-thor", name: "AYN Thor" });
  });

  it("does not match when the vendor app is missing", () => {
    expect(recognise(registry, { ...outputs, packages: "" })).toBeNull();
  });
});

describe("knownName", () => {
  const nova = [
    "[ro.product.manufacturer]: [Moorechip]",
    "[ro.product.model]: [Retroid Pocket Nova]",
    "[ro.product.device]: [kalama]",
  ].join("\n");

  it("names a handheld bootible knows but does not set up", () => {
    expect(knownName({ getprop: nova })).toBe("Retroid Pocket Nova");
  });

  it("returns null for a device it has never heard of", () => {
    expect(knownName(outputs)).toBeNull();
    expect(knownName({})).toBeNull();
  });
});

describe("sightingFor", () => {
  it("builds the sighting with the screen size and without the serial", () => {
    const result = sightingFor(outputs);
    expect(result).toEqual({
      ok: true,
      sighting: {
        make: "AYN",
        model: "AYN Thor",
        device: "thor",
        soc: "SM8550",
        platform: "kalama",
        screens: ["1080x1920"],
      },
    });
    expect(JSON.stringify(result)).not.toContain("AB12CD34EF");
  });

  it("fails naming the device when ro.product.device is missing", () => {
    const without = getprop
      .split("\n")
      .filter((l) => !l.startsWith("[ro.product.device]"))
      .join("\n");
    expect(sightingFor({ ...outputs, getprop: without })).toEqual({
      ok: false,
      error: expect.stringContaining("device"),
    });
  });
});
