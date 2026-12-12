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
import { ANDROID_GROUP_NOTES, DEFAULT_ANDROID_CONFIG, DUAL_SCREEN_APPS } from "./android-config";
import { ANDROID_VENDORS } from "./android-device";
import { VENDOR_PAGE_HOSTS } from "./android-sources";
import { type AndroidInstall, androidCatalog, groupByCategory } from "./catalog";
import type { DeviceAdbDetect, DeviceEntry } from "./registry";

/** Bumped when the shape changes in a way an older app can't read. */
export const ANDROID_EXPORT_SCHEMA = 1;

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
}

/** The export for this registry (every entry with an `adb_detect` block). */
export function androidExport(registry: readonly DeviceEntry[]): AndroidExport {
  return {
    schema: ANDROID_EXPORT_SCHEMA,
    groups: groupByCategory(androidCatalog()).map((g) => ({
      id: g.meta.id,
      label: g.meta.label,
      notes: [g.meta.note, ANDROID_GROUP_NOTES[g.category]].filter(
        (n): n is string => typeof n === "string",
      ),
      apps: g.apps.flatMap((a) =>
        a.android
          ? [
              {
                id: a.id,
                name: a.name,
                ...(a.desc ? { desc: a.desc } : {}),
                ...(a.note ? { note: a.note } : {}),
                recommended: Boolean(a.recommended),
                dualScreen: DUAL_SCREEN_APPS.includes(a.id),
                android: a.android,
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
  };
}

/** The file's text: two-space JSON with a final newline. */
export function androidExportText(registry: readonly DeviceEntry[]): string {
  return `${JSON.stringify(androidExport(registry), null, 2)}\n`;
}
