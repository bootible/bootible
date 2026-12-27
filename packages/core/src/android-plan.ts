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
import {
  CHILD_PROCESS_APPS,
  DUAL_SCREEN_APPS,
  DUAL_SCREEN_SELF,
  DUAL_SCREEN_SET,
  listed,
} from "./android-config";
import {
  ANDROID_VENDORS,
  type AndroidFacts,
  type AzaharConfigFile,
  BOOTIBLE_MARKER_DIR,
  COCOON_MARKER_FILE,
  COCOON_THEME_DIR,
  OBTAINIUM_MARKER_DIR,
  OBTAINIUM_MARKER_FILE,
  type ProbedSetting,
  WALLPAPERS_DIR,
  WALLPAPERS_MARKER_FILE,
} from "./android-device";
import {
  type AndroidSource,
  androidCatalog,
  androidPackageFor,
  androidPackages,
  type CatalogApp,
} from "./catalog";
import { ESDE_FORKS, esdeRulesHold, esdeRulesLines, esdeRulesPath } from "./esde-rules";
import {
  OBTAINIUM_PACKAGE,
  obtainiumApps,
  obtainiumFollowed,
  obtainiumInstalls,
  obtainiumLink,
  obtainiumStamp,
} from "./obtainium";
import { storeAppId } from "./play-store";

export type AndroidStepKind = "install" | "store" | "settings" | "files";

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
  /** files: the files on this PC copied to the device, before the commands. */
  push?: { file: string; to: string }[];
  /** settings / files: the `adb shell` commands, in order. */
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

/** The person's own Play Store apps: theirs to install from the list at the end,
 *  like the Play Store apps bootible lists. An app bootible lists itself is left
 *  to its own step there, which only the tick in that list brings. */
function ownStoreSteps(
  config: AndroidConfig,
  facts: AndroidFacts | null,
  catalog: CatalogApp[],
): AndroidStep[] {
  const installed = new Set(facts?.packages ?? []);
  const listedPackages = androidPackages(catalog);
  return config.storeApps.flatMap((own): AndroidStep[] => {
    if (listedPackages.has(own.package)) return [];
    const id = storeAppId(own.package);
    const base = {
      id: `app:${id}`,
      app: { id, name: own.name, package: own.package, source: { kind: "play" as const } },
    };
    return installed.has(own.package)
      ? [
          {
            ...base,
            label: `${own.name} is installed`,
            kind: "install",
            status: "done",
            reason: "Already on the device",
          },
        ]
      : [
          {
            ...base,
            label: `${own.name}, from the Play Store`,
            kind: "store",
            status: "todo",
            reason: "You install this one yourself, from a list at the end.",
          },
        ];
  });
}

