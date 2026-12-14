import { describe, expect, it } from "vitest";
import type { AdbDevice } from "../../packages/core/src/android-device.ts";
import type { DeviceEntry } from "../../packages/core/src/registry.ts";
import {
  CAPTURE_COMMANDS,
  type CaptureOutputs,
  chooseDevice,
  compareWithRegistry,
  emulatorPackages,
  formatComparison,
  isEmulator,
  isReadOnly,
  localPathFor,
  ownerOf,
  parseDensity,
  parseFoundFiles,
  parseInputDevices,
  parseScreens,
  parseServices,
  redactCapture,
  redactDisplays,
  redactKeyed,
  settingsFindCommand,
  settingValue,
} from "./thor-capture-lib.ts";

// Fixture output in the shape Android 13 prints. Invented values, not a real Thor.
const getprop = [
  "[ro.product.manufacturer]: [AYN]",
  "[ro.product.model]: [AYN Thor]",
  "[ro.product.device]: [thor]",
  "[ro.build.version.release]: [13]",
  "[ro.build.version.sdk]: [33]",
  "[ro.soc.model]: [SM8550]",
  "[ro.product.cpu.abilist]: [arm64-v8a,armeabi-v7a]",
  "[ro.serialno]: [AB12CD34EF]",
  "[ro.boot.serialno]: [AB12CD34EF]",
  "[persist.vendor.bt.address]: [22:22:AA:BB:CC:DD]",
  "[ro.hardware]: [qcom]",
].join("\n");

const displays = [
  "DISPLAY MANAGER (dumpsys display)",
  "  mOnlyCore=false",
  "Display Devices: size=2",
  '  DisplayDeviceInfo{"Built-in Screen": uniqueId="local:4619827259835644672", 1080 x 1920, modeId 1, defaultModeId 1, density 400, 401.0 x 401.0 dpi, appVsyncOff 0, touch INTERNAL, rotation 0, type INTERNAL, address {port=0}, FLAG_DEFAULT_DISPLAY, FLAG_ROTATES_WITH_CONTENT, FLAG_SECURE}',
  "    mUniqueId=local:4619827259835644672",
  '  DisplayDeviceInfo{"Built-in Screen": uniqueId="local:4619827259835644673", 1080 x 1240, modeId 2, defaultModeId 2, density 320, 320.0 x 320.0 dpi, touch INTERNAL, rotation 0, type INTERNAL, address {port=1}, FLAG_SECURE}',
  "Logical Displays: size=2",
  '  DisplayDeviceInfo{"Built-in Screen": uniqueId="local:4619827259835644672", 1080 x 1920, modeId 1, density 400, type INTERNAL, FLAG_DEFAULT_DISPLAY}',
].join("\n");

const input = [
  "INPUT MANAGER (dumpsys input)",
  "",
  "Input Manager State:",
  "  Interactive: true",
  "Event Hub State:",
  "  BuiltInKeyboardId: -2",
  "  Devices:",
  "    -1: Virtual",
  "      Classes: KEYBOARD | ALPHAKEY",
  "      Path: <virtual>",
  "      Descriptor: a718a782d34bc767f4689c232d64d527998ea7fd",
  "      Location: ",
  "      UniqueId: ",
  "      Identifier: bus=0x0000, vendor=0x0000, product=0x0000, version=0x0000",
  "      KeyLayoutFile: /system/usr/keylayout/Generic.kl",
  "      KeyCharacterMapFile: /system/usr/keychars/Virtual.kcm",
  "    5: AYN Odin Gamepad",
  "      Classes: KEYBOARD | DPAD | GAMEPAD | JOYSTICK",
  "      Path: /dev/input/event5",
  "      Descriptor: 0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c",
  "      UniqueId: 5c7a9e1d3b",
  "      Identifier: bus=0x0019, vendor=0x2020, product=0x3001, version=0x0001",
  "      KeyLayoutFile: /vendor/usr/keylayout/Vendor_2020_Product_3001.kl",
  "      KeyCharacterMapFile: /system/usr/keychars/Generic.kcm",
  "",
  "Input Reader State:",
  "  Device 5: AYN Odin Gamepad",
].join("\n");

