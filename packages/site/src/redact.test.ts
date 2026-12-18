import { describe, expect, it } from "vitest";
import { CHECK_COMMANDS, type Outputs, REPORT_COMMANDS } from "./readout";
import { REMOVED, redactReport } from "./redact";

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

/** The report section for one command, from its heading to the next. */
function section(report: string, key: string): string {
  return report.split(`## ${key}:`)[1]?.split("\n## ")[0] ?? "";
}

describe("redactReport: keys", () => {
  const getpropKeys = [
    "persist.bluetooth.name",
    "bluetooth.device.name",
    "net.bt.name",
    "persist.vendor.bt.name",
    "ro.boot.wlan_mac",
    "ro.boot.mac",
    "ro.boot.ethaddr",
    "persist.service.bdroid.bdaddr",
    "ro.boot.cpuid",
    "ro.boot.uuid",
    "ro.boot.sn",
    "ro.runtime.firstboot",
    "dhcp.wlan0.ipaddress",
    "net.dns1",
  ];
  const settingsKeys = [
    "wifi_ap_ssid",
    "private_dns_specifier",
    "http_proxy",
    "global_http_proxy_host",
    "lock_screen_owner_info",
  ];
  const value = (i: number) => `invented value ${String(i).padStart(2, "0")}`;
  const report = redactReport({
    getprop: [getprop, ...getpropKeys.map((k, i) => `[${k}]: [${value(i)}]`)].join("\n"),
    secure: settingsKeys.map((k, i) => `${k}=${value(50 + i)}`).join("\n"),
  });

  it.each(getpropKeys)("removes the getprop entry %s", (key) => {
    expect(report).toContain(`[${key}]: [[removed]]`);
  });

  it.each(settingsKeys)("removes the setting %s", (key) => {
    expect(report).toContain(`${key}=[removed]`);
  });

  it("leaves none of the removed values anywhere", () => {
    expect(report).not.toContain("invented value");
  });

  it("keeps ordinary keys", () => {
    const kept = redactReport(outputs);
    for (const line of [
      "[ro.product.model]: [AYN Thor]",
      "[ro.build.display.id]: [Thor-1.0.0.377]",
      "[ro.product.manufacturer]: [AYN]",
      "[ro.soc.model]: [SM8550]",
      "screensaver_enabled=1",
      "adb_enabled=1",
    ]) {
      expect(kept).toContain(line);
    }
  });
});

describe("redactReport: values", () => {
  it("removes a value removed by key from every other section", () => {
    const report = redactReport({
      getprop: "[persist.bluetooth.name]: [Kitchen Handheld]",
      displays: 'DisplayInfo{"Kitchen Handheld", 1080 x 1920}',
      system: "last_paired=Kitchen Handheld\n",
    });
    expect(report).not.toContain("Kitchen Handheld");
  });

  it("leaves service states alone, and does not hunt for plain lowercase words", () => {
    const report = redactReport({
      getprop: [
        "[init.svc.sn]: [running]",
        "[init.svc.adbd]: [running]",
        "[debug.log.running]: [0]",
        "[net.hostname]: [android]",
        "[ro.com.android.dateformat]: [MM-dd-yyyy]",
      ].join("\n"),
    });
    expect(report).toContain("[init.svc.sn]: [running]");
    expect(report).toContain("[init.svc.adbd]: [running]");
    expect(report).toContain("[debug.log.running]: [0]");
    expect(report).toContain(`[net.hostname]: [${REMOVED}]`);
    expect(report).toContain("[ro.com.android.dateformat]: [MM-dd-yyyy]");
  });

  it("does not cut Android out of the report when that is the Bluetooth name", () => {
    const report = redactReport({
      getprop: "[net.bt.name]: [Android]\n[ro.com.android.dateformat]: [MM-dd-yyyy]",
      packages: "package:com.android.settings\n",
    });
    expect(report).toContain(`[net.bt.name]: [${REMOVED}]`);
    expect(report).toContain("[ro.com.android.dateformat]: [MM-dd-yyyy]");
    expect(report).toContain("package:com.android.settings");
  });

  it("keeps the model when the device is still named after it", () => {
    const report = redactReport({
      getprop: "[ro.product.model]: [AYN Thor]\n[ro.product.vendor.model]: [AYN Thor]",
      global: "device_name=AYN Thor\nwifi_p2p_device_name=ayn thor\n",
    });
    expect(report).toContain("[ro.product.model]: [AYN Thor]");
    expect(report).toContain("[ro.product.vendor.model]: [AYN Thor]");
    expect(report).toContain(`device_name=${REMOVED}`);
    expect(report).toContain(`wifi_p2p_device_name=${REMOVED}`);
  });

  it("still removes a name the owner chose, even one that holds the model", () => {
    const report = redactReport({
      getprop: "[ro.product.model]: [AYN Thor]\n[persist.sys.label]: [Lounge AYN Thor]",
      global: "device_name=Lounge AYN Thor\n",
    });
    expect(report).toContain("[ro.product.model]: [AYN Thor]");
    expect(report).not.toContain("Lounge");
  });

  it("does not spread trivially common removed values", () => {
    const report = redactReport({
      getprop: "[ro.runtime.firstboot]: [1234567]\n[ro.boot.mac]: [true]",
      secure: "lock_screen_owner_info_enabled=1\n",
      system: "screen_off_timeout=1234567\nshow_touches=true\nadb_enabled=1\n",
    });
    expect(report).toContain("screen_off_timeout=1234567");
    expect(report).toContain("show_touches=true");
    expect(report).toContain("adb_enabled=1");
  });

  it("matches a removed value whatever its case", () => {
    const report = redactReport({
      getprop: "[ro.serialno]: [AB12CD34EF]",
      global: "usb_config=dev-ab12cd34ef-adb\n",
    });
    expect(report).not.toMatch(/ab12cd34ef/i);
    expect(report).toContain("usb_config=dev-[removed]-adb");
  });
});