function appSteps(config: AndroidConfig, facts: AndroidFacts | null, catalog: CatalogApp[]) {
  const installed = new Set(facts?.packages ?? []);
  const toObtainium = obtainiumInstalls(config, facts?.packages);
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
    // Obtainium installs the apps it follows: installed here too, each would
    // need updating again in Obtainium before it managed it.
    if (toObtainium && pkg !== OBTAINIUM_PACKAGE && obtainiumFollowed(android)) return [];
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

/** Azahar's "Single Screen" landscape layout: the game fills the main screen. */
const AZAHAR_SINGLE_SCREEN = "1";
/** Azahar's "Opposite Screen" for the second display: it shows whichever screen
 *  the main one doesn't. It is Azahar's default (SecondaryDisplayLayout in its
 *  src/common/settings.h), but a person may have changed it, so it is set too. */
const AZAHAR_OPPOSITE_SCREEN = "4";

/** Rewrite one line of an Azahar settings file. The path goes inside single
 *  quotes, so the caller leaves out a path that has one. */
function azaharSetCommand(path: string, key: string, value: string): string {
  return `sed -i 's/^${key} *=.*/${key} = ${value}/' '${path}'`;
}

/** The commands that take a settings file to `layout` and `second`, for the
 *  lines of it that are not as bootible sets them. */
function azaharCommands(file: AzaharConfigFile, layout: string, second: string): string[] {
  return [
    ...(file.layout === AZAHAR_SINGLE_SCREEN
      ? []
      : [azaharSetCommand(file.path, "layout_option", layout)]),
    ...(file.second === AZAHAR_OPPOSITE_SCREEN
      ? []
      : [azaharSetCommand(file.path, "secondary_display_layout", second)]),
  ];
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
  const change =
    files?.filter(
      (f) => f.layout !== AZAHAR_SINGLE_SCREEN || f.second !== AZAHAR_OPPOSITE_SCREEN,
    ) ?? [];
  if (files && !change.length) return { status: "done", reason: "Already set" };
  return {
    status: "todo",
    reason: "Game on the top screen, touch screen on the bottom",
    // Azahar writes its settings back when it closes, so it is stopped first.
    commands: [
      `am force-stop ${pkg}`,
      ...change.flatMap((f) => azaharCommands(f, AZAHAR_SINGLE_SCREEN, AZAHAR_OPPOSITE_SCREEN)),
    ],
    undo: [`am force-stop ${pkg}`, ...change.flatMap((f) => azaharCommands(f, f.layout, f.second))],
  };
}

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
      if (DUAL_SCREEN_SET.includes(app.id) && app.android) {
        const pkg = androidPackageFor(app.android, facts?.abis ?? []);
        return { ...step, ...azaharStep(name, pkg, facts) };
      }
      // Nothing to set is nothing left to do, not a step passed over.
      if (DUAL_SCREEN_SELF.includes(app.id)) {
        return {
          ...step,
          status: "done" as const,
          reason: "Uses both screens without being set",
        };
      }
      return {
        ...step,
        status: "skip" as const,
        reason: "Not worked out on a real device yet",
      };
    });
}

/** What is known about the picture files on this PC, by path: a short hash of the
 *  file's contents, or null when the file is not there. A path that is absent was
 *  not looked at (a preview with no file access). */
export type FileStamps = Readonly<Record<string, string | null>>;

/** The picture types the app's file chooser offers; Cocoon is given the file as
 *  it is, under a name with the same ending. */
const PICTURE_ENDINGS = ["png", "jpg", "jpeg", "bmp"] as const;

const fileName = (path: string): string => path.split(/[\\/]/).pop() || path;

/** Cocoon's own names for its two screens' backgrounds. */
const COCOON_SCREENS = [
  { side: "top", file: "main", key: "wallpaper_main" },
  { side: "bottom", file: "external", key: "wallpaper_external" },
] as const;

/** Write text to a file on the device. The text goes inside single quotes, so it
 *  must hold none. */
function writeFileCommand(path: string, text: string): string {
  return `printf '%s' '${text}' > '${path}'`;
}

/** A chosen picture that can be copied: its ending, and the short hash of its
 *  contents when the file was read. */
interface ReadPicture {
  side: "top" | "bottom";
  path: string;
  ending: string;
  stamp: string | undefined;
}

/** The chosen pictures as they can be copied, or why one of them can't be. */
function readPictures<T extends { side: "top" | "bottom"; path: string }>(
  chosen: readonly T[],
  stamps: FileStamps,
): { pictures: (T & ReadPicture)[] } | { problem: string } {
  const pictures: (T & ReadPicture)[] = [];
  for (const picture of chosen) {
    const name = fileName(picture.path);
    const ending = name.includes(".") ? (name.split(".").pop() ?? "").toLowerCase() : "";
    if (!PICTURE_ENDINGS.some((e) => e === ending)) {
      return { problem: `${name} is not a PNG, JPG or BMP picture` };
    }
    const stamp = stamps[picture.path];
    if (stamp === null) {
      return { problem: `${name} is not on this computer. Choose it again on the Save step.` };
    }
    pictures.push({ ...picture, ending, stamp });
  }
  return { pictures };
}

/** The mark left beside copied pictures: each screen's hash, or "-" for a screen
 *  with no picture. "" when a file was not read, so no mark can be made. */
