import { describe, expect, it } from "vitest";
import {
  type AndroidConfig,
  DEFAULT_ANDROID_CONFIG,
  DUAL_SCREEN_APPS,
  DUAL_SCREEN_SELF,
  DUAL_SCREEN_SET,
} from "./android-config";
import type { AndroidFacts } from "./android-device";
import { buildAndroidPlan, playStoreApps, playStoreCommand } from "./android-plan";

function config(over: Partial<AndroidConfig> = {}): AndroidConfig {
  return {
    ...structuredClone(DEFAULT_ANDROID_CONFIG),
    apps: [],
    dualScreenPresets: false,
    autoRotate: "unchanged",
    obtainium: { seed: false, links: [] },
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

  it("sets the performance mode, then the fan once the firmware has reset it", () => {
    const steps = buildAndroidPlan(
      config({ ayn: { performance: "high", fan: "sports", controllerStyle: "unchanged" } }),
      facts({ settings: { "system/performance_mode": "0", "system/fan_mode": "1" } }),
    );
    expect(steps.map((s) => s.id).slice(-2)).toEqual(["performance-mode", "fan-mode"]);
    expect(byId(steps, "performance-mode")).toMatchObject({
      status: "todo",
      commands: ["settings put system performance_mode 2", "sleep 3"],
      undo: ["settings put system performance_mode 0", "sleep 3", "settings put system fan_mode 1"],
    });
    expect(byId(steps, "fan-mode")).toMatchObject({
      status: "todo",
      commands: ["settings put system fan_mode 5"],
      undo: ["settings put system fan_mode 1"],
    });
  });

  it("puts a performance mode that was never set back to Standard", () => {
    const steps = buildAndroidPlan(
      config({ ayn: { performance: "medium", fan: "unchanged", controllerStyle: "unchanged" } }),
      facts({ settings: { "system/performance_mode": null, "system/fan_mode": "4" } }),
    );
    expect(byId(steps, "performance-mode")?.commands?.[0]).toBe(
      "settings put system performance_mode 1",
    );
    expect(byId(steps, "performance-mode")?.undo?.[0]).toBe(
      "settings put system performance_mode 0",
    );
  });

  it("sets the fan again when the performance mode changes, even if it already matches", () => {
    const settings = { "system/performance_mode": "0", "system/fan_mode": "1" } as const;
    const fanStep = (performance: "standard" | "medium") =>
      byId(
        buildAndroidPlan(
          config({ ayn: { performance, fan: "quiet", controllerStyle: "unchanged" } }),
          facts({ settings }),
        ),
        "fan-mode",
      );
    expect(fanStep("standard")?.status).toBe("done");
    expect(fanStep("medium")?.status).toBe("todo");
  });

  it("does not set the Quiet fan with High Performance, chosen or already on", () => {
    for (const [performance, now] of [
      ["high", "0"],
      ["unchanged", "2"],
    ] as const) {
      const steps = buildAndroidPlan(
        config({ ayn: { performance, fan: "quiet", controllerStyle: "unchanged" } }),
        facts({ settings: { "system/performance_mode": now, "system/fan_mode": "4" } }),
      );
      expect(byId(steps, "fan-mode")).toMatchObject({
        status: "skip",
        reason: "AYN doesn't allow the Quiet fan with High Performance",
      });
    }
  });

  it("skips performance and fan modes on other makers' devices", () => {
    const steps = buildAndroidPlan(
      config({ ayn: { performance: "high", fan: "smart", controllerStyle: "unchanged" } }),
      facts({ vendor: "retroid" }),
    );
    for (const id of ["performance-mode", "fan-mode"]) {
      expect(byId(steps, id)).toMatchObject({
        status: "skip",
        reason: "bootible only sets this on AYN devices",
      });
    }
  });
});

