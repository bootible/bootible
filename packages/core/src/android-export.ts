/**
 * The Android catalog and the Android device facts, as the JSON the native
 * Android app (android/) reads from its assets. The app does on the device what
 * the PC app does over ADB, so it reads the same catalog and rules from here
 * rather than keeping a second copy.
 *
 * scripts/export-android-catalog.ts writes it; android-export.test.ts fails when
 * the committed file is stale.
 *
 * Pure, no Node imports: the caller loads the registry.
 */
import {
  type AndroidConfig,
  AUTO_ROTATE_OPTIONS,
  AYN_CONTROLLER_STYLES,
  AYN_FAN_MODES,
  AYN_PERFORMANCE_MODES,
  CHILD_PROCESS_APPS,
  DEFAULT_ANDROID_CONFIG,
  DUAL_SCREEN_APPS,
  dualScreenHelp,
  normalizeAndroidConfig,
} from "./android-config";
import { ANDROID_VENDORS } from "./android-device";
import { buildAndroidPlan } from "./android-plan";
import { VENDOR_PAGE_HOSTS } from "./android-sources";
import {
  type AndroidInstall,
  androidCatalog,
  androidCategory,
  groupByCategory,
  recommendedOnAndroid,
} from "./catalog";
import {
  OBTAINIUM_APP_ID,
  OBTAINIUM_PACKAGE,
  OBTAINIUM_SEED_LABEL,
  type ObtainiumFollowed,
  obtainiumApps,
  obtainiumFollowed,
  obtainiumLink,
} from "./obtainium";
import type { StoreApp } from "./play-store";
import type { DeviceAdbDetect, DeviceEntry } from "./registry";

/** Bumped when the shape changes in a way an older app can't read. */
export const ANDROID_EXPORT_SCHEMA = 2;

/** Where the native app reads the export from, relative to the repo root. */
export const ANDROID_EXPORT_PATH = "android/app/src/main/assets/catalog.json";

export interface AndroidExportApp {
  id: string;
  name: string;
  desc?: string;
  note?: string;
  recommended: boolean;
  /** The bottom screen is used by this app (DS, 3DS, Wii U emulators). */
  dualScreen: boolean;
  android: AndroidInstall;
  /** How Obtainium follows it, when Obtainium is given it. */
  obtainium?: ObtainiumFollowed;
}

/** Obtainium, and the name of its one setting. */
export interface AndroidExportObtainium {
  /** Its catalog id. */
  app: string;
  package: string;
  label: string;
}

export interface AndroidExportGroup {
  id: string;
  label: string;
  notes: string[];
  apps: AndroidExportApp[];
}

export interface AndroidExportDevice {
  id: string;
  name: string;
  adbDetect: DeviceAdbDetect;
}

export interface AndroidExport {
  schema: number;
  groups: AndroidExportGroup[];
  /** Ticked when the app first opens. */
  defaultApps: string[];
  devices: AndroidExportDevice[];
  /** The devices that are not Android handhelds, so a saved profile made for one
   *  can be named ("This one is for a ROG Ally"). */
  otherDevices: { id: string; name: string }[];
  /** Apps that need Android's child-process limit turned off. */
  childProcessApps: string[];
  vendors: Record<string, { name: string; settingsPackage: string }>;
  vendorPageHosts: string[];
  obtainium: AndroidExportObtainium;
  /** The choices of each device setting, in the order and by the names the PC
   *  app shows them. */
  settings: {
    controllerStyle: AndroidExportOption[];
    performance: AndroidExportOption[];
    fan: AndroidExportOption[];
    autoRotate: AndroidExportOption[];
    /** What "Set up dual-screen layouts" does, as the PC app says it. */
    dualScreenHelp: string;
  };
}

/** One choice of a device setting. */
export interface AndroidExportOption {
  id: string;
  label: string;
}

const options = (list: readonly AndroidExportOption[]): AndroidExportOption[] =>
  list.map((o) => ({ id: o.id, label: o.label }));