function picturesMark(pictures: readonly ReadPicture[]): string {
  const stampOf = (side: "top" | "bottom"): string | undefined => {
    const picture = pictures.find((p) => p.side === side);
    return picture ? picture.stamp : "-";
  };
  const top = stampOf("top");
  const bottom = stampOf("bottom");
  return top && bottom ? `top=${top} bottom=${bottom}` : "";
}

/** The chosen backgrounds go into a folder in Pictures as top and bottom, where
 *  the picture chooser of any home app finds them: someone with a look of their
 *  own picks them there. Android's index of pictures is told about each. */
function wallpaperStep(
  config: AndroidConfig,
  facts: AndroidFacts | null,
  stamps: FileStamps,
): AndroidStep[] {
  const chosen = (["top", "bottom"] as const).flatMap((side) => {
    const path = config.cocoonBackgrounds[side];
    return path ? [{ side, path }] : [];
  });
  if (!chosen.length) return [];
  const step = {
    id: "wallpaper-pictures",
    label: "Put your backgrounds in Pictures/wallpapers",
    kind: "files" as const,
  };
  const skip = (reason: string): AndroidStep[] => [{ ...step, status: "skip", reason }];

  const read = readPictures(chosen, stamps);
  if ("problem" in read) return skip(read.problem);
  const pictures = read.pictures.map((p) => ({ ...p, target: `${p.side}.${p.ending}` }));
  if (facts && !facts.wallpapers) return skip("Couldn't look in the Pictures folder");

  const marker = picturesMark(pictures);
  const held = facts?.wallpapers;
  if (marker && held?.marker === marker && pictures.every((p) => held.files.includes(p.target))) {
    return [{ ...step, status: "done", reason: "Already there" }];
  }

  // bootible's own names only: a picture of the person's in the folder stays.
  const stale = (["top", "bottom"] as const).flatMap((side) =>
    PICTURE_ENDINGS.map((e) => `${side}.${e}`).filter(
      (target) => !pictures.some((p) => p.target === target),
    ),
  );
  return [
    {
      ...step,
      status: "todo",
      reason: "Choose them from there in your home app's background setting",
      push: pictures.map((p) => ({ file: p.path, to: `${WALLPAPERS_DIR}/${p.target}` })),
      commands: [
        `rm -f ${stale.map((target) => `'${WALLPAPERS_DIR}/${target}'`).join(" ")}`,
        ...(marker
          ? [`mkdir -p '${BOOTIBLE_MARKER_DIR}'`, writeFileCommand(WALLPAPERS_MARKER_FILE, marker)]
          : []),
        ...pictures.map(
          (p) =>
            `am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d 'file://${WALLPAPERS_DIR}/${p.target}'`,
        ),
      ],
    },
  ];
}

/** Cocoon shows a picture behind each of its two home screens, and takes them
 *  from a theme: a folder holding the pictures and a file that names them. Themes
 *  it finds in its folder are listed in its theme picker, where the person picks
 *  one. It only looks when it starts, so it is stopped after the copy. (Read off
 *  and tried on a Thor with Cocoon Beta 3.13.) */
