import type { ApkAccountState } from "@bootible/core";
import {
  AUTO_ROTATE_OPTIONS,
  AYN_CONTROLLER_STYLES,
  AYN_FAN_MODES,
  AYN_PERFORMANCE_MODES,
  CHILD_PROCESS_APPS,
  DUAL_SCREEN_APPS,
  parseRepoLink,
  STORE_APPS_LIMIT,
} from "@bootible/core/browser";
import type { MediaMethod } from "../../components/MediaBuilder";
import type { Capabilities } from "../../lib/capabilities";
import { type DeviceAdapter, registerAdapter, type SummaryRow } from "../../lib/device-adapter";
import { thisComputer } from "../../lib/host";
import { session } from "../../lib/session";
import { androidPickers, pickedAndroid } from "./pickers";
import { androidApps, androidProfile, androidState, loadAndroidApps, setAndroidApp } from "./state";

// The Android handheld adapter: it binds the shared wizard screens to
// androidState and declares what an Android handheld can do. Its setup is not
// written to a drive: it is applied from this PC over a USB cable (ADB), so its
// last step is the shared UsbSetupFlow. No screen knows it is showing Android.

const device = (): string => session.deviceName || "device";

/** The chosen apps that need a file from the user. */
const ownApkApps = () =>
  androidApps().filter((app) => app.source === "byo" && androidState.apps.includes(app.id));

const fileName = (path: string): string => path.split(/[\\/]/).pop() || path;

/** Look a typed line up on the Play Store and put the app on the person's list.
 *  Null when it is there; otherwise why not, for the person. */
async function addStoreApp(line: string): Promise<string | null> {
  const api = window.bootible?.android;
  if (!api?.lookUpStoreApp) return "bootible can't look apps up from here.";
  if (androidState.storeApps.length >= STORE_APPS_LIMIT) {
    return `The list holds ${STORE_APPS_LIMIT} apps at most. Remove one to add another.`;
  }
  const found = await api.lookUpStoreApp(line);
  if (!found.ok) {
    return found.reason === "missing"
      ? `The Play Store has no app for "${line}". Check the spelling, or paste the app's Play Store link.`
      : `Couldn't reach the Play Store to look up "${line}". Check your internet connection, then press Find apps again.`;
  }
  if (!androidState.storeApps.some((app) => app.package === found.app.package)) {
    androidState.storeApps = [...androidState.storeApps, found.app];
  }
  return null;
}

/** Where an APK stands with the person's bootible account, in words. */
function accountWords(state: ApkAccountState | undefined, chosen: boolean): string {
  if (state === "kept") {
    return chosen
      ? "Kept in your bootible account, so any computer you sign in on can install it."
      : "In your bootible account. bootible fetches it when it sets up your device.";
  }
  if (!chosen || !state || state === "not-kept") return "";
  const why: Record<Exclude<ApkAccountState, "kept" | "not-kept">, string> = {
    "signed-out": "Sign in to keep it in your bootible account.",
    locked: "Unlock your bootible account to keep it there.",
    unavailable: "bootible can't keep files in accounts yet.",
    "over-limit": "It is too big for your bootible account, or the account is full.",
    failed: "Couldn't reach your bootible account. bootible tries again next time.",
  };
  return `It is only on ${thisComputer()}. ${why[state]}`;
}

/** The pictures Cocoon shows behind its two home screens. */
function images(): Capabilities["images"] {
  const picked = androidState.apps.includes("cocoon");
  return {
    title: "Personalise",
    note: `Shown in Cocoon, the home app for two screens. bootible adds them as a theme called bootible, which you then pick in Cocoon.${picked ? "" : " Pick Cocoon in your apps to use these."}`,
    items: [
      {
        label: "Choose top screen background…",
        path: androidState.cocoonBackgrounds.top,
        set: (path) => {
          androidState.cocoonBackgrounds.top = path;
        },
      },
      {
        label: "Choose bottom screen background…",
        path: androidState.cocoonBackgrounds.bottom,
        set: (path) => {
          androidState.cocoonBackgrounds.bottom = path;
        },
      },
    ],
  };
}

const names = (ids: readonly string[]): string =>
  androidApps()
    .filter((app) => ids.includes(app.id))
    .map((app) => app.name)
    .join(", ");

