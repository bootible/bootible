import { describe, expect, it } from "vitest";
import { type AndroidConfig, DEFAULT_ANDROID_CONFIG } from "./android-config";
import type { AndroidFacts } from "./android-device";
import { buildAndroidPlan, playStoreApps, playStoreCommand } from "./android-plan";

function config(over: Partial<AndroidConfig> = {}): AndroidConfig {
  return {
    ...structuredClone(DEFAULT_ANDROID_CONFIG),
    apps: [],
    dualScreenPresets: false,
    ...over,
  };
}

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
    packages: [],
    vendor: "ayn",
    settings: {},
    ...over,
  };
}

const byId = (steps: ReturnType<typeof buildAndroidPlan>, id: string) =>
  steps.find((s) => s.id === id);

describe("buildAndroidPlan: apps", () => {
  it("installs a downloadable app, and leaves a Play-only one to the person", () => {
    const steps = buildAndroidPlan(config({ apps: ["obtainium", "chrome"] }), facts());
    expect(byId(steps, "app:obtainium")).toMatchObject({ kind: "install", status: "todo" });
    const chrome = byId(steps, "app:chrome");
    expect(chrome).toMatchObject({
      label: "Chrome, from the Play Store",
      kind: "store",
      status: "todo",
    });
    // Nothing for a run to open by itself.
    expect(chrome?.commands).toBeUndefined();
  });

  it("lists the Play Store apps picked, with the ones already there", () => {
    const steps = buildAndroidPlan(
      config({ apps: ["obtainium", "chrome", "discord"] }),
      facts({ packages: ["com.discord"] }),
    );
    expect(playStoreApps(steps)).toEqual([
      { id: "chrome", name: "Chrome", package: "com.android.chrome", installed: false },
      { id: "discord", name: "Discord", package: "com.discord", installed: true },
    ]);
  });

  it("opens a page in the Play Store itself, not whichever store answers", () => {
    expect(playStoreCommand("com.discord")).toBe(
      "am start -a android.intent.action.VIEW -d 'market://details?id=com.discord' -p com.android.vending",
    );
  });

  it("a Play Store copy under another package counts as the app being there", () => {
    const telegram = (packages: string[]) =>
      byId(buildAndroidPlan(config({ apps: ["telegram"] }), facts({ packages })), "app:telegram");
    expect(telegram([])?.status).toBe("todo");
    expect(telegram(["org.telegram.messenger"])?.status).toBe("done");
    expect(telegram(["org.telegram.messenger.web"])?.status).toBe("done");
  });

  it("marks an app already on the device as done", () => {
    const steps = buildAndroidPlan(
      config({ apps: ["obtainium"] }),
      facts({ packages: ["dev.imranr.obtainium"] }),
    );
    expect(byId(steps, "app:obtainium")).toMatchObject({
      status: "done",
      reason: "Already on the device",
    });
  });

  it("lists every app as to-do with no device connected", () => {
    const steps = buildAndroidPlan(config({ apps: ["obtainium", "retroarch"] }), null);
    expect(steps.map((s) => s.status)).toEqual(["todo", "todo"]);
  });

  it("picks the build that is its own app for the device's processor", () => {
    const pkg = (abis: string[], packages: string[] = []) =>
      byId(
        buildAndroidPlan(config({ apps: ["retroarch"] }), facts({ abis, packages })),
        "app:retroarch",
      );
    // A 64-bit device lists its 32-bit types too; the 64-bit build still wins.
    expect(pkg(["arm64-v8a", "armeabi-v7a", "armeabi"])?.app?.package).toBe(
      "com.retroarch.aarch64",
    );
    expect(pkg(["armeabi-v7a", "armeabi"])?.app?.package).toBe("com.retroarch.ra32");
    expect(pkg(["armeabi-v7a"], ["com.retroarch.ra32"])?.status).toBe("done");
    // Unknown processor (and no device): the 64-bit build.
    expect(pkg([])?.app?.package).toBe("com.retroarch.aarch64");
    expect(
      byId(buildAndroidPlan(config({ apps: ["retroarch"] }), null), "app:retroarch")?.app?.package,
    ).toBe("com.retroarch.aarch64");
  });
});