describe("buildAndroidPlan: auto-rotate", () => {
  const ROTATION = "system/accelerometer_rotation";

  it("turns it off, and back on to undo", () => {
    const steps = buildAndroidPlan(
      config({ autoRotate: "off" }),
      facts({ settings: { [ROTATION]: "1" } }),
    );
    expect(byId(steps, "auto-rotate")).toMatchObject({
      label: "Turn off auto-rotate",
      kind: "settings",
      status: "todo",
      commands: ["settings put system accelerometer_rotation 0"],
      undo: ["settings put system accelerometer_rotation 1"],
    });
  });

  it("turns it on when asked", () => {
    const steps = buildAndroidPlan(
      config({ autoRotate: "on" }),
      facts({ settings: { [ROTATION]: "0" } }),
    );
    expect(byId(steps, "auto-rotate")).toMatchObject({
      label: "Turn on auto-rotate",
      status: "todo",
      commands: ["settings put system accelerometer_rotation 1"],
      undo: ["settings put system accelerometer_rotation 0"],
    });
  });

  it("is done when the device is already that way", () => {
    const steps = buildAndroidPlan(
      config({ autoRotate: "off" }),
      facts({ settings: { [ROTATION]: "0" } }),
    );
    expect(byId(steps, "auto-rotate")).toMatchObject({ status: "done", reason: "Already off" });
    expect(byId(steps, "auto-rotate")?.commands).toBeUndefined();
  });

  it("undoes a setting that was never set by removing it", () => {
    const steps = buildAndroidPlan(
      config({ autoRotate: "off" }),
      facts({ settings: { [ROTATION]: null } }),
    );
    expect(byId(steps, "auto-rotate")?.undo).toEqual([
      "settings delete system accelerometer_rotation",
    ]);
  });

  it("is to-do in a preview with no device, and absent when left as is", () => {
    expect(byId(buildAndroidPlan(config({ autoRotate: "off" }), null), "auto-rotate")?.status).toBe(
      "todo",
    );
    expect(
      byId(buildAndroidPlan(config({ autoRotate: "unchanged" }), facts()), "auto-rotate"),
    ).toBeUndefined();
  });
});

describe("buildAndroidPlan: dual-screen layouts", () => {
  const INI = "/sdcard/Azahar/config/config.ini";
  const STOP = "am force-stop org.azahar_emu.azahar";
  const setLayout = (value: string) =>
    `sed -i 's/^layout_option *=.*/layout_option = ${value}/' '${INI}'`;
  const setSecond = (value: string) =>
    `sed -i 's/^secondary_display_layout *=.*/secondary_display_layout = ${value}/' '${INI}'`;
  const azahar = (over: Partial<AndroidFacts> = {}) =>
    byId(
      buildAndroidPlan(config({ apps: ["azahar"], dualScreenPresets: true }), facts(over)),
      "dual-screen:azahar",
    );

  it("sets Azahar to Single Screen, stopping it first, with the old value to go back to", () => {
    expect(azahar({ azaharConfigs: [{ path: INI, layout: "2", second: "4" }] })).toMatchObject({
      label: "Use both screens in Azahar",
      status: "todo",
      commands: [STOP, setLayout("1")],
      undo: [STOP, setLayout("2")],
    });
  });

  it("puts the second display back on Opposite Screen when it was changed", () => {
    // Single Screen already, but the second display shows the top screen too.
    expect(azahar({ azaharConfigs: [{ path: INI, layout: "1", second: "1" }] })).toMatchObject({
      status: "todo",
      commands: [STOP, setSecond("4")],
      undo: [STOP, setSecond("1")],
    });
    expect(azahar({ azaharConfigs: [{ path: INI, layout: "0", second: "" }] })).toMatchObject({
      status: "todo",
      commands: [STOP, setLayout("1"), setSecond("4")],
      undo: [STOP, setLayout("0"), setSecond("")],
    });
  });

  it("puts back an unset layout as unset", () => {
    expect(azahar({ azaharConfigs: [{ path: INI, layout: "", second: "4" }] })?.undo).toEqual([
      STOP,
      setLayout(""),
    ]);
  });

  it("is done when Azahar is already on Single Screen with the opposite screen on the second display", () => {
    expect(azahar({ azaharConfigs: [{ path: INI, layout: "1", second: "4" }] })).toMatchObject({
      status: "done",
      reason: "Already set",
    });
  });

  it("asks for Azahar to be opened once when it has no settings file yet", () => {
    expect(azahar({ azaharConfigs: [] })).toMatchObject({
      status: "skip",
      reason: "Open Azahar once and choose its folder, then run setup again",
    });
  });

  it("skips, rather than fails, when the settings couldn't be looked for", () => {
    expect(azahar()).toMatchObject({
      status: "skip",
      reason: "Couldn't look for Azahar's settings",
    });
  });

  it("leaves out a settings file whose path can't be quoted safely", () => {
    const step = azahar({
      azaharConfigs: [{ path: "/sdcard/it's/config/config.ini", layout: "2", second: "4" }],
    });
    expect(step?.status).toBe("skip");
    expect(step?.commands).toBeUndefined();
  });

  it("lists Azahar as to-do in a preview with no device", () => {
    const steps = buildAndroidPlan(config({ apps: ["azahar"], dualScreenPresets: true }), null);
    expect(byId(steps, "dual-screen:azahar")?.status).toBe("todo");
  });

  it("says why the other emulators are left alone", () => {
    const steps = buildAndroidPlan(
      config({ apps: ["watermelonds", "azahar-rf", "cemu"], dualScreenPresets: true }),
      facts(),
    );
    // Nothing to set is nothing left to do: it is not a step that was passed over.
    for (const id of ["watermelonds", "azahar-rf"]) {
      expect(byId(steps, `dual-screen:${id}`), id).toMatchObject({
        status: "done",
        reason: "Uses both screens without being set",
      });
      expect(byId(steps, `dual-screen:${id}`)?.commands, id).toBeUndefined();
    }
    expect(byId(steps, "dual-screen:cemu")).toMatchObject({
      status: "skip",
      reason: "Not worked out on a real device yet",
    });
  });

  it("does for each dual-screen emulator what the setting's own words say", () => {
    const steps = buildAndroidPlan(
      config({ apps: [...DUAL_SCREEN_APPS], dualScreenPresets: true }),
      null,
    );
    for (const id of DUAL_SCREEN_APPS) {
      const step = byId(steps, `dual-screen:${id}`);
      if (DUAL_SCREEN_SET.includes(id)) {
        expect(step?.status, id).toBe("todo");
      } else if (DUAL_SCREEN_SELF.includes(id)) {
        expect(step, id).toMatchObject({
          status: "done",
          reason: "Uses both screens without being set",
        });
      } else {
        expect(step, id).toMatchObject({
          status: "skip",
          reason: "Not worked out on a real device yet",
        });
      }
    }
  });

  it("adds no steps when dual-screen layouts are off", () => {
    const steps = buildAndroidPlan(config({ apps: ["azahar"] }), facts());
    expect(steps.some((s) => s.id.startsWith("dual-screen"))).toBe(false);
  });
});

