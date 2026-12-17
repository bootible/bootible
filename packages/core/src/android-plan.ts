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
import type { AndroidConfig, AynControllerStyle } from "./android-config";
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

/** temp_abxy_layout_mode 0 = Xbox, 1 = Nintendo, with flip_button_layout set the
 *  other way and no_create_gamepad_button_layout 0: the values Handheld Toolkit
 *  writes on AYN and Retroid devices. */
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
        commands: keys.map((k) => {
          const [ns, key] = k.split("/");
          return `settings put ${ns} ${key} ${values[k]}`;
        }),
        undo: keys.map((k) => restore(k, facts?.settings[k])),
      });
    }
  }

  const unknownHow =
    "bootible can read this but doesn't know how to set it yet (needs a Thor to check)";
  if (config.ayn.performance !== "unchanged") {
    steps.push({
      id: "performance-mode",
      label: "Set the performance mode",
      kind: "settings",
      status: "skip",
      reason: notVendor ?? unknownHow,
    });
  }
  if (config.ayn.fan !== "unchanged") {
    steps.push({
      id: "fan-mode",
      label: "Set the fan mode",
      kind: "settings",
      status: "skip",
      reason: notVendor ?? unknownHow,
    });
  }
  return steps;
}

function dualScreenStep(config: AndroidConfig): AndroidStep[] {
  if (!config.dualScreenPresets || !config.apps.some((id) => DUAL_SCREEN_APPS.includes(id)))
    return [];
  return [
    {
      id: "dual-screen",
      label: "Set up dual-screen layouts",
      kind: "settings",
      status: "skip",
      reason: "Needs each emulator's settings file read off a Thor first",
    },
  ];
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
    ...appSteps(config, facts, catalog),
    ...vendorSteps(config, facts),
    ...dualScreenStep(config),
  ];
}