function cocoonStep(
  config: AndroidConfig,
  facts: AndroidFacts | null,
  catalog: CatalogApp[],
  stamps: FileStamps,
): AndroidStep[] {
  const chosen = COCOON_SCREENS.flatMap((screen) => {
    const path = config.cocoonBackgrounds[screen.side];
    return path ? [{ ...screen, path }] : [];
  });
  if (!chosen.length) return [];
  const step = {
    id: "cocoon-backgrounds",
    label: "Add your backgrounds to Cocoon",
    kind: "files" as const,
  };
  const skip = (reason: string): AndroidStep[] => [{ ...step, status: "skip", reason }];

  const cocoon = catalog.find((a) => a.id === "cocoon")?.android;
  if (!cocoon) return skip("Cocoon is not in bootible's apps for this device");
  const pkg = androidPackageFor(cocoon, facts?.abis ?? []);
  // Neither there nor picked: the pictures are in Pictures/wallpapers all the
  // same, so Cocoon has no part in this run.
  if (facts && !facts.packages.includes(pkg) && !config.apps.includes("cocoon")) return [];

  const read = readPictures(chosen, stamps);
  // The Pictures step says why a picture can't be copied; said once.
  if ("problem" in read) return [];
  const pictures = read.pictures.map((p) => ({ ...p, target: `${p.file}.${p.ending}` }));

  if (facts && !facts.cocoon) return skip("Couldn't look for Cocoon's folder");
  if (facts && !facts.cocoon?.themes) {
    return skip("Open Cocoon once and finish its setup, then run setup again");
  }

  const marker = picturesMark(pictures);
  if (marker && facts?.cocoon?.marker === marker) {
    return [{ ...step, status: "done", reason: "Already there" }];
  }

  const walls = `${COCOON_THEME_DIR}/wallpapers`;
  // A picture from an earlier run under another ending, or for a screen that no
  // longer has one, is removed so the theme holds only what was chosen.
  const stale = COCOON_SCREENS.flatMap((screen) =>
    PICTURE_ENDINGS.map((e) => `${screen.file}.${e}`).filter(
      (target) => !pictures.some((p) => p.target === target),
    ),
  );
  const theme = {
    name: "bootible",
    author: "bootible",
    version: "1.0",
    description: "Your top and bottom screen backgrounds.",
    theme_mode: "dark",
    ...Object.fromEntries(pictures.map((p) => [p.key, p.target])),
    asset_refs: [],
  };
  return [
    {
      ...step,
      status: "todo",
      reason: "Pick the bootible theme in Cocoon's theme picker to use them",
      push: pictures.map((p) => ({ file: p.path, to: `${walls}/${p.target}` })),
      commands: [
        `rm -f ${stale.map((target) => `'${walls}/${target}'`).join(" ")}`,
        writeFileCommand(`${COCOON_THEME_DIR}/theme.json`, JSON.stringify(theme)),
        ...(marker ? [writeFileCommand(COCOON_MARKER_FILE, marker)] : []),
        `am force-stop ${pkg}`,
        "am start -a android.intent.action.MAIN -c android.intent.category.HOME --display 0",
      ],
    },
  ];
}

/** Hand Obtainium the chosen apps it can follow and the person's own links, to
 *  install and keep up to date: bootible installs none of them itself. It
 *  shows the list and waits for Continue, so the step only opens it. A mark on
 *  the device says which list was last sent: sending the same one again would
 *  only ask to overwrite what is there. */
function obtainiumStep(
  config: AndroidConfig,
  facts: AndroidFacts | null,
  catalog: CatalogApp[],
): AndroidStep[] {
  if (!config.obtainium.seed) return [];
  const apps = obtainiumApps(config, catalog, facts?.abis ?? []);
  // Obtainium alone is nothing to hand over.
  if (!apps.some((a) => a.id !== OBTAINIUM_PACKAGE)) return [];
  const step = {
    id: "obtainium-apps",
    label: `Give Obtainium your ${apps.length} apps to install and keep up to date`,
    kind: "settings" as const,
  };
  if (!config.apps.includes("obtainium") && !facts?.packages.includes(OBTAINIUM_PACKAGE)) {
    return [
      { ...step, status: "skip", reason: "Obtainium does this. Pick Obtainium in your apps." },
    ];
  }
  const stamp = obtainiumStamp(apps);
  if (facts?.obtainiumMarker === stamp) {
    return [{ ...step, status: "done", reason: "Already given this list" }];
  }
  return [
    {
      ...step,
      status: "todo",
      reason:
        "Tap Continue in Obtainium on your device, then install each app from its list. Android asks once to let Obtainium install apps: allow it",
      commands: [
        `am start -a android.intent.action.VIEW -d '${obtainiumLink(apps)}' -p ${OBTAINIUM_PACKAGE}`,
        `mkdir -p ${OBTAINIUM_MARKER_DIR}`,
        writeFileCommand(OBTAINIUM_MARKER_FILE, stamp),
      ],
    },
  ];
}