describe("buildAndroidPlan: bring-your-own APKs", () => {
  it("EmuDeck and ES-DE are the person's own files; ES-DE Companion is downloaded", () => {
    const steps = buildAndroidPlan(
      config({
        apps: ["emudeck", "esde", "esde-companion"],
        apkFiles: { emudeck: "C:/Downloads/emudeck-early.apk" },
      }),
      facts(),
    );
    expect(byId(steps, "app:emudeck")).toMatchObject({
      kind: "install",
      status: "todo",
      file: "C:/Downloads/emudeck-early.apk",
    });
    expect(byId(steps, "app:esde")).toMatchObject({ kind: "install", status: "skip" });
    expect(byId(steps, "app:esde")?.reason).toContain("patreon.com/es_de");
    expect(byId(steps, "app:esde-companion")).toMatchObject({ kind: "install", status: "todo" });
    expect(byId(steps, "app:esde-companion")?.file).toBeUndefined();
  });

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

describe("buildAndroidPlan: Cocoon backgrounds", () => {
  const TOP = "C:\\pics\\Red Sun.PNG";
  const BOTTOM = "/home/me/floor.jpg";
  const DIR = "/sdcard/Cocoon/themes/bootible-b0071b1e";
  const WALLS = `${DIR}/wallpapers`;
  const writes = (text: string, file: string) => `printf '%s' '${text}' > '${DIR}/${file}'`;
  const ready = { packages: ["rip.moth.cocoonshell"], cocoon: { themes: true, marker: "" } };
  const cocoon = (
    backgrounds: { top?: string; bottom?: string },
    over: Partial<AndroidFacts> | null = ready,
    stamps: Record<string, string | null> = { [TOP]: "aaa111", [BOTTOM]: "bbb222" },
    apps: string[] = [],
  ) =>
    byId(
      buildAndroidPlan(
        config({ apps, cocoonBackgrounds: { top: "", bottom: "", ...backgrounds } }),
        over && facts(over),
        undefined,
        stamps,
      ),
      "cocoon-backgrounds",
    );

  it("has no step when no background is chosen", () => {
    expect(cocoon({})).toBeUndefined();
  });

  it("copies both pictures into a theme Cocoon finds, then stops Cocoon so it looks again", () => {
    const step = cocoon({ top: TOP, bottom: BOTTOM });
    expect(step).toMatchObject({
      label: "Add your backgrounds to Cocoon",
      kind: "files",
      status: "todo",
      reason: "Pick the bootible theme in Cocoon's theme picker to use them",
      push: [
        { file: TOP, to: `${WALLS}/main.png` },
        { file: BOTTOM, to: `${WALLS}/external.jpg` },
      ],
    });
    const commands = step?.commands ?? [];
    expect(commands.slice(-3)).toEqual([
      writes("top=aaa111 bottom=bbb222", ".bootible"),
      "am force-stop rip.moth.cocoonshell",
      "am start -a android.intent.action.MAIN -c android.intent.category.HOME --display 0",
    ]);
    const theme = {
      name: "bootible",
      author: "bootible",
      version: "1.0",
      description: "Your top and bottom screen backgrounds.",
      theme_mode: "dark",
      wallpaper_main: "main.png",
      wallpaper_external: "external.jpg",
      asset_refs: [],
    };
    expect(commands[1]).toBe(writes(JSON.stringify(theme), "theme.json"));
    // Nothing to put back: it adds a theme and leaves the person's own alone.
    expect(step?.undo).toBeUndefined();
  });

  it("sets one screen alone, and clears a picture left from an earlier run", () => {
    const step = cocoon({ bottom: BOTTOM });
    expect(step?.push).toEqual([{ file: BOTTOM, to: `${WALLS}/external.jpg` }]);
    const [clear = "", theme = ""] = step?.commands ?? [];
    expect(clear.startsWith("rm -f ")).toBe(true);
    for (const old of ["main.png", "main.jpg", "main.jpeg", "main.bmp", "external.png"]) {
      expect(clear).toContain(`'${WALLS}/${old}'`);
    }
    expect(clear).not.toContain("external.jpg");
    expect(theme).toContain('"wallpaper_external":"external.jpg"');
    expect(theme).not.toContain("wallpaper_main");
    expect(step?.commands).toContain(writes("top=- bottom=bbb222", ".bootible"));
  });

  it("is done when the theme already holds these pictures, and not when one changed", () => {
    const holds = { ...ready, cocoon: { themes: true, marker: "top=aaa111 bottom=bbb222" } };
    expect(cocoon({ top: TOP, bottom: BOTTOM }, holds)).toMatchObject({
      status: "done",
      reason: "Already there",
    });
    expect(
      cocoon({ top: TOP, bottom: BOTTOM }, holds, { [TOP]: "ccc333", [BOTTOM]: "bbb222" }),
    ).toMatchObject({ status: "todo" });
    expect(cocoon({ top: TOP }, holds)).toMatchObject({ status: "todo" });
  });

  it("skips with the reason when Cocoon is not there to show them", () => {
    const none = { packages: [], cocoon: { themes: false, marker: "" } };
    // Neither installed nor picked: the pictures still go to Pictures/wallpapers,
    // so there is nothing to say about Cocoon.
    expect(cocoon({ top: TOP }, none)).toBeUndefined();
    // Being installed in this run, or installed and never opened: no folder yet.
    expect(cocoon({ top: TOP }, none, { [TOP]: "aaa111" }, ["cocoon"])).toMatchObject({
      status: "skip",
      reason: "Open Cocoon once and finish its setup, then run setup again",
    });
    expect(cocoon({ top: TOP }, { packages: ["rip.moth.cocoonshell"] })).toMatchObject({
      status: "skip",
      reason: "Couldn't look for Cocoon's folder",
    });
  });

  it("leaves a picture that can't be copied to the Pictures step to say, once", () => {
    expect(cocoon({ top: TOP }, ready, { [TOP]: null })).toBeUndefined();
    expect(cocoon({ top: "C:\\pics\\clip.mp4" }, ready, {})).toBeUndefined();
  });

  it("previews as to-do with no device, and writes no marker for a file it did not read", () => {
    const step = cocoon({ top: TOP }, null, {});
    expect(step).toMatchObject({ status: "todo" });
    expect(step?.commands?.some((c) => c.includes(".bootible"))).toBe(false);
  });
});

describe("buildAndroidPlan: backgrounds in the Pictures folder", () => {
  const TOP = "C:\\pics\\Red Sun.PNG";
  const BOTTOM = "/home/me/floor.jpg";
  const DIR = "/sdcard/Pictures/wallpapers";
  const MARK = "printf '%s' 'top=aaa111 bottom=bbb222' > '/sdcard/.bootible/wallpapers'";
  const scan = (file: string) =>
    `am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d 'file://${DIR}/${file}'`;
  const pictures = (
    backgrounds: { top?: string; bottom?: string },
    over: Partial<AndroidFacts> | null = { wallpapers: { marker: "", files: [] } },
    stamps: Record<string, string | null> = { [TOP]: "aaa111", [BOTTOM]: "bbb222" },
  ) =>
    byId(
      buildAndroidPlan(
        config({ cocoonBackgrounds: { top: "", bottom: "", ...backgrounds } }),
        over && facts(over),
        undefined,
        stamps,
      ),
      "wallpaper-pictures",
    );

  it("has no step when no background is chosen", () => {
    expect(pictures({})).toBeUndefined();
  });

  it("copies both pictures where a picture chooser finds them, with no Cocoon on the device", () => {
    const step = pictures({ top: TOP, bottom: BOTTOM });
    expect(step).toMatchObject({
      label: "Put your backgrounds in Pictures/wallpapers",
      kind: "files",
      status: "todo",
      reason: "Choose them from there in your home app's background setting",
      push: [
        { file: TOP, to: `${DIR}/top.png` },
        { file: BOTTOM, to: `${DIR}/bottom.jpg` },
      ],
    });
    const commands = step?.commands ?? [];
    expect(commands[0]?.startsWith("rm -f ")).toBe(true);
    expect(commands[0]).toContain(`'${DIR}/top.jpg'`);
    expect(commands[0]).not.toContain(`'${DIR}/top.png'`);
    expect(commands.slice(1)).toEqual([
      "mkdir -p '/sdcard/.bootible'",
      MARK,
      scan("top.png"),
      scan("bottom.jpg"),
    ]);
    // It only adds two files: nothing to put back.
    expect(step?.undo).toBeUndefined();
  });

  it("comes before Cocoon's own step", () => {
    const plan = buildAndroidPlan(
      config({ cocoonBackgrounds: { top: TOP, bottom: "" } }),
      facts({ packages: ["rip.moth.cocoonshell"], cocoon: { themes: true, marker: "" } }),
      undefined,
      { [TOP]: "aaa111" },
    );
    const ids = plan.map((s) => s.id);
    expect(ids.indexOf("wallpaper-pictures")).toBeGreaterThan(-1);
    expect(ids.indexOf("wallpaper-pictures")).toBeLessThan(ids.indexOf("cocoon-backgrounds"));
  });

  it("is done when the folder already holds these pictures, and not when one changed or went", () => {
    const holds = {
      wallpapers: { marker: "top=aaa111 bottom=bbb222", files: ["top.png", "bottom.jpg"] },
    };
    expect(pictures({ top: TOP, bottom: BOTTOM }, holds)).toMatchObject({
      status: "done",
      reason: "Already there",
    });
    expect(
      pictures({ top: TOP, bottom: BOTTOM }, holds, { [TOP]: "ccc333", [BOTTOM]: "bbb222" }),
    ).toMatchObject({ status: "todo" });
    // Deleted on the device since: the mark alone does not make it done.
    const gone = { wallpapers: { marker: "top=aaa111 bottom=bbb222", files: ["top.png"] } };
    expect(pictures({ top: TOP, bottom: BOTTOM }, gone)).toMatchObject({ status: "todo" });
  });

  it("skips a picture that is not on this computer or is not a type it copies", () => {
    expect(pictures({ top: TOP }, undefined, { [TOP]: null })).toMatchObject({
      status: "skip",
      reason: "Red Sun.PNG is not on this computer. Choose it again on the Save step.",
    });
    expect(pictures({ top: "C:\\pics\\clip.mp4" }, undefined, {})).toMatchObject({
      status: "skip",
      reason: "clip.mp4 is not a PNG, JPG or BMP picture",
    });
  });

  it("skips, saying so, when the folder could not be looked at", () => {
    expect(pictures({ top: TOP }, {})).toMatchObject({
      status: "skip",
      reason: "Couldn't look in the Pictures folder",
    });
  });

  it("previews as to-do with no device, and writes no mark for a file it did not read", () => {
    const step = pictures({ top: TOP }, null, {});
    expect(step).toMatchObject({ status: "todo" });
    expect(step?.commands?.some((c) => c.includes("/sdcard/.bootible/wallpapers"))).toBe(false);
  });
});

describe("buildAndroidPlan: Obtainium's list", () => {
  const MARK = "/sdcard/.bootible/obtainium";
  const seeded = (
    apps: string[],
    over: Partial<AndroidFacts> | null = {},
    links: string[] = [],
    seed = true,
  ) =>
    byId(
      buildAndroidPlan(config({ apps, obtainium: { seed, links } }), over && facts(over)),
      "obtainium-apps",
    );

  it("opens the list in Obtainium, after every other step, and marks what was sent", () => {
    const steps = buildAndroidPlan(
      config({ apps: ["obtainium", "watermelonds"], obtainium: { seed: true, links: [] } }),
      facts(),
    );
    const step = steps.at(-1);
    expect(step).toMatchObject({
      id: "obtainium-apps",
      label: "Give Obtainium your 2 apps to install and keep up to date",
      kind: "settings",
      status: "todo",
      reason:
        "Tap Continue in Obtainium on your device, then install each app from its list. Android asks once to let Obtainium install apps: allow it",
    });
    const [open, folder, mark] = step?.commands ?? [];
    expect(open).toMatch(
      /^am start -a android\.intent\.action\.VIEW -d 'obtainium:\/\/apps\/[^' ]+' -p dev\.imranr\.obtainium$/,
    );
    const sent = JSON.parse(decodeURIComponent(open?.split("'")[1]?.split("/apps/")[1] ?? ""));
    expect(sent.map((a: { id: string }) => a.id)).toEqual([
      "dev.imranr.obtainium",
      "me.magnum.melondualds",
    ]);
    expect(folder).toBe("mkdir -p /sdcard/.bootible");
    expect(mark).toMatch(new RegExp(`^printf '%s' '2-[0-9a-f]{8}' > '${MARK}'$`));
    // Nothing to put back: the list is the person's to keep or remove in Obtainium.
    expect(step?.undo).toBeUndefined();
  });

  it("is done when the device was already given this list, and to do when the list changed", () => {
    const first = seeded(["obtainium", "watermelonds"]);
    const mark = first?.commands?.[2]?.split("'")[3] ?? "";
    expect(seeded(["obtainium", "watermelonds"], { obtainiumMarker: mark })).toMatchObject({
      status: "done",
      reason: "Already given this list",
    });
    expect(
      seeded(["obtainium", "watermelonds"], { obtainiumMarker: mark }, ["github.com/o/p"]),
    ).toMatchObject({
      status: "todo",
      label: "Give Obtainium your 3 apps to install and keep up to date",
    });
  });

  it("leaves the apps Obtainium follows for Obtainium to install", () => {
    const steps = buildAndroidPlan(
      config({
        apps: ["obtainium", "watermelonds", "chrome"],
        obtainium: { seed: true, links: [] },
      }),
      facts(),
    );
    // Obtainium itself is installed here, and the Play Store's app stays the person's.
    expect(byId(steps, "app:obtainium")).toMatchObject({ kind: "install", status: "todo" });
    expect(byId(steps, "app:chrome")).toMatchObject({ kind: "store" });
    expect(byId(steps, "app:watermelonds")).toBeUndefined();
  });

  it("still says an app Obtainium follows is there when the device has it", () => {
    const steps = buildAndroidPlan(
      config({ apps: ["obtainium", "watermelonds"], obtainium: { seed: true, links: [] } }),
      facts({ packages: ["me.magnum.melondualds"] }),
    );
    expect(byId(steps, "app:watermelonds")).toMatchObject({ status: "done" });
  });

  it("installs them itself with the setting off, or with Obtainium neither picked nor there", () => {
    const off = buildAndroidPlan(
      config({ apps: ["obtainium", "watermelonds"], obtainium: { seed: false, links: [] } }),
      facts(),
    );
    expect(byId(off, "app:watermelonds")).toMatchObject({ kind: "install", status: "todo" });
    const unpicked = buildAndroidPlan(
      config({ apps: ["watermelonds"], obtainium: { seed: true, links: [] } }),
      facts(),
    );
    expect(byId(unpicked, "app:watermelonds")).toMatchObject({ kind: "install", status: "todo" });
    const there = buildAndroidPlan(
      config({ apps: ["watermelonds"], obtainium: { seed: true, links: [] } }),
      facts({ packages: ["dev.imranr.obtainium"] }),
    );
    expect(byId(there, "app:watermelonds")).toBeUndefined();
  });

  it("has no step when it is turned off, or when there is nothing but Obtainium to hand over", () => {
    expect(seeded(["obtainium", "watermelonds"], {}, [], false)).toBeUndefined();
    expect(seeded(["obtainium"])).toBeUndefined();
    expect(seeded(["obtainium", "chrome", "retroarch"])).toBeUndefined();
  });

  it("is skipped, saying why, when Obtainium is neither picked nor on the device", () => {
    expect(seeded(["watermelonds"])).toMatchObject({
      status: "skip",
      reason: "Obtainium does this. Pick Obtainium in your apps.",
    });
    expect(seeded(["watermelonds"], { packages: ["dev.imranr.obtainium"] })).toMatchObject({
      status: "todo",
    });
  });

  it("hands over the person's own links with only Obtainium picked", () => {
    expect(seeded(["obtainium"], {}, ["https://gitlab.com/group/two"])).toMatchObject({
      status: "todo",
      label: "Give Obtainium your 2 apps to install and keep up to date",
    });
  });

  it("is listed in a preview with no device", () => {
    expect(seeded(["obtainium", "watermelonds"], null)).toMatchObject({ status: "todo" });
  });
});

describe("buildAndroidPlan: ES-DE and EmuDeck's builds", () => {
  const both = ["emudeck", "esde"];
  const esde = (over: Partial<NonNullable<AndroidFacts["esde"]>> = {}) => ({
    dir: "/sdcard/ES-DE",
    rules: { kind: "none" as const },
    forks: ["RETROARCH", "CEMU"],
    ...over,
  });
  const rules = (apps: string[], device: Partial<AndroidFacts> | null) =>
    byId(buildAndroidPlan(config({ apps }), device && facts(device)), "esde-emudeck-rules");

  it("is only for someone who has both", () => {
    expect(rules(["esde"], { esde: esde() })).toBeUndefined();
    expect(rules(["emudeck"], { esde: esde() })).toBeUndefined();
    expect(rules([], { esde: esde() })).toBeUndefined();
  });

  it("writes rules for the builds the device has, EmuDeck's first", () => {
    const step = rules(both, { esde: esde() });
    expect(step).toMatchObject({
      status: "todo",
      kind: "files",
      reason: "For RetroArch, Cemu. ES-DE reads it the next time it opens.",
    });
    const [mkdir, write, stop] = step?.commands ?? [];
    expect(mkdir).toBe("mkdir -p '/sdcard/ES-DE/custom_systems'");
    expect(write).toContain("> '/sdcard/ES-DE/custom_systems/es_find_rules.xml'");
    expect(write).toContain("<entry>emudeck.retroarch/");
    expect(write).toContain("<entry>com.retroarch.aarch64/");
    expect(write).toContain("<entry>emudeck.cemu.cemu/");
    expect(write).not.toContain("dolphinemu");
    expect(stop).toBe("am force-stop org.es_de.frontend");
  });

  it("counts apps already on the device as chosen", () => {
    const device = { packages: ["com.emudeck.emudeck", "org.es_de.frontend"], esde: esde() };
    expect(rules([], device)).toMatchObject({ status: "todo" });
  });

  it("waits for ES-DE and EmuDeck to be set up on the device", () => {
    expect(rules(both, { esde: esde({ dir: "" }) })).toMatchObject({
      status: "skip",
      reason: "Open ES-DE once and finish its setup, then run setup again",
    });
    expect(rules(both, { esde: esde({ forks: [] }) })).toMatchObject({
      status: "skip",
      reason: "Go through EmuDeck on your device first, then run setup again",
    });
  });

  it("says so when it could not look, and does not call that a failure", () => {
    expect(rules(both, {})).toMatchObject({
      status: "skip",
      reason: "Couldn't look for ES-DE's folder",
    });
  });

  it("leaves a rules file of the person's own alone, and says which builds it lacks", () => {
    const own = (names: string[]) => esde({ rules: { kind: "own", names } });
    expect(rules(both, { esde: own([]) })).toMatchObject({
      status: "skip",
      reason:
        "ES-DE has a rules file of your own there, without EmuDeck's RetroArch and Cemu. bootible leaves your file alone.",
    });
    expect(rules(both, { esde: own(["RETROARCH"]) })).toMatchObject({
      status: "skip",
      reason:
        "ES-DE has a rules file of your own there, without EmuDeck's Cemu. bootible leaves your file alone.",
    });
    expect(rules(both, { esde: own(["RETROARCH"]) })?.commands).toBeUndefined();
  });

  it("is done when the person's own rules file already names every build", () => {
    const step = rules(both, {
      esde: esde({ rules: { kind: "own", names: ["CEMU", "RETROARCH"] } }),
    });
    expect(step).toMatchObject({
      status: "done",
      reason: "Your own rules file already names them",
    });
    expect(step?.commands).toBeUndefined();
  });

  it("is done when its file already names the same builds, and rewrites it when they change", () => {
    const holds = (text: string) => esde({ rules: { kind: "bootible", holds: text } });
    expect(rules(both, { esde: holds("RETROARCH CEMU") })).toMatchObject({ status: "done" });
    expect(rules(both, { esde: holds("RETROARCH") })).toMatchObject({ status: "todo" });
  });

  it("is listed in a preview with no device", () => {
    expect(rules(both, null)).toMatchObject({ status: "todo" });
  });
});

describe("buildAndroidPlan: the person's own Play Store apps", () => {
  const stardew = { package: "com.chucklefish.stardewvalley", name: "Stardew Valley" };
  const own = (device: Partial<AndroidFacts> | null, apps: string[] = []) =>
    buildAndroidPlan(config({ apps, storeApps: [stardew] }), device && facts(device));

  it("leaves one to the person, in the list at the end with the catalog's", () => {
    const steps = own({});
    expect(byId(steps, "app:store:com.chucklefish.stardewvalley")).toMatchObject({
      kind: "store",
      status: "todo",
      label: "Stardew Valley, from the Play Store",
      app: { id: "store:com.chucklefish.stardewvalley", source: { kind: "play" } },
    });
    expect(playStoreApps(steps)).toEqual([
      {
        id: "store:com.chucklefish.stardewvalley",
        name: "Stardew Valley",
        package: "com.chucklefish.stardewvalley",
        installed: false,
      },
    ]);
  });

  it("is done when the app is already on the device", () => {
    const steps = own({ packages: ["com.chucklefish.stardewvalley"] });
    expect(byId(steps, "app:store:com.chucklefish.stardewvalley")).toMatchObject({
      status: "done",
      reason: "Already on the device",
    });
    expect(playStoreApps(steps)[0]?.installed).toBe(true);
  });

  it("is listed in a preview with no device", () => {
    expect(byId(own(null), "app:store:com.chucklefish.stardewvalley")).toMatchObject({
      status: "todo",
    });
  });

  it("is not listed when bootible lists the app itself and it is not ticked there", () => {
    const steps = buildAndroidPlan(
      config({ apps: [], storeApps: [{ package: "com.authy.authy", name: "Twilio Authy" }] }),
      facts(),
    );
    expect(steps.filter((s) => s.app?.package === "com.authy.authy")).toEqual([]);
    expect(playStoreApps(steps)).toEqual([]);
  });

  it("is left to the catalog's own step when a chosen app is the same one", () => {
    const steps = buildAndroidPlan(
      config({ apps: ["chrome"], storeApps: [{ package: "com.android.chrome", name: "Chrome" }] }),
      facts(),
    );
    expect(steps.filter((s) => s.app?.package === "com.android.chrome")).toHaveLength(1);
    expect(byId(steps, "app:chrome")).toBeDefined();
  });
});
