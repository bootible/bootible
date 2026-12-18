/**
 * Turn an Android setup (AndroidConfig) into the ordered steps the ADB executor
 * runs, given what was read off the device (AndroidFacts). Each step stands on its
 * own: one that fails is reported and the rest still run, the way Handheld Toolkit
 * runs its tweaks (docs/v2/research-handheld-toolkit.md, "Setup flow shape").
 *
 * A step is "done" when the device already has it, "skip" (with the reason) when
 * bootible can't or shouldn't do it, and "todo" otherwise. Nothing that bootible
 * doesn't know how to do is presented as done or as a failure.
 *
 * Every system change carries the commands that put it back, built from the value
 * read before the change, so the result can say exactly what stays changed.
 *
 * Pure, no Node imports.
 */
import type {
  AndroidConfig,
  AynControllerStyle,
  AynFanMode,
  AynPerformanceMode,
} from "./android-config";
import { CHILD_PROCESS_APPS, DUAL_SCREEN_APPS } from "./android-config";
import { ANDROID_VENDORS, type AndroidFacts, type ProbedSetting } from "./android-device";
import { type AndroidSource, androidCatalog, androidPackageFor, type CatalogApp } from "./catalog";

export type AndroidStepKind = "install" | "store" | "settings";

export interface AndroidStep {
  id: string;
  label: string;
  kind: AndroidStepKind;
  status: "todo" | "done" | "skip";
  /** Why a step is done or skipped, or what the user has to do. */
  reason?: string;
  /** install / store: the app. A store step is the user's own: the run leaves it
   *  out, and the list at the end opens the app's page when they ask. */
  app?: { id: string; name: string; package: string; source: AndroidSource };
  /** install of a bring-your-own app: the APK file the user chose. */
  file?: string;
  /** settings: the `adb shell` commands, in order. */
  commands?: string[];
  /** settings: the commands that undo it. */
  undo?: string[];
}

/** Android 12 (API 31) added the child-process limit. */
const CHILD_LIMIT_SDK = 31;

const PHANTOM = "global/settings_enable_monitor_phantom_procs" satisfies ProbedSetting;

/** `settings put` for a value read earlier, or `settings delete` if it was unset. */
function restore(setting: ProbedSetting, before: string | null | undefined): string {
  const [ns, key] = setting.split("/");
  return before == null ? `settings delete ${ns} ${key}` : `settings put ${ns} ${key} ${before}`;
}

/** Open an app's Play Store page on the device: in the Play Store itself, so a
 *  device with another store (Aurora) doesn't stop to ask which one to use. */
export function playStoreCommand(pkg: string): string {
  return `am start -a android.intent.action.VIEW -d 'market://details?id=${pkg}' -p com.android.vending`;
}

/** The apps only the Play Store has, of those picked, and whether each is on the
 *  device: the list the user works through at the end. */
export interface PlayStoreApp {
  id: string;
  name: string;
  package: string;
  installed: boolean;
}

export function playStoreApps(steps: readonly AndroidStep[]): PlayStoreApp[] {
  return steps.flatMap((s) =>
    s.app?.source.kind === "play"
      ? [
          {
            id: s.app.id,
            name: s.app.name,
            package: s.app.package,
            installed: s.status === "done",
          },
        ]
      : [],
  );
}