function configure(): Partial<Capabilities> {
  return {
    profileLoad: androidProfile,
    pickers: {
      title: "Apps and emulators",
      rows: [
        {
          kind: "apps",
          label: "Apps",
          desc: "App stores, launchers, game streaming, browsers, media and more, grouped by category.",
          count: () => pickedAndroid("apps"),
        },
        {
          kind: "emulators",
          label: "Emulators",
          desc: "EmuDeck (sets emulators up for you) or the emulators you pick, or both. Bring your own legally owned backups.",
          count: () => pickedAndroid("emulators"),
        },
      ],
    },
    files: {
      title: "Your own APKs",
      note: "These apps aren't free downloads. Get the APK yourself, then choose the file here; bootible installs it over USB.",
      // Every app that needs a file is offered, so choosing one can pick the app.
      items: androidApps()
        .filter((app) => app.source === "byo")
        .map((app) => ({
          id: app.id,
          label: app.name,
          path: androidState.apkFiles[app.id] ?? "",
          emptyHint: () =>
            androidState.apps.includes(app.id)
              ? `No file chosen yet, so bootible skips ${app.name}.`
              : `Not picked. Choosing its APK adds ${app.name} to your apps.`,
          source: app.page ? { label: `Get ${app.name}`, url: app.page } : undefined,
          chooseLabel: "Choose APK…",
          browse: async () => (await window.bootible?.android?.browseApk(app.name)) ?? null,
          set: (path: string) => {
            if (path) {
              androidState.apkFiles[app.id] = path;
              // Choosing the file is choosing the app.
              setAndroidApp(app.id, true);
            } else {
              delete androidState.apkFiles[app.id];
              void window.bootible?.android?.forgetApk(app.id);
            }
          },
          account: async (path: string) =>
            accountWords(await window.bootible?.android?.keepApk(app.id, path), path !== ""),
        })),
    },
    options: {
      groups: [
        {
          title: "Dual screen",
          rows: [
            {
              label: "Set up dual-screen layouts",
              desc: `Game on the top screen, touch screen or GamePad on the bottom, in whichever of these you pick: ${names(DUAL_SCREEN_APPS)}.`,
              checked: androidState.dualScreenPresets,
              onChange: (on) => {
                androidState.dualScreenPresets = on;
              },
            },
          ],
        },
        {
          title: "Updates",
          rows: [
            {
              label: "Keep apps up to date with Obtainium",
              desc: "Gives Obtainium, an app that updates apps from where their makers release them, the list of what you picked. You tap Continue once on the device.",
              checked: androidState.obtainium.seed,
              onChange: (on) => {
                androidState.obtainium.seed = on;
              },
            },
          ],
        },
        {
          title: "Android",
          rows: [
            {
              label: "Let games run many processes",
              desc: `Turns off Android's child-process limit, which ends Steam, Proton and Wine sessions. ${names(CHILD_PROCESS_APPS)} needs this; picking it turns this on.`,
              changes: "adb: settings_enable_monitor_phantom_procs off",
              checked: androidState.liftChildProcessLimit,
              onChange: (on) => {
                androidState.liftChildProcessLimit = on;
              },
            },
          ],
        },
      ],
    },
    lines: {
      title: "More apps from GitHub or GitLab",
      note: "Apps bootible doesn't list. Obtainium gets each one, and you tap its download arrow there to install it. Needs Obtainium picked and its switch on.",
      label: "Project links",
      help: "One link per line, as many as you like.",
      placeholder: "https://github.com/owner/project",
      value: androidState.obtainium.links,
      set: (lines) => {
        androidState.obtainium.links = lines;
      },
      valid: (line) => parseRepoLink(line) !== null,
      invalidMessage: (lines) =>
        `Not a GitHub or GitLab project link, so left out: ${lines.join(", ")}`,
    },
    lookups: {
      title: "More apps from the Play Store",
      note: `Apps bootible doesn't list. bootible can't install from the Play Store itself, so each one gets an Install button at the end of setup that opens its page on your ${device()}.`,
      label: "App names or Play Store links",
      help: "One per line. bootible looks each one up on the Play Store and lists what it found, so you can check it is the right app.",
      placeholder: "Stardew Valley",
      findLabel: "Find apps",
      available: () => !!window.bootible?.android?.lookUpStoreApp,
      items: () =>
        androidState.storeApps.map((app) => ({
          id: app.package,
          label: app.name,
          sublabel: app.package,
        })),
      listLabel: (count) =>
        count === 1
          ? "1 app to install from the Play Store"
          : `${count} apps to install from the Play Store`,
      add: addStoreApp,
      remove: (pkg) => {
        androidState.storeApps = androidState.storeApps.filter((app) => app.package !== pkg);
      },
    },
    selects: {
      title: "Device settings",
      note: `Set from ${thisComputer()} over the USB cable. Only AYN and Retroid handhelds have the controller, performance and fan settings, and bootible sets the performance and fan modes on AYN ones only; anywhere else the step is skipped.`,
      fields: [
        {
          id: "controller-style",
          label: "Controller style",
          help: "Which face-button layout games see.",
          options: AYN_CONTROLLER_STYLES,
          value: androidState.ayn.controllerStyle,
          set: (id) => {
            const picked = AYN_CONTROLLER_STYLES.find((style) => style.id === id);
            if (picked) androidState.ayn.controllerStyle = picked.id;
          },
        },
        {
          id: "performance-mode",
          label: "Performance mode",
          help: "Higher modes let games run faster and use more battery. Changing the mode also changes the fan, unless you pick a fan mode here.",
          options: AYN_PERFORMANCE_MODES,
          value: androidState.ayn.performance,
          set: (id) => {
            const picked = AYN_PERFORMANCE_MODES.find((mode) => mode.id === id);
            if (picked) androidState.ayn.performance = picked.id;
          },
        },
        {
          id: "fan-mode",
          label: "Fan mode",
          help: "Quiet can't be used with High Performance: the step is skipped.",
          options: AYN_FAN_MODES,
          value: androidState.ayn.fan,
          set: (id) => {
            const picked = AYN_FAN_MODES.find((mode) => mode.id === id);
            if (picked) androidState.ayn.fan = picked.id;
          },
        },
        {
          id: "auto-rotate",
          label: "Auto-rotate screen",
          help: "Off holds the screen the way the handheld is built, so nothing turns when you tilt it. Set on any Android device.",
          options: AUTO_ROTATE_OPTIONS,
          value: androidState.autoRotate,
          set: (id) => {
            const picked = AUTO_ROTATE_OPTIONS.find((option) => option.id === id);
            if (picked) androidState.autoRotate = picked.id;
          },
        },
      ],
    },
  };
}