const packages = [
  "package:com.odin.settings",
  "package:com.android.chrome",
  "package:com.retroarch.aarch64",
  "package:org.dolphinemu.dolphinemu",
  "package:io.github.lime3ds.android",
  "package:com.example.notes",
].join("\n");

const outputs: CaptureOutputs = {
  getprop,
  wmSize: "Physical size: 1080x1920\n",
  wmDensity: "Physical density: 400\n",
  displays,
  input,
  packages,
  "system/performance_mode": "1\n",
  "system/fan_mode": "4\n",
  "system/fan_speed": "null\n",
  "persist.vendor.debug.mode": "\n",
  services: "0\tpserver: [com.odin.IPServer]\n1\tactivity: [android.app.IActivityManager]\n",
  "system/temp_abxy_layout_mode": "0\n",
  "system/flip_button_layout": "null\n",
  "system/no_create_gamepad_button_layout": "1\n",
  "global/settings_enable_monitor_phantom_procs": "null\n",
  settingsSystem: "screen_brightness=120\nperformance_mode=1\n",
  settingsSecure: "android_id=9f8e7d6c5b4a3210\nbluetooth_name=Living room Thor\n",
  settingsGlobal: "device_name=Thor-AB12CD34EF\nadb_enabled=1\n",
};

const thor = {
  id: "ayn-thor",
  adb_detect: { models: ["AYN Thor", "Thor"], vendor: "ayn", resolutions: ["1920x1080"] },
} as DeviceEntry;

const device = (serial: string, state = "device"): AdbDevice => ({ serial, state, wireless: false });

describe("the commands", () => {
  it("are all read-only", () => {
    for (const command of Object.values(CAPTURE_COMMANDS)) expect(isReadOnly(command), command).toBe(true);
  });

  it("does not let a writing command through", () => {
    for (const command of [
      "settings put system fan_mode 4",
      "setprop persist.vendor.debug.mode 1",
      "pm uninstall com.odin.settings",
      "wm size 720x1280",
      "getprop; reboot",
    ]) {
      expect(isReadOnly(command), command).toBe(false);
    }
  });

  it("include the five read-only commands from the setup research", () => {
    const commands = Object.values(CAPTURE_COMMANDS);
    for (const c of [
      "settings get system performance_mode",
      "settings get system fan_mode",
      "settings get system fan_speed",
      "getprop persist.vendor.debug.mode",
      "service list",
    ]) {
      expect(commands).toContain(c);
    }
  });
});

describe("chooseDevice", () => {
  it("reads the one device attached", () => {
    expect(chooseDevice([device("1a2b3c4d")])).toEqual({ serial: "1a2b3c4d" });
  });

  it("refuses more than one device without --serial", () => {
    const choice = chooseDevice([device("1a2b3c4d"), device("5e6f7a8b")]);
    expect(choice).toEqual({ error: expect.stringContaining("--serial") });
  });

  it("takes the device --serial names among several", () => {
    expect(chooseDevice([device("1a2b3c4d"), device("5e6f7a8b")], "5e6f7a8b")).toEqual({
      serial: "5e6f7a8b",
    });
  });

  it("refuses an emulator unless --serial names it", () => {
    expect(chooseDevice([device("emulator-5554")])).toEqual({
      error: expect.stringContaining("emulator"),
    });
    expect(chooseDevice([device("emulator-5554")], "emulator-5554")).toEqual({
      serial: "emulator-5554",
    });
  });

  it("says when the device has not allowed this PC", () => {
    expect(chooseDevice([device("1a2b3c4d", "unauthorized")])).toEqual({
      error: expect.stringContaining("USB debugging prompt"),
    });
  });

  it("says when nothing is attached, and when --serial names nothing attached", () => {
    expect(chooseDevice([])).toEqual({ error: expect.stringContaining("No device") });
    expect(chooseDevice([device("1a2b3c4d")], "9z")).toEqual({
      error: expect.stringContaining("9z"),
    });
  });

  it("tells an emulator by its properties", () => {
    expect(isEmulator(getprop)).toBe(false);
    expect(isEmulator("[ro.kernel.qemu]: [1]")).toBe(true);
    expect(isEmulator("[ro.hardware]: [ranchu]")).toBe(true);
  });
});

