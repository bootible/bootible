import {
  AUTO_ROTATE_OPTIONS,
  AYN_CONTROLLER_STYLES,
  AYN_FAN_MODES,
  AYN_PERFORMANCE_MODES,
  CHILD_PROCESS_APPS,
  dualScreenHelp,
  parseRepoLink,
  STORE_APPS_LIMIT,
} from "@bootible/core/browser";
import type { MediaMethod } from "../../components/MediaBuilder";
import type { Capabilities } from "../../lib/capabilities";
import { type DeviceAdapter, registerAdapter, type SummaryRow } from "../../lib/device-adapter";
import { thisComputer } from "../../lib/host";
import { session } from "../../lib/session";
import { androidPickers, onlyHereWords, pickedAndroid } from "./pickers";
import { androidApps, androidProfile, androidState, loadAndroidApps } from "./state";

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
    if (found.reason === "listed") {
      const { id } = found;
      const listed = androidApps().find((app) => app.id === id);
      return listed
        ? `${listed.name} is already in bootible's own list, under ${listed.category}. Tick it there instead.`
        : `"${line}" is already in bootible's own list. Tick it there instead.`;
    }
    return found.reason === "missing"
      ? `The Play Store has no app for "${line}". Check the spelling, or paste the app's Play Store link.`
      : `Couldn't reach the Play Store to look up "${line}". Check your internet connection, then press Find apps again.`;
  }
  if (!androidState.storeApps.some((app) => app.package === found.app.package)) {
    androidState.storeApps = [...androidState.storeApps, found.app];
  }
  return null;
}

/**
 * Keep one screen's picture in the person's bootible account and remember the id
 * it is kept under, which is what lets another computer, and the bootible app on
 * the handheld, use it. Answers where the picture stands, in words.
 */
async function keepPicture(side: "top" | "bottom", path: string): Promise<string> {
  if (!path) {
    androidState.cocoonBackgroundFiles[side] = "";
    return "";
  }
  const kept = await window.bootible?.android?.keepPicture(
    path,
    androidState.cocoonBackgroundFiles[side],
  );
  // The person may have chosen another picture while this one was sent.
  if (!kept || androidState.cocoonBackgrounds[side] !== path) return "";
  androidState.cocoonBackgroundFiles[side] = kept.id;
  if (kept.state === "kept") {
    return "Kept in your bootible account, so the bootible app on your handheld can use it too.";
  }
  if (kept.state === "not-kept") {
    return `It is not on ${thisComputer()} or in your bootible account. Choose it again.`;
  }
  return onlyHereWords(kept.state);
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
          androidState.cocoonBackgroundFiles.top = "";
        },
        account: (path) => keepPicture("top", path),
      },
      {
        label: "Choose bottom screen background…",
        path: androidState.cocoonBackgrounds.bottom,
        set: (path) => {
          androidState.cocoonBackgrounds.bottom = path;
          androidState.cocoonBackgroundFiles.bottom = "";
        },
        account: (path) => keepPicture("bottom", path),
      },
    ],
  };
}

/** What Obtainium is handed, for the summary. */
function obtainiumWords(): string {
  if (!androidState.apps.includes("obtainium")) return "not picked";
  if (!androidState.obtainium.seed) return "not given your apps";
  const links = androidState.obtainium.links.length;
  if (links === 0) return "manages your apps";
  return `manages your apps, ${links} of your own ${links === 1 ? "link" : "links"}`;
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
          desc: "App stores, front ends, game launchers, streaming, browsers, media and more, grouped by category.",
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
    options: {
      groups: [
        {
          title: "Dual screen",
          rows: [
            {
              label: "Set up dual-screen layouts",
              desc: dualScreenHelp(androidApps()),
              checked: androidState.dualScreenPresets,
              onChange: (on) => {
                androidState.dualScreenPresets = on;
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
      note: "Apps bootible doesn't list. Obtainium gets each one, and you tap its download arrow there to install it. Needs Obtainium picked in your apps, with the box under it ticked.",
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
        key: "Obtainium",
        value: obtainiumWords(),
        detail: true,
      },
      {
        key: "own Play Store apps",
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
        openLog: (path) => void window.bootible?.openPath(path),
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
  // The picker counts and the summary need the app catalog.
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