function appSteps(config: AndroidConfig, facts: AndroidFacts | null, catalog: CatalogApp[]) {
  const installed = new Set(facts?.packages ?? []);
  return config.apps.flatMap((id): AndroidStep[] => {
    const app = catalog.find((a) => a.id === id);
    const android = app?.android;
    if (!app || !android) return [];
    const pkg = androidPackageFor(android, facts?.abis ?? []);
    const base = {
      id: `app:${id}`,
      app: { id, name: app.name, package: pkg, source: android.source },
    };
    if (installed.has(pkg) || (android.playPackage && installed.has(android.playPackage))) {
      return [
        {
          ...base,
          label: `${app.name} is installed`,
          kind: "install",
          status: "done",
          reason: "Already on the device",
        },
      ];
    }
    if (android.source.kind === "play") {
      return [
        {
          ...base,
          label: `${app.name}, from the Play Store`,
          kind: "store",
          status: "todo",
          reason: "You install this one yourself, from a list at the end.",
        },
      ];
    }
    if (android.source.kind === "byo") {
      const file = config.apkFiles[id];
      if (!file) {
        return [
          {
            ...base,
            label: `Install ${app.name}`,
            kind: "install",
            status: "skip",
            reason: `Get the APK from ${android.source.page}, then choose it in bootible`,
          },
        ];
      }
      return [{ ...base, label: `Install ${app.name}`, kind: "install", status: "todo", file }];
    }
    return [{ ...base, label: `Install ${app.name}`, kind: "install", status: "todo" }];
  });
}

function childProcessStep(config: AndroidConfig, facts: AndroidFacts | null): AndroidStep[] {
  const wanted =
    config.liftChildProcessLimit || config.apps.some((id) => CHILD_PROCESS_APPS.includes(id));
  if (!wanted) return [];
  const step = {
    id: "child-process-limit",
    label: "Turn off the child-process limit",
    kind: "settings" as const,
  };
  if (facts?.sdk && facts.sdk < CHILD_LIMIT_SDK) {
    return [
      { ...step, status: "skip", reason: `Android ${facts.androidVersion} has no such limit` },
    ];
  }
  const before = facts?.settings[PHANTOM];
  if (before === "false") {
    return [{ ...step, status: "done", reason: "Already off" }];
  }
  return [
    {
      ...step,
      status: "todo",
      // The same three Handheld Toolkit runs: stop device_config syncing the
      // value back, raise the count, and switch the monitor off.
      commands: [
        "device_config set_sync_disabled_for_tests persistent",
        "device_config put activity_manager max_phantom_processes 2147483647",
        "settings put global settings_enable_monitor_phantom_procs false",
      ],
      undo: [
        restore(PHANTOM, before),
        "device_config delete activity_manager max_phantom_processes",
        "device_config set_sync_disabled_for_tests none",
      ],
    },
  ];
}

const AUTO_ROTATE = "system/accelerometer_rotation" satisfies ProbedSetting;

/** Android's Auto-rotate screen switch, on any Android device: one setting for
 *  the whole device (read off a Thor, which has no second one for its bottom
 *  screen). */
function autoRotateStep(config: AndroidConfig, facts: AndroidFacts | null): AndroidStep[] {
  if (config.autoRotate === "unchanged") return [];
  const value = config.autoRotate === "on" ? "1" : "0";
  const step = {
    id: "auto-rotate",
    label: `Turn ${config.autoRotate} auto-rotate`,
    kind: "settings" as const,
  };
  const before = facts?.settings[AUTO_ROTATE];
  if (before === value) {
    return [{ ...step, status: "done", reason: `Already ${config.autoRotate}` }];
  }
  return [
    {
      ...step,
      status: "todo",
      commands: [put(AUTO_ROTATE, value)],
      undo: [restore(AUTO_ROTATE, before)],
    },
  ];
}

/** temp_abxy_layout_mode 0 = Xbox, 1 = Nintendo, with flip_button_layout set the
 *  other way and no_create_gamepad_button_layout 0: what AYN's own settings write
 *  (read off a Thor), and what Handheld Toolkit writes on AYN and Retroid devices. */
const LAYOUT_VALUES: Record<Exclude<AynControllerStyle, "unchanged">, Record<string, string>> = {
  xbox: {
    "system/temp_abxy_layout_mode": "0",
    "system/flip_button_layout": "1",
    "system/no_create_gamepad_button_layout": "0",
  },
  nintendo: {
    "system/temp_abxy_layout_mode": "1",
    "system/flip_button_layout": "0",
    "system/no_create_gamepad_button_layout": "0",
  },
};