describe("parsing", () => {
  it("finds both screens once each, with size, density and which is the default", () => {
    expect(parseScreens(displays)).toEqual([
      { name: "Built-in Screen", width: 1080, height: 1920, density: 400, type: "INTERNAL", isDefault: true },
      { name: "Built-in Screen", width: 1080, height: 1240, density: 320, type: "INTERNAL", isDefault: false },
    ]);
  });

  it("reads wm density", () => {
    expect(parseDensity("Physical density: 400\nOverride density: 360\n")).toEqual({
      physical: 400,
      override: 360,
    });
  });

  it("lists the input devices and their key layout files", () => {
    const devices = parseInputDevices(input);
    expect(devices.map((d) => d.name)).toEqual(["Virtual", "AYN Odin Gamepad"]);
    expect(devices[1]).toMatchObject({
      classes: "KEYBOARD | DPAD | GAMEPAD | JOYSTICK",
      identifier: "bus=0x0019, vendor=0x2020, product=0x3001, version=0x0001",
      keyLayoutFile: "/vendor/usr/keylayout/Vendor_2020_Product_3001.kl",
    });
  });

  it("reads a missing setting as null", () => {
    expect(settingValue("null\n")).toBeNull();
    expect(settingValue("4\n")).toBe("4");
    expect(settingValue(undefined)).toBeUndefined();
  });

  it("lists services", () => {
    expect(parseServices(outputs.services ?? "")).toEqual({
      pserver: "com.odin.IPServer",
      activity: "android.app.IActivityManager",
    });
  });
});

describe("emulator settings files", () => {
  it("picks emulators by name and by bootible's catalog", () => {
    const installed = ["com.odin.settings", "com.retroarch.aarch64", "com.example.notes", "io.github.lime3ds.android"];
    expect(emulatorPackages(installed, ["io.github.lime3ds.android"])).toEqual([
      "com.retroarch.aarch64",
      "io.github.lime3ds.android",
    ]);
  });

  it("finds settings-shaped files in each emulator's folders and the shared ones", () => {
    const find = settingsFindCommand(["com.retroarch.aarch64"]);
    expect(find).toMatch(/^find /);
    expect(find).toContain("'/sdcard/Android/data/com.retroarch.aarch64'");
    expect(find).toContain("'/sdcard/RetroArch'");
    expect(find).toContain("-name '*.cfg'");
    expect(find).not.toMatch(/-delete|-exec/);
  });

  it("keeps only paths under /sdcard, with no climbing out", () => {
    expect(
      parseFoundFiles(
        "/sdcard/RetroArch/retroarch.cfg\nfind: /sdcard/ES-DE: No such file or directory\n/sdcard/../data/x.xml\n",
      ),
    ).toEqual(["/sdcard/RetroArch/retroarch.cfg"]);
  });

  it("keeps a pulled file under its /sdcard path and knows whose it is", () => {
    const path = "/sdcard/Android/data/org.dolphinemu.dolphinemu/files/Config/Dolphin.ini";
    expect(localPathFor(path)).toBe("Android/data/org.dolphinemu.dolphinemu/files/Config/Dolphin.ini");
    expect(ownerOf(path)).toBe("org.dolphinemu.dolphinemu");
    expect(ownerOf("/sdcard/RetroArch/retroarch.cfg")).toBe("RetroArch");
  });
});

