/**
 * The Android handheld config (AYN Thor first): what the desktop app collects for
 * an android-host device, pushed over ADB from the PC. There is no executor yet —
 * this is the shape the picker screens fill and profiles save, so a profile built
 * now applies unchanged once the executor exists. See docs/v2/research-ayn-thor.md.
 *
 * Pure data, no Node imports: the renderer value-imports it via
 * "@bootible/core/browser".
 */
import { androidCatalog, androidPackages, recommendedOnAndroid } from "./catalog";
import { type ObtainiumAccess, obtainiumAccess, parseRepoLink } from "./obtainium";
import { normalizeStoreApps, type StoreApp } from "./play-store";

/** A Thor Settings choice; "unchanged" leaves the device's own setting alone. */
export type AynPerformanceMode = "unchanged" | "standard" | "medium" | "high";
export type AynFanMode = "unchanged" | "quiet" | "smart" | "sports";
/** Face-button layout: Xbox (A at the bottom) or Nintendo (A on the right). */
export type AynControllerStyle = "unchanged" | "xbox" | "nintendo";

/** Android's Auto-rotate screen switch; "unchanged" leaves it alone. */
export type AutoRotate = "unchanged" | "off" | "on";

/** AYN's own settings (Thor Settings), written over ADB (android-plan.ts). */
export interface AynSettings {
  performance: AynPerformanceMode;
  fan: AynFanMode;
  controllerStyle: AynControllerStyle;
}

/** A picture path on this PC for each of Cocoon's screens; "" leaves that screen
 *  as Cocoon has it. */
export interface CocoonBackgrounds {
  top: string;
  bottom: string;
}

/** The id a picture for one of Cocoon's screens is kept under in the person's
 *  bootible account, from the SHA-256 of the file (hex). Made from the contents,
 *  so the same picture is kept once and two different ones never share an id. */
export function cocoonPictureId(sha256: string): string {
  return `cocoon-${sha256.slice(0, 32).toLowerCase()}`;
}

const COCOON_PICTURE_ID = /^cocoon-[0-9a-f]{32}$/;

/** What Obtainium, the app that keeps apps up to date, is given. Its tokens
 *  are passwords: a profile keeps them with its other secrets, never among its
 *  choices, so they are here only while a setup is being made or run. */
export interface ObtainiumSeed extends ObtainiumAccess {
  /** Hand Obtainium the chosen apps it can follow, so they stay up to date. */
  seed: boolean;
  /** More projects for Obtainium to follow and install: GitHub or GitLab project
   *  addresses, as many as the person likes. */
  links: string[];
}

export interface AndroidConfig {
  /** Chosen catalog ids — each must have an Android build (see androidCatalog). */
  apps: string[];
  /** Set the dual-screen layout in the chosen DS / 3DS / Wii U emulators (game on
   *  the top screen, touch screen or gamepad on the bottom). */
  dualScreenPresets: boolean;
  /** Turn off Android's child-process limit (the "phantom process" killer, Android
   *  12+), which ends Wine / Proton sessions that fork many processes. Over ADB:
   *  `settings put global settings_enable_monitor_phantom_procs false`. */
  liftChildProcessLimit: boolean;
  /** Android's own Auto-rotate screen switch. Off holds the screen the way the
   *  handheld is built, so nothing turns when the device is tilted. Over ADB:
   *  `settings put system accelerometer_rotation 0`. */
  autoRotate: AutoRotate;
  ayn: AynSettings;
  /** Pictures on this PC shown behind Cocoon's home screens: one for the top
   *  screen, one for the bottom, "" for none. Copied over ADB as a Cocoon theme. */
  cocoonBackgrounds: CocoonBackgrounds;
  /** The same two pictures as the person's bootible account keeps them (see
   *  cocoonPictureId); "" for a picture that is not kept there. A path means
   *  something only on the PC it was chosen on; these mean the same on any PC
   *  and on the handheld itself. */
  cocoonBackgroundFiles: CocoonBackgrounds;
  obtainium: ObtainiumSeed;
  /** Play Store apps the person named that bootible doesn't list. Each gets an
   *  Install button at the end, which opens its Play Store page on the device. */
  storeApps: StoreApp[];
  /** The APK file on this PC for each chosen bring-your-own app (source kind
   *  "byo"), by catalog id. */
  apkFiles: Record<string, string>;
}