describe("redactReport: multi-line entries", () => {
  it("removes every line of a getprop entry", () => {
    const report = redactReport({
      getprop: "[persist.sys.device_name]: [Line one\nLine two]\n[ro.product.model]: [AYN Thor]",
    });
    expect(report).not.toContain("Line one");
    expect(report).not.toContain("Line two");
    expect(report).toContain("[persist.sys.device_name]: [[removed]]");
    expect(report).toContain("[ro.product.model]: [AYN Thor]");
  });

  it("removes every line of a setting up to the next key", () => {
    const report = redactReport({
      secure: "bluetooth_name=First part\nsecond part\nscreensaver_enabled=1\n",
    });
    expect(report).not.toContain("First part");
    expect(report).not.toContain("second part");
    expect(report).toContain("bluetooth_name=[removed]");
    expect(report).toContain("screensaver_enabled=1");
  });
});

describe("redactReport: MAC address shapes", () => {
  it("removes colon, dash and bare twelve-digit forms, and nothing longer or purely numeric", () => {
    const report = redactReport({
      system: [
        "a=02:00:5e:10:20:3f",
        "b=02-00-5E-10-20-4F",
        "c=02005e10205f",
        "d=12345678901234",
        "e=0123456789abcdef0123",
        "f=123456789012",
      ].join("\n"),
    });
    for (const mac of ["02:00:5e:10:20:3f", "02-00-5E-10-20-4F", "02005e10205f"]) {
      expect(report).not.toContain(mac);
    }
    expect(report).toContain("d=12345678901234");
    expect(report).toContain("e=0123456789abcdef0123");
    expect(report).toContain("f=123456789012");
  });
});

describe("redactReport: dumpsys display", () => {
  const report = redactReport({
    getprop,
    displays: [
      "DISPLAY MANAGER (dumpsys display)",
      '  mRememberedWifiDisplays=[WifiDisplay{"Lounge TV", deviceAlias null}]',
      '  HdmiDisplay: name="Studio Monitor 27", manufacturer XYZ',
      '  DisplayDeviceInfo{"Built-in Screen": uniqueId="local:0", 1080 x 1920, density 420}',
    ].join("\n"),
  });
  const displays = section(report, "displays");

  it("keeps only size and mode lines, and says so", () => {
    expect(displays).toContain("\n(only size and mode lines are kept)\n");
    expect(displays).toContain("1080 x 1920");
    expect(displays).not.toContain("Lounge TV");
    expect(displays).not.toContain("Studio Monitor 27");
    expect(displays).not.toContain("DISPLAY MANAGER");
  });

  it("removes quoted names from the lines it keeps", () => {
    const kept = section(
      redactReport({ displays: '  DisplayDeviceInfo{"Lounge TV": 1920 x 1080, density 320}' }),
      "displays",
    );
    expect(kept).not.toContain("Lounge TV");
    expect(kept).toContain(`{"${REMOVED}": 1920 x 1080, density 320}`);
  });
});

describe("redactReport: account and user names", () => {
  const report = redactReport({
    secure:
      "sync_account_email=someone@example.com\nretro_username=retro_fan_77\nscreensaver_enabled=1\n",
    global: "note=owner is someone@example.com\n",
  });

  it("removes user and account names by key, and email addresses wherever they are", () => {
    expect(report).toContain("sync_account_email=[removed]");
    expect(report).toContain("retro_username=[removed]");
    expect(report).not.toContain("someone@example.com");
    expect(report).not.toContain("retro_fan_77");
    expect(report).toContain("screensaver_enabled=1");
  });
});