describe("redaction", () => {
  const retroarch = [
    'cheevos_username = "retro_fan_77"',
    'cheevos_password = "hunter2hunter2"',
    'netplay_nickname = "Kitchen Thor"',
    'video_driver = "vulkan"',
  ].join("\n");
  const prefs = [
    "<map>",
    '  <string name="account_email">someone@example.com</string>',
    '  <boolean name="dual_screen" value="true" />',
    '  <string name="device_name" value="Bedroom Thor" />',
    "</map>",
  ].join("\n");
  const json = '{ "login": "retro_fan_77", "layout": "bottom" }';

  const { outputs: out, files } = redactCapture(outputs, {
    "RetroArch/retroarch.cfg": retroarch,
    "Android/data/x/shared_prefs/prefs.xml": prefs,
    "Android/data/y/files/config.json": json,
  });
  const everything = [...Object.values(out), ...Object.values(files)].join("\n");

  it("removes serials, MACs, account, device and owner names everywhere", () => {
    for (const secret of [
      "AB12CD34EF",
      "22:22:AA:BB:CC:DD",
      "9f8e7d6c5b4a3210",
      "Living room Thor",
      "retro_fan_77",
      "hunter2hunter2",
      "Kitchen Thor",
      "someone@example.com",
      "Bedroom Thor",
      "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c",
      "5c7a9e1d3b",
    ]) {
      expect(everything).not.toContain(secret);
    }
  });

  it("keeps the settings that are the point of the capture", () => {
    expect(files["RetroArch/retroarch.cfg"]).toContain('video_driver = "vulkan"');
    expect(files["RetroArch/retroarch.cfg"]).toContain('cheevos_username = "[removed]"');
    expect(files["Android/data/x/shared_prefs/prefs.xml"]).toContain('<boolean name="dual_screen" value="true" />');
    expect(files["Android/data/y/files/config.json"]).toContain('"layout": "bottom"');
    expect(out.getprop).toContain("[ro.product.model]: [AYN Thor]");
    expect(out.input).toContain("KeyLayoutFile: /vendor/usr/keylayout/Vendor_2020_Product_3001.kl");
    expect(out.displays).toContain("1080 x 1240");
  });

  it("keeps the built-in panels' names in dumpsys display and removes every other name", () => {
    const text = redactDisplays(
      [
        displays,
        '  mRememberedWifiDisplays=[WifiDisplay{"Lounge TV", deviceAlias null}]',
        '  HdmiDisplay: name="Studio Monitor 27", manufacturer XYZ',
      ].join("\n"),
    ).text;
    expect(text).toContain('DisplayDeviceInfo{"Built-in Screen"');
    expect(text).not.toContain("Lounge TV");
    expect(text).not.toContain("Studio Monitor 27");
  });

  it("takes the value of an identifying key out of a keyed line, whatever the format", () => {
    expect(redactKeyed("Descriptor: abcdef123456\nClasses: GAMEPAD").text).toBe(
      "Descriptor: [removed]\nClasses: GAMEPAD",
    );
  });
});

describe("compareWithRegistry", () => {
  const checks = compareWithRegistry([thor], outputs);
  const find = (claim: string) => checks.find((c) => c.claim.startsWith(claim));

  it("confirms the model, AYN's settings app and that the PC app recognises it", () => {
    expect(find("Model string")).toMatchObject({ found: "AYN Thor", matches: true });
    expect(find("AYN's settings app")).toMatchObject({ found: "com.odin.settings", matches: true });
    expect(find("Recognised")).toMatchObject({ found: "ayn-thor", matches: true });
  });

  it("flags a screen the registry does not list", () => {
    expect(find("Screen size (wm size)")).toMatchObject({ found: "1080x1920", matches: true });
    expect(find("Screen 1")).toMatchObject({ matches: true });
    expect(find("Screen 2")).toMatchObject({ found: "1080x1240, 320 dpi", matches: false });
  });

  it("flags a button-layout key that is not there", () => {
    expect(find("Setting system/temp_abxy_layout_mode")).toMatchObject({ found: "0", matches: true });
    expect(find("Setting system/flip_button_layout")).toMatchObject({ found: "not set", matches: false });
  });

  it("flags a different model string", () => {
    const other = compareWithRegistry([thor], { ...outputs, getprop: getprop.replace("AYN Thor", "Odin3") });
    expect(other.find((c) => c.claim.startsWith("Model string"))).toMatchObject({ matches: false });
    expect(other.find((c) => c.claim.startsWith("Recognised"))).toMatchObject({ found: "not recognised" });
  });

  it("prints differences marked", () => {
    const text = formatComparison(checks);
    expect(text).toMatch(/^2 of \d+ claims differ/);
    expect(text).toContain("DIFFERS Screen 2");
    expect(text).toContain("same    Model string");
  });
});