const PERFORMANCE = "system/performance_mode" satisfies ProbedSetting;
const FAN = "system/fan_mode" satisfies ProbedSetting;

/** What AYN's own settings write for each mode, read off a Thor. */
const PERFORMANCE_VALUES: Record<Exclude<AynPerformanceMode, "unchanged">, string> = {
  standard: "0",
  medium: "1",
  high: "2",
};
const FAN_VALUES: Record<Exclude<AynFanMode, "unchanged">, string> = {
  quiet: "1",
  smart: "4",
  sports: "5",
};

/** Changing the performance mode makes the firmware pick a fan mode of its own
 *  within a second, so anything that sets the fan waits for that first. */
const FIRMWARE_SETTLES = "sleep 3";

function put(setting: ProbedSetting, value: string): string {
  const [ns, key] = setting.split("/");
  return `settings put ${ns} ${key} ${value}`;
}

function performanceAndFanSteps(config: AndroidConfig, facts: AndroidFacts | null): AndroidStep[] {
  const steps: AndroidStep[] = [];
  const { performance, fan } = config.ayn;
  const notAyn =
    facts && facts.vendor !== "ayn" ? "bootible only sets this on AYN devices" : undefined;
  const before = facts?.settings ?? {};

  let performanceChanges = false;
  if (performance !== "unchanged") {
    const value = PERFORMANCE_VALUES[performance];
    const step = {
      id: "performance-mode",
      label: "Set the performance mode",
      kind: "settings" as const,
    };
    if (notAyn) steps.push({ ...step, status: "skip", reason: notAyn });
    else if (before[PERFORMANCE] === value) {
      steps.push({ ...step, status: "done", reason: "Already set" });
    } else {
      performanceChanges = true;
      steps.push({
        ...step,
        status: "todo",
        commands: [put(PERFORMANCE, value), FIRMWARE_SETTLES],
        // A Thor whose mode was never changed has no value and runs in Standard.
        undo: [
          put(PERFORMANCE, before[PERFORMANCE] ?? PERFORMANCE_VALUES.standard),
          FIRMWARE_SETTLES,
          restore(FAN, before[FAN]),
        ],
      });
    }
  }

  if (fan !== "unchanged") {
    const value = FAN_VALUES[fan];
    const step = { id: "fan-mode", label: "Set the fan mode", kind: "settings" as const };
    const high =
      performance === "unchanged"
        ? before[PERFORMANCE] === PERFORMANCE_VALUES.high
        : performance === "high";
    if (notAyn) steps.push({ ...step, status: "skip", reason: notAyn });
    else if (high && fan === "quiet") {
      steps.push({
        ...step,
        status: "skip",
        reason: "AYN doesn't allow the Quiet fan with High Performance",
      });
    } else if (!performanceChanges && before[FAN] === value) {
      steps.push({ ...step, status: "done", reason: "Already set" });
    } else {
      steps.push({
        ...step,
        status: "todo",
        commands: [put(FAN, value)],
        undo: [restore(FAN, before[FAN])],
      });
    }
  }
  return steps;
}

function vendorSteps(config: AndroidConfig, facts: AndroidFacts | null): AndroidStep[] {
  const steps: AndroidStep[] = [];
  const vendorName = facts?.vendor ? ANDROID_VENDORS[facts.vendor]?.name : undefined;
  const notVendor =
    facts && !facts.vendor ? "Only AYN and Retroid devices have this setting" : undefined;

  const style = config.ayn.controllerStyle;
  if (style !== "unchanged") {
    const step = {
      id: "controller-layout",
      label: `Set the ${style === "xbox" ? "Xbox" : "Nintendo"} button layout`,
      kind: "settings" as const,
    };
    const values = LAYOUT_VALUES[style];
    const keys = Object.keys(values) as ProbedSetting[];
    if (notVendor) steps.push({ ...step, status: "skip", reason: notVendor });
    else if (facts && keys.every((k) => facts.settings[k] === values[k])) {
      steps.push({ ...step, status: "done", reason: "Already set" });
    } else {
      steps.push({
        ...step,
        status: "todo",
        ...(vendorName ? { reason: `${vendorName} controller setting` } : {}),
        commands: keys.map((k) => put(k, values[k] as string)),
        undo: keys.map((k) => restore(k, facts?.settings[k])),
      });
    }
  }

  steps.push(...performanceAndFanSteps(config, facts));
  return steps;
}