describe("buildAndroidPlan: child-process limit", () => {
  it("turns it off first, with undo commands that restore the unset value", () => {
    const steps = buildAndroidPlan(
      config({ apps: ["droiddeck"] }),
      facts({ settings: { "global/settings_enable_monitor_phantom_procs": null } }),
    );
    expect(steps[0]).toMatchObject({ id: "child-process-limit", status: "todo" });
    expect(steps[0]?.commands).toContain(
      "settings put global settings_enable_monitor_phantom_procs false",
    );
    expect(steps[0]?.undo).toContain(
      "settings delete global settings_enable_monitor_phantom_procs",
    );
  });

  it("is done when the limit is already off, and skipped before Android 12", () => {
    const off = buildAndroidPlan(
      config({ liftChildProcessLimit: true }),
      facts({ settings: { "global/settings_enable_monitor_phantom_procs": "false" } }),
    );
    expect(byId(off, "child-process-limit")?.status).toBe("done");
    const old = buildAndroidPlan(
      config({ liftChildProcessLimit: true }),
      facts({ sdk: 30, androidVersion: "11" }),
    );
    expect(byId(old, "child-process-limit")).toMatchObject({
      status: "skip",
      reason: "Android 11 has no such limit",
    });
  });

  it("is left out when nothing needs it", () => {
    expect(byId(buildAndroidPlan(config(), facts()), "child-process-limit")).toBeUndefined();
  });
});

describe("buildAndroidPlan: AYN settings", () => {
  it("writes the Xbox layout keys and restores the old values on undo", () => {
    const steps = buildAndroidPlan(
      config({ ayn: { performance: "unchanged", fan: "unchanged", controllerStyle: "xbox" } }),
      facts({
        settings: { "system/temp_abxy_layout_mode": "1", "system/flip_button_layout": "0" },
      }),
    );
    expect(byId(steps, "controller-layout")).toMatchObject({
      status: "todo",
      commands: [
        "settings put system temp_abxy_layout_mode 0",
        "settings put system flip_button_layout 1",
        "settings put system no_create_gamepad_button_layout 0",
      ],
      undo: [
        "settings put system temp_abxy_layout_mode 1",
        "settings put system flip_button_layout 0",
        "settings delete system no_create_gamepad_button_layout",
      ],
    });
  });

  it("is done when the layout already matches", () => {
    const steps = buildAndroidPlan(
      config({ ayn: { performance: "unchanged", fan: "unchanged", controllerStyle: "nintendo" } }),
      facts({
        settings: {
          "system/temp_abxy_layout_mode": "1",
          "system/flip_button_layout": "0",
          "system/no_create_gamepad_button_layout": "0",
        },
      }),
    );
    expect(byId(steps, "controller-layout")?.status).toBe("done");
  });

  it("skips the layout on a device without a vendor settings app", () => {
    const steps = buildAndroidPlan(
      config({ ayn: { performance: "unchanged", fan: "unchanged", controllerStyle: "xbox" } }),
      facts({ vendor: undefined }),
    );
    expect(byId(steps, "controller-layout")?.status).toBe("skip");
  });

  it("skips performance and fan modes with the reason, never as done", () => {
    const steps = buildAndroidPlan(
      config({ ayn: { performance: "high", fan: "quiet", controllerStyle: "unchanged" } }),
      facts(),
    );
    expect(byId(steps, "performance-mode")?.status).toBe("skip");
    expect(byId(steps, "fan-mode")?.reason).toMatch(/doesn't know how to set it/);
  });

  it("skips dual-screen layouts until an emulator's file has been read off a Thor", () => {
    const steps = buildAndroidPlan(config({ apps: ["azahar"], dualScreenPresets: true }), facts());
    expect(byId(steps, "dual-screen")?.status).toBe("skip");
  });
});

describe("buildAndroidPlan: bring-your-own APKs", () => {
  it("skips a bring-your-own app with no APK chosen, saying where to get it", () => {
    const steps = buildAndroidPlan(config({ apps: ["jump"] }), facts());
    expect(byId(steps, "app:jump")).toMatchObject({ kind: "install", status: "skip" });
    expect(byId(steps, "app:jump")?.reason).toContain("patreon.com");
  });

  it("installs a bring-your-own app from the chosen file", () => {
    const steps = buildAndroidPlan(
      config({ apps: ["jump"], apkFiles: { jump: "C:/Downloads/Jump-1.9.1.apk" } }),
      facts(),
    );
    expect(byId(steps, "app:jump")).toMatchObject({
      kind: "install",
      status: "todo",
      file: "C:/Downloads/Jump-1.9.1.apk",
    });
  });

  it("counts a bring-your-own app as done when it's already installed", () => {
    const steps = buildAndroidPlan(
      config({ apps: ["jump"] }),
      facts({ packages: ["com.ryanretro.jump"] }),
    );
    expect(byId(steps, "app:jump")).toMatchObject({ status: "done" });
  });
});
