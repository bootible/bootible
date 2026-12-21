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
import { DEFAULT_ANDROID_CONFIG, DUAL_SCREEN_APPS } from "./android-config";
import { ANDROID_VENDORS } from "./android-device";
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
  vendors: Record<string, { name: string; settingsPackage: string }>;
  vendorPageHosts: string[];
  obtainium: AndroidExportObtainium;
}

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
    vendors: { ...ANDROID_VENDORS },
    vendorPageHosts: [...VENDOR_PAGE_HOSTS],
    obtainium: {
      app: OBTAINIUM_APP_ID,
      package: OBTAINIUM_PACKAGE,
      label: OBTAINIUM_SEED_LABEL,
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