/** Azahar's "Single Screen" landscape layout: the game fills the main screen and
 *  the second screen shows the other one ("Opposite Screen", its default). */
const AZAHAR_SINGLE_SCREEN = "1";

/** Rewrite the layout line of an Azahar settings file. The path goes inside
 *  single quotes, so the caller leaves out a path that has one. */
function azaharLayoutCommand(path: string, value: string): string {
  return `sed -i 's/^layout_option *=.*/layout_option = ${value}/' '${path}'`;
}

/** Azahar keeps its layout in a settings file in the folder the person chose the
 *  first time they opened it, so there is nothing to write until they have. */
function azaharStep(
  name: string,
  pkg: string,
  facts: AndroidFacts | null,
): Omit<AndroidStep, "id" | "label" | "kind"> {
  const files = facts?.azaharConfigs?.filter((f) => !f.path.includes("'"));
  if (facts && !files) return { status: "skip", reason: `Couldn't look for ${name}'s settings` };
  if (facts && !files?.length) {
    return {
      status: "skip",
      reason: `Open ${name} once and choose its folder, then run setup again`,
    };
  }
  const change = files?.filter((f) => f.layout !== AZAHAR_SINGLE_SCREEN) ?? [];
  if (files && !change.length) return { status: "done", reason: "Already set" };
  return {
    status: "todo",
    reason: "Game on the top screen, touch screen on the bottom",
    // Azahar writes its settings back when it closes, so it is stopped first.
    commands: [
      `am force-stop ${pkg}`,
      ...change.map((f) => azaharLayoutCommand(f.path, AZAHAR_SINGLE_SCREEN)),
    ],
    undo: [`am force-stop ${pkg}`, ...change.map((f) => azaharLayoutCommand(f.path, f.layout))],
  };
}

/** Why bootible leaves an emulator's screens alone. */
const DUAL_SCREEN_LEFT: Readonly<Record<string, string>> = {
  watermelonds: "Uses the second screen without being set",
};

function dualScreenSteps(
  config: AndroidConfig,
  facts: AndroidFacts | null,
  catalog: CatalogApp[],
): AndroidStep[] {
  if (!config.dualScreenPresets) return [];
  return catalog
    .filter((a) => config.apps.includes(a.id) && DUAL_SCREEN_APPS.includes(a.id))
    .map((app) => {
      // "Azahar (3DS)" reads as "Azahar" in a sentence.
      const name = app.name.replace(/ \(.*\)$/, "");
      const step = {
        id: `dual-screen:${app.id}`,
        label: `Use both screens in ${name}`,
        kind: "settings" as const,
      };
      if (app.id === "azahar" && app.android) {
        const pkg = androidPackageFor(app.android, facts?.abis ?? []);
        return { ...step, ...azaharStep(name, pkg, facts) };
      }
      return {
        ...step,
        status: "skip" as const,
        reason: DUAL_SCREEN_LEFT[app.id] ?? "Not worked out on a real device yet",
      };
    });
}

/** The steps for this setup. `facts` is null when no device is connected: the
 *  plan then lists everything as to-do, for a preview. */
export function buildAndroidPlan(
  config: AndroidConfig,
  facts: AndroidFacts | null,
  catalog: CatalogApp[] = androidCatalog(),
): AndroidStep[] {
  return [
    ...childProcessStep(config, facts),
    ...autoRotateStep(config, facts),
    ...appSteps(config, facts, catalog),
    ...vendorSteps(config, facts),
    ...dualScreenSteps(config, facts, catalog),
  ];
}
