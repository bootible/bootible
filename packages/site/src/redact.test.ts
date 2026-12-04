import { describe, expect, it } from "vitest";
import { CHECK_COMMANDS, type Outputs, REPORT_COMMANDS } from "./readout";
import { redactReport } from "./redact";

const getprop = [
  "[ro.product.manufacturer]: [AYN]",
  "[ro.product.model]: [AYN Thor]",
  "[ro.product.device]: [thor]",
  "[ro.product.brand]: [AYN]",
  "[ro.product.name]: [thor_global]",
  "[ro.build.version.release]: [13]",
  "[ro.build.version.sdk]: [33]",
  "[ro.soc.model]: [SM8550]",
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

describe("redactReport", () => {
  const report = redactReport(outputs);

  it("removes every unit-identifying value, wherever it appears", () => {
    for (const secret of [
      "AB12CD34EF",
      "22:22:AA:BB:CC:DD",
      "9f8e7d6c5b4a3210",
      "Living room Thor",
    ]) {
      expect(report).not.toContain(secret);
    }
  });

  it("marks what it removed", () => {
    expect(report).toContain("[ro.serialno]: [[removed]]");
    expect(report).toContain("dev-[removed]-adb");
    expect(report).toContain("android_id=[removed]");
    expect(report).toContain("device_name=[removed]");
  });

  it("keeps the values that identify the model, not the unit", () => {
    expect(report).toContain("[ro.product.model]: [AYN Thor]");
    expect(report).toContain("screensaver_enabled=1");
    expect(report).toContain("adb_enabled=1");
    expect(report).toContain("package:com.odin.settings");
  });

  it("has a heading for every command and says when one was not read", () => {
    const partial = redactReport({ getprop });
    for (const command of [...Object.values(CHECK_COMMANDS), ...Object.values(REPORT_COMMANDS)]) {
      expect(partial).toContain(command);
    }
    for (const key of [...Object.keys(CHECK_COMMANDS), ...Object.keys(REPORT_COMMANDS)]) {
      expect(partial).toContain(`## ${key}`);
    }
    expect(partial).toMatch(/## packages[^\n]*\nnot read/);
  });

  it("does not throw when nothing was read", () => {
    expect(() => redactReport({})).not.toThrow();
  });
});