/** Write lines to a file on the device. Each goes inside single quotes, so none
 *  may hold one. */
function writeLinesCommand(path: string, lines: readonly string[]): string {
  return `printf '%s\\n' ${lines.map((line) => `'${line}'`).join(" ")} > '${path}'`;
}

/** Point ES-DE at the emulators EmuDeck installed as its own builds, which ES-DE
 *  does not know by name. Both have to be set up on the device first: ES-DE makes
 *  its folder on its first run, and EmuDeck installs its builds when the person
 *  goes through it. Only builds the device says it has are written. */
function esdeRulesStep(
  config: AndroidConfig,
  facts: AndroidFacts | null,
  catalog: CatalogApp[],
): AndroidStep[] {
  const packageOf = (id: string): string | undefined => {
    const android = catalog.find((a) => a.id === id)?.android;
    return android ? androidPackageFor(android, facts?.abis ?? []) : undefined;
  };
  const wanted = (id: string): boolean => {
    const pkg = packageOf(id);
    return config.apps.includes(id) || (pkg !== undefined && !!facts?.packages.includes(pkg));
  };
  if (!wanted("emudeck") || !wanted("esde")) return [];
  const step = {
    id: "esde-emudeck-rules",
    label: "Point ES-DE at the emulators EmuDeck installed",
    kind: "files" as const,
  };
  const skip = (reason: string): AndroidStep[] => [{ ...step, status: "skip", reason }];
  if (!facts) return [{ ...step, status: "todo" }];
  const esde = facts.esde;
  if (!esde) return skip("Couldn't look for ES-DE's folder");
  if (!esde.dir) return skip("Open ES-DE once and finish its setup, then run setup again");
  if (!esde.forks.length) {
    return skip("Go through EmuDeck on your device first, then run setup again");
  }
  if (esde.rules.kind === "own") {
    const named = esde.rules.names;
    const lacking = ESDE_FORKS.filter(
      (f) => esde.forks.includes(f.emulator) && !named.includes(f.emulator),
    ).map((f) => f.name);
    if (!lacking.length) {
      return [{ ...step, status: "done", reason: "Your own rules file already names them" }];
    }
    return skip(
      `ES-DE has a rules file of your own there, without EmuDeck's ${listed(lacking)}. bootible leaves your file alone.`,
    );
  }
  if (esdeRulesHold(esde, esde.forks)) {
    return [{ ...step, status: "done", reason: "Already there" }];
  }
  const names = ESDE_FORKS.filter((f) => esde.forks.includes(f.emulator)).map((f) => f.name);
  const pkg = packageOf("esde");
  return [
    {
      ...step,
      status: "todo",
      reason: `For ${names.join(", ")}. ES-DE reads it the next time it opens.`,
      commands: [
        `mkdir -p '${esde.dir}/custom_systems'`,
        writeLinesCommand(esdeRulesPath(esde.dir), esdeRulesLines(esde.forks)),
        ...(pkg ? [`am force-stop ${pkg}`] : []),
      ],
    },
  ];
}

/** The steps for this setup. `facts` is null when no device is connected: the
 *  plan then lists everything as to-do, for a preview. `stamps` says which chosen
 *  picture files are on this PC. */
export function buildAndroidPlan(
  config: AndroidConfig,
  facts: AndroidFacts | null,
  catalog: CatalogApp[] = androidCatalog(),
  stamps: FileStamps = {},
): AndroidStep[] {
  return [
    ...childProcessStep(config, facts),
    ...autoRotateStep(config, facts),
    ...appSteps(config, facts, catalog),
    ...ownStoreSteps(config, facts, catalog),
    ...vendorSteps(config, facts),
    ...dualScreenSteps(config, facts, catalog),
    ...wallpaperStep(config, facts, stamps),
    ...cocoonStep(config, facts, catalog, stamps),
    ...obtainiumStep(config, facts, catalog),
    ...esdeRulesStep(config, facts, catalog),
  ];
}