function summary(step: string): SummaryRow[] {
  if (step === "configure") {
    const own = ownApkApps();
    const withFile = own.filter((app) => androidState.apkFiles[app.id]).length;
    const style = AYN_CONTROLLER_STYLES.find((s) => s.id === androidState.ayn.controllerStyle);
    const performance = AYN_PERFORMANCE_MODES.find((m) => m.id === androidState.ayn.performance);
    const fan = AYN_FAN_MODES.find((m) => m.id === androidState.ayn.fan);
    const rows: SummaryRow[] = [
      { key: "apps", value: String(pickedAndroid("apps")) },
      { key: "emulators", value: String(pickedAndroid("emulators")) },
    ];
    if (own.length) {
      rows.push({ key: "own APKs", value: `${withFile} of ${own.length} chosen` });
    }
    rows.push(
      {
        key: "dual screen",
        value: androidState.dualScreenPresets ? "on" : "off",
        detail: true,
      },
      {
        key: "many processes",
        value: androidState.liftChildProcessLimit ? "on" : "off",
        detail: true,
      },
      {
        key: "auto-rotate",
        value:
          AUTO_ROTATE_OPTIONS.find((o) => o.id === androidState.autoRotate)?.label ?? "Leave as is",
        detail: true,
      },
      {
        key: "Obtainium list",
        value: androidState.obtainium.seed
          ? `on, ${androidState.obtainium.links.length} extra links`
          : "off",
        detail: true,
      },
      {
        key: "Play Store apps of your own",
        value: String(androidState.storeApps.length),
        detail: true,
      },
      { key: "controller", value: style?.label ?? "Leave as is", detail: true },
      { key: "performance", value: performance?.label ?? "Leave as is", detail: true },
      { key: "fan", value: fan?.label ?? "Leave as is", detail: true },
    );
    return rows;
  }
  if (step === "access") {
    const { top, bottom } = androidState.cocoonBackgrounds;
    return [
      { key: "top background", value: top ? fileName(top) : "none", detail: true },
      { key: "bottom background", value: bottom ? fileName(bottom) : "none", detail: true },
      { key: "profile", value: androidProfile.state.loadedName || "not saved" },
    ];
  }
  return [{ key: "method", value: "USB cable" }];
}

function media(): MediaMethod[] {
  return [
    {
      kind: "setup",
      id: "usb",
      label: "Set up over USB",
      intro: `Installs your apps and applies your settings to your ${device()} from ${thisComputer()}, over a USB cable. Nothing is erased, and bootible only changes a device it recognises as your ${device()}.`,
      flow: {
        api: () => window.bootible?.android,
        config: () => structuredClone(androidState),
        device: () => ({ id: session.deviceId, name: session.deviceName }),
      },
    },
  ];
}

const androidAdapter: DeviceAdapter = {
  home: {
    flow: "pick apps and settings, then set it up over a USB cable",
    firstStep: "choose your apps",
  },
  copy: {
    configure: `Pick the apps, emulators and settings bootible sets up. It installs them from ${thisComputer()} over a USB cable.`,
    access:
      "Choose backgrounds for the two screens, then save these choices as a profile, to use again or on another PC.",
    media: "Connect your device, check the plan, then run it.",
  },
  steps: {
    access: { label: "Save", title: "Save your choices" },
    media: { label: "Set up", title: "Set up your device" },
  },
  // The picker counts and the own-APK rows need the app catalog.
  prepareConfigure: async () => {
    await loadAndroidApps();
  },
  configure,
  configureIncomplete: () => "",
  access: () => ({ images: images(), profileSave: androidProfile }),
  media,
  pickers: () => androidPickers,
  summary,
  // An Android handheld is reached over the cable, not by an address.
  reach: () => ({ user: "", address: "", userPlaceholder: "" }),
};

registerAdapter("android", androidAdapter);