/** The export for this registry (every entry with an `adb_detect` block). */
export function androidExport(registry: readonly DeviceEntry[]): AndroidExport {
  return {
    schema: ANDROID_EXPORT_SCHEMA,
    groups: groupByCategory(androidCatalog(), androidCategory).map((g) => ({
      id: g.meta.id,
      label: g.meta.label,
      notes: g.meta.note ? [g.meta.note] : [],
      apps: g.apps.flatMap((a) =>
        a.android
          ? [
              {
                id: a.id,
                name: a.name,
                ...(a.desc ? { desc: a.desc } : {}),
                ...(a.note ? { note: a.note } : {}),
                recommended: recommendedOnAndroid(a),
                dualScreen: DUAL_SCREEN_APPS.includes(a.id),
                android: a.android,
                ...followedBy(a.android),
              },
            ]
          : [],
      ),
    })),
    defaultApps: [...DEFAULT_ANDROID_CONFIG.apps],
    devices: registry
      .filter((e) => e.adb_detect)
      .map((e) => ({ id: e.id, name: e.name, adbDetect: e.adb_detect as DeviceAdbDetect }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    otherDevices: registry
      .filter((e) => !e.adb_detect)
      .map((e) => ({ id: e.id, name: e.name }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    childProcessApps: [...CHILD_PROCESS_APPS],
    vendors: { ...ANDROID_VENDORS },
    vendorPageHosts: [...VENDOR_PAGE_HOSTS],
    obtainium: {
      app: OBTAINIUM_APP_ID,
      package: OBTAINIUM_PACKAGE,
      label: OBTAINIUM_SEED_LABEL,
    },
    settings: {
      controllerStyle: options(AYN_CONTROLLER_STYLES),
      performance: options(AYN_PERFORMANCE_MODES),
      fan: options(AYN_FAN_MODES),
      autoRotate: options(AUTO_ROTATE_OPTIONS),
      dualScreenHelp: dualScreenHelp(androidCatalog()),
    },
  };
}

function followedBy(android: AndroidInstall): { obtainium?: ObtainiumFollowed } {
  const followed = obtainiumFollowed(android);
  return followed ? { obtainium: followed } : {};
}

/** The file's text: two-space JSON with a final newline. */
export function androidExportText(registry: readonly DeviceEntry[]): string {
  return `${JSON.stringify(androidExport(registry), null, 2)}\n`;
}

/** Where the native app's tests read the hand-over fixture from. */
export const OBTAINIUM_FIXTURE_PATH = "android/app/src/test/fixtures/obtainium.json";

/** One hand-over the native app must build the same way: these apps, picked on
 *  a device with these processor types, give this link. */
export interface ObtainiumFixtureCase {
  apps: string[];
  abis: string[];
  link: string;
}

/** The fixture: a few apps on the Thor's processor, then every Android app on a
 *  64-bit device, a 32-bit one and one whose processor is not known. */
export function obtainiumFixture(): ObtainiumFixtureCase[] {
  const catalog = androidCatalog();
  const all = catalog.map((a) => a.id);
  const cases: Array<[string[], string[]]> = [
    [[OBTAINIUM_APP_ID, "watermelonds", "eden", "retroarch", "chrome"], ["arm64-v8a"]],
    [all, ["arm64-v8a", "armeabi-v7a", "armeabi"]],
    [all, ["armeabi-v7a", "armeabi"]],
    [all, []],
  ];
  return cases.map(([apps, abis]) => ({
    apps,
    abis,
    link: obtainiumLink(
      obtainiumApps(
        { ...DEFAULT_ANDROID_CONFIG, apps, obtainium: { seed: true, links: [] } },
        catalog,
        abis,
      ),
    ),
  }));
}

export function obtainiumFixtureText(): string {
  return `${JSON.stringify(obtainiumFixture(), null, 2)}\n`;
}

/** Where the native app's tests read the saved-profile fixture from. */
export const PROFILES_FIXTURE_PATH = "android/app/src/test/fixtures/profiles.json";

/** One saved profile the native app must read the way the PC app does. */
export interface ProfileFixtureCase {
  what: string;
  /** The profile's choices as the account holds them (`ui_json`, parsed). */
  ui: unknown;
  /** The apps it installs, in the profile's order. */
  apps: string[];
  /** Apps it names that this catalog does not have. */
  missing: string[];
  storeApps: StoreApp[];
  obtainiumSeed: boolean;
  /** What Obtainium is handed on a 64-bit device: the apps and the person's own links. */
  obtainiumLink: string;
  /** The pictures for Cocoon's screens as the account keeps them; "" for none. */
  cocoonFiles: { top: string; bottom: string };
  /** The steps only the PC app does, by the names it gives them, in its order.
   *  Cocoon's backgrounds are not among them once the account keeps every
   *  picture: the app on the handheld then sets them itself. */
  needsPc: string[];
}

const EVERYTHING = {
  apps: [
    "obtainium",
    "azahar",
    "melonds",
    "watermelonds",
    "cemu",
    "droiddeck",
    "emudeck",
    "esde",
    "esde-companion",
    "cocoon",
    "chrome",
    "obtainium",
    "an-app-from-a-newer-bootible",
  ],
  dualScreenPresets: true,
  liftChildProcessLimit: true,
  autoRotate: "on",
  ayn: { performance: "high", fan: "sports", controllerStyle: "nintendo" },
  cocoonBackgrounds: { top: "C:\\Pictures\\top.png", bottom: "" },
  obtainium: {
    seed: true,
    links: [
      "https://github.com/someone/their-app/releases",
      "gitlab.com/another/project.git",
      "https://example.com/not/a-project-site",
      "https://github.com/someone/their-app",
    ],
  },
  storeApps: [
    { package: "com.example.game", name: "  A  Game  " },
    { package: "com.example.game", name: "The same one again" },
    { package: "not a package", name: "Left out" },
    { package: "org.example.tool" },
  ],
  apkFiles: { emudeck: "C:\\Downloads\\EmuDeck.apk" },
  somethingANewerBootibleAdded: { kept: true },
};

const PROFILE_CASES: readonly [string, unknown][] = [
  ["every setting, with an app this catalog lacks and a field it does not know", EVERYTHING],
  ["nothing saved: the defaults", {}],
  [
    "apps only, nothing for a PC to do",
    {
      apps: ["obtainium", "retroarch"],
      dualScreenPresets: false,
      liftChildProcessLimit: false,
      autoRotate: "unchanged",
      ayn: { performance: "unchanged", fan: "unchanged", controllerStyle: "unchanged" },
      cocoonBackgrounds: { top: "", bottom: "" },
      obtainium: { seed: false, links: [] },
      storeApps: [],
      apkFiles: {},
    },
  ],
  [
    "an app that adds to one that is not chosen, and an Xbox layout",
    {
      apps: ["esde-companion", "azahar", "droiddeck"],
      dualScreenPresets: true,
      autoRotate: "off",
      ayn: { controllerStyle: "xbox" },
    },
  ],
  [
    "a fan mode AYN does not allow with the performance mode",
    {
      apps: ["obtainium"],
      autoRotate: "unchanged",
      ayn: { performance: "high", fan: "quiet" },
      cocoonBackgrounds: { top: "", bottom: "D:/pictures/notes.txt" },
    },
  ],
  [
    "both pictures kept in the account: the handheld sets Cocoon's backgrounds",
    {
      apps: ["cocoon"],
      autoRotate: "unchanged",
      cocoonBackgrounds: { top: "C:\\Pictures\\red sun.png", bottom: "C:\\Pictures\\floor.JPG" },
      cocoonBackgroundFiles: {
        top: "cocoon-0123456789abcdef0123456789abcdef",
        bottom: "cocoon-fedcba9876543210fedcba9876543210",
      },
    },
  ],
  [
    "one picture kept and one only on the PC, and an id with no picture",
    {
      apps: ["cocoon"],
      autoRotate: "unchanged",
      cocoonBackgrounds: { top: "C:\\Pictures\\red sun.png", bottom: "C:\\Pictures\\floor.jpg" },
      cocoonBackgroundFiles: { top: "cocoon-0123456789abcdef0123456789abcdef", bottom: "apk-esde" },
    },
  ],
  [
    "a kept picture's id beside a screen with no picture",
    {
      apps: ["cocoon"],
      autoRotate: "unchanged",
      cocoonBackgrounds: { top: "", bottom: "" },
      cocoonBackgroundFiles: { top: "cocoon-0123456789abcdef0123456789abcdef", bottom: "" },
    },
  ],
  [
    "values of the wrong kind",
    {
      apps: "obtainium",
      dualScreenPresets: "yes",
      liftChildProcessLimit: 1,
      autoRotate: 7,
      ayn: null,
      cocoonBackgrounds: { top: 3 },
      obtainium: { seed: "no", links: "https://github.com/a/b" },
      storeApps: { package: "com.example.game" },
    },
  ],
];

/** True when the account keeps the picture of every screen that has one. */
function picturesKept(config: AndroidConfig): boolean {
  const sides = ["top", "bottom"] as const;
  return sides.every(
    (side) => !config.cocoonBackgrounds[side] || config.cocoonBackgroundFiles[side] !== "",
  );
}

/** The fixture: what each example profile means, worked out by the code the PC
 *  app runs. */
export function profilesFixture(): ProfileFixtureCase[] {
  const catalog = androidCatalog();
  const known = new Set(catalog.map((a) => a.id));
  return PROFILE_CASES.map(([what, ui]) => {
    const config = normalizeAndroidConfig(ui as Parameters<typeof normalizeAndroidConfig>[0]);
    const listed = (ui as { apps?: unknown }).apps;
    const missing = Array.isArray(listed)
      ? [...new Set(listed.filter((id): id is string => typeof id === "string" && !known.has(id)))]
      : [];
    return {
      what,
      ui,
      apps: config.apps,
      missing,
      storeApps: config.storeApps,
      obtainiumSeed: config.obtainium.seed,
      obtainiumLink: obtainiumLink(obtainiumApps(config, catalog, ["arm64-v8a"])),
      cocoonFiles: config.cocoonBackgroundFiles,
      needsPc: buildAndroidPlan(config, null, catalog)
        .filter((s) => s.kind !== "install" && s.kind !== "store" && s.status === "todo")
        .filter((s) => s.id !== "obtainium-apps")
        // The app on the handheld sets the dual-screen layouts itself.
        .filter((s) => !s.id.startsWith("dual-screen:"))
        .filter((s) => s.id !== "cocoon-backgrounds" || !picturesKept(config))
        .map((s) => s.label),
    };
  });
}

export function profilesFixtureText(): string {
  return `${JSON.stringify(profilesFixture(), null, 2)}\n`;
}