/** The emulators the dual-screen presets apply to (bottom screen = DS touch screen,
 *  3DS lower screen, Wii U GamePad). */
export const DUAL_SCREEN_APPS: readonly string[] = [
  "melonds",
  "watermelonds",
  "azahar",
  "azahar-rf",
  "cemu",
];

/** The dual-screen emulators bootible sets a layout in (dualScreenSteps in
 *  android-plan.ts; the Android app does the same on the device). */
export const DUAL_SCREEN_SET: readonly string[] = ["azahar"];

/** The dual-screen emulators that use the second screen with nothing set (each
 *  seen on a Thor: the DS touch screen and the 3DS lower screen were on the
 *  bottom display with the emulator's settings as installed). */
export const DUAL_SCREEN_SELF: readonly string[] = ["watermelonds", "azahar-rf"];

/** "A", "A and B", "A, B and C". */
export function listed(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * What "Set up dual-screen layouts" does, in a sentence for each kind of
 * emulator: the ones bootible sets, the ones that need nothing, and the ones it
 * does not set yet. `apps` are the catalog's, for their names; an emulator the
 * catalog lacks is left out. The PC app and the Android app both show this.
 */
export function dualScreenHelp(apps: readonly { id: string; name: string }[]): string {
  // "Azahar (3DS)" reads as "Azahar" in a sentence.
  const names = (ids: readonly string[]): string[] =>
    apps.filter((a) => ids.includes(a.id)).map((a) => a.name.replace(/ \(.*\)$/, ""));
  const set = names(DUAL_SCREEN_SET);
  const self = names(DUAL_SCREEN_SELF);
  const left = names(
    DUAL_SCREEN_APPS.filter(
      (id) => !DUAL_SCREEN_SET.includes(id) && !DUAL_SCREEN_SELF.includes(id),
    ),
  );
  return [
    set.length
      ? `Sets ${listed(set)} to show the game on the top screen and the touch screen on the bottom.`
      : "",
    self.length
      ? `${listed(self)} ${self.length > 1 ? "use" : "uses"} both screens without being set.`
      : "",
    left.length ? `bootible doesn't set ${listed(left)} yet.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Apps that need the child-process limit lifted (DroidDeck's README: on Android
 *  12 and later its Steam session is killed otherwise). */
export const CHILD_PROCESS_APPS: readonly string[] = ["droiddeck"];

/** Options for the AYN settings pickers, in display order, by the names AYN's own
 *  settings use. */
export const AYN_PERFORMANCE_MODES: readonly { id: AynPerformanceMode; label: string }[] = [
  { id: "unchanged", label: "Leave as is" },
  { id: "standard", label: "Standard" },
  { id: "medium", label: "Performance" },
  { id: "high", label: "High Performance" },
];
export const AYN_FAN_MODES: readonly { id: AynFanMode; label: string }[] = [
  { id: "unchanged", label: "Leave as is" },
  { id: "quiet", label: "Quiet" },
  { id: "smart", label: "Smart" },
  { id: "sports", label: "Sport" },
];
export const AUTO_ROTATE_OPTIONS: readonly { id: AutoRotate; label: string }[] = [
  { id: "unchanged", label: "Leave as is" },
  { id: "off", label: "Off" },
  { id: "on", label: "On" },
];
export const AYN_CONTROLLER_STYLES: readonly { id: AynControllerStyle; label: string }[] = [
  { id: "unchanged", label: "Leave as is" },
  { id: "xbox", label: "Xbox layout (A at the bottom)" },
  { id: "nintendo", label: "Nintendo layout (A on the right)" },
];

/** Defaults: the recommended Android apps (Obtainium), presets on, auto-rotate
 *  off, the child-process limit and AYN settings untouched, Obtainium given the
 *  chosen apps. */
export const DEFAULT_ANDROID_CONFIG: AndroidConfig = {
  apps: androidCatalog()
    .filter(recommendedOnAndroid)
    .map((a) => a.id),
  dualScreenPresets: true,
  liftChildProcessLimit: false,
  autoRotate: "off",
  ayn: { performance: "unchanged", fan: "unchanged", controllerStyle: "unchanged" },
  cocoonBackgrounds: { top: "", bottom: "" },
  cocoonBackgroundFiles: { top: "", bottom: "" },
  obtainium: { seed: true, links: [] },
  storeApps: [],
  apkFiles: {},
};

function pick<T extends string>(value: unknown, options: readonly { id: T }[], fallback: T): T {
  return options.some((o) => o.id === value) ? (value as T) : fallback;
}

/** Fill gaps from the defaults and drop anything invalid: unknown or non-Android
 *  app ids (an app can lose its Android build), duplicates, bad setting values. */
export function normalizeAndroidConfig(partial: Partial<AndroidConfig> | undefined): AndroidConfig {
  const d = DEFAULT_ANDROID_CONFIG;
  const p = partial ?? {};
  const catalog = androidCatalog();
  const known = new Set(catalog.map((a) => a.id));
  const listedPackages = androidPackages(catalog);
  const listed = Array.isArray(p.apps)
    ? [...new Set(p.apps.filter((id) => known.has(id)))]
    : d.apps;
  // An app that adds to another (ES-DE Companion) goes when that one is not picked.
  const apps = listed.filter((id) => {
    const parent = catalog.find((a) => a.id === id)?.android?.under;
    return !parent || listed.includes(parent);
  });
  const ayn: Partial<AynSettings> = p.ayn ?? {};
  const backgrounds: Partial<CocoonBackgrounds> = p.cocoonBackgrounds ?? {};
  const kept: Partial<CocoonBackgrounds> = p.cocoonBackgroundFiles ?? {};
  // A kept picture goes with the screen's own picture: none there, none kept.
  const keptId = (side: keyof CocoonBackgrounds): string => {
    const id = kept[side];
    return typeof backgrounds[side] === "string" &&
      backgrounds[side] !== "" &&
      typeof id === "string" &&
      COCOON_PICTURE_ID.test(id)
      ? id
      : "";
  };
  const seed: Partial<ObtainiumSeed> = p.obtainium ?? {};
  const links = (Array.isArray(seed.links) ? seed.links : []).flatMap((text) => {
    const link = typeof text === "string" ? parseRepoLink(text) : null;
    return link ? [link.url] : [];
  });
  const path = (value: unknown): string => (typeof value === "string" ? value : "");
  const byo = new Set(
    androidCatalog()
      .filter((a) => a.android?.source.kind === "byo")
      .map((a) => a.id),
  );
  const apkFiles = Object.fromEntries(
    Object.entries(p.apkFiles ?? {}).filter(
      ([id, file]) => byo.has(id) && typeof file === "string" && file !== "",
    ),
  );
  return {
    apps,
    dualScreenPresets:
      typeof p.dualScreenPresets === "boolean" ? p.dualScreenPresets : d.dualScreenPresets,
    liftChildProcessLimit:
      typeof p.liftChildProcessLimit === "boolean"
        ? p.liftChildProcessLimit
        : d.liftChildProcessLimit,
    autoRotate: pick(p.autoRotate, AUTO_ROTATE_OPTIONS, d.autoRotate),
    ayn: {
      performance: pick(ayn.performance, AYN_PERFORMANCE_MODES, d.ayn.performance),
      fan: pick(ayn.fan, AYN_FAN_MODES, d.ayn.fan),
      controllerStyle: pick(ayn.controllerStyle, AYN_CONTROLLER_STYLES, d.ayn.controllerStyle),
    },
    cocoonBackgrounds: { top: path(backgrounds.top), bottom: path(backgrounds.bottom) },
    cocoonBackgroundFiles: { top: keptId("top"), bottom: keptId("bottom") },
    obtainium: {
      seed: typeof seed.seed === "boolean" ? seed.seed : d.obtainium.seed,
      links: [...new Set(links)],
      ...obtainiumAccess(seed),
    },
    // An app bootible lists is picked in that list and nowhere else: a second
    // copy here would bring it back after it was unticked there.
    storeApps: normalizeStoreApps(p.storeApps).filter((app) => !listedPackages.has(app.package)),
    apkFiles,
  };
}
