import type { AndroidAppOption, AndroidConfig, AppCategory, Profile } from "@bootible/core";
import {
  ANDROID_GROUP_NOTES,
  AYN_CONTROLLER_STYLES,
  AYN_FAN_MODES,
  AYN_PERFORMANCE_MODES,
  CATEGORY_META,
  CATEGORY_ORDER,
  CHILD_PROCESS_APPS,
  DEFAULT_ANDROID_CONFIG,
  DUAL_SCREEN_APPS,
  normalizeAndroidConfig,
} from "@bootible/core/browser";
import { GroupedPicker, type PickerItem } from "../../components/GroupedPicker";
import { ProfileBar } from "../../components/ProfileBar";
import { Section } from "../../components/Section";
import { ToggleRow } from "../../components/ToggleRow";
import { el } from "../../lib/dom";
import { APP_LOGOS, FORCE_WHITE, LOGO_SCALE, logoEl } from "../../lib/logos";
import { session } from "../../lib/session";
import { deviceSection, startDeviceCheck } from "./connect";

// ── Android handheld setup (AYN Thor first) ─────────────────────────────────
// The picks and settings save to a profile and apply over ADB to a device
// bootible recognises (connect.ts). Nothing has been tried on a real Thor yet.
// See docs/v2/research-ayn-thor.md.

/** The Android choices — seeded from core's defaults, deep-cloned so the UI can
 *  mutate them. */
export const androidState: AndroidConfig = structuredClone(DEFAULT_ANDROID_CONFIG);

const SOURCE_LABEL: Record<AndroidAppOption["source"], string> = {
  github: "GitHub release",
  fdroid: "F-Droid",
  vendor: "Developer's site",
  play: "Play Store — you tap Install on the device",
  byo: "Your own APK — choose it below",
};

// Group headings: the shared labels, except Utilities (whose shared label says
// "Desktop", which reads wrong on a handheld).
function categoryLabel(cat: AppCategory): string {
  return cat === "Utility" ? "Utilities" : CATEGORY_META[cat].label;
}

let loadedProfile: string | null = null;
let profileStatus = "";

export async function hydrateAndroid(): Promise<void> {
  const body = document.querySelector<HTMLElement>("#android-body");
  if (!body) return;
  body.replaceChildren(el("p", "muted", "Loading apps…"));
  let apps: AndroidAppOption[] = [];
  try {
    apps = (await window.bootible?.getAndroidApps?.()) ?? [];
  } catch {
    body.replaceChildren(el("p", "muted", "Couldn't load the app list."));
    return;
  }

  const notice = el("p", "setup-sub android-preview-note");
  notice.textContent =
    "bootible hasn't been tried on a real Thor yet. Check the device and do a dry run before setting it up; anything it can't do yet is listed as skipped.";

  body.replaceChildren(
    await androidProfileBar("load"),
    notice,
    deviceSection(),
    appsSection(apps),
    ...ownApkSection(apps),
    dualScreenSection(apps),
    systemSection(apps),
    aynSection(),
    await androidProfileBar("save"),
  );
  updateAndroidSummary(apps);
  startDeviceCheck();
}

function appsSection(apps: AndroidAppOption[]): HTMLElement {
  const toggle = (id: string, on: boolean): void => {
    const set = new Set(androidState.apps);
    if (on) set.add(id);
    else set.delete(id);
    androidState.apps = [...set];
    // An app that can't run with the limit in place turns the fix on with it.
    if (on && CHILD_PROCESS_APPS.includes(id) && !androidState.liftChildProcessLimit) {
      androidState.liftChildProcessLimit = true;
      document.querySelector("#android-system")?.replaceWith(systemSection(apps));
    }
  };
  const groups = CATEGORY_ORDER.map((cat) => ({
    cat,
    list: apps.filter((a) => a.category === cat),
  }))
    .filter((g) => g.list.length > 0)
    .map((g) => ({
      id: g.cat,
      label: categoryLabel(g.cat),
      note:
        [CATEGORY_META[g.cat].note, ANDROID_GROUP_NOTES[g.cat]].filter(Boolean).join(" ") ||
        undefined,
      open: g.cat === "Emulator",
      items: g.list.map(appItem),
    }));
  const picker = GroupedPicker({
    groups,
    onToggleItem: (_g, id, on) => {
      toggle(id, on);
      updateAndroidSummary(apps);
    },
    onToggleGroup: (groupId, on) => {
      for (const a of apps.filter((x) => x.category === groupId)) toggle(a.id, on);
      updateAndroidSummary(apps);
    },
  });
  picker.classList.add("cz-span");
  const section = Section("Apps & emulators", [picker]);
  section.id = "android-apps";
  return section;
}

/** Bring-your-own apps (sold or gated, e.g. on Patreon): where to get each APK
 *  and the file chosen on this PC. Choosing a file ticks the app. */
function ownApkSection(apps: AndroidAppOption[]): HTMLElement[] {
  const byo = apps.filter((a) => a.source === "byo");
  if (byo.length === 0) return [];
  const rows = byo.map((a) => {
    const file = androidState.apkFiles[a.id];
    const row = el("div", "deck-field cz-span");
    const status = el(
      "div",
      "cz-desc",
      file ? file : `Not chosen yet. bootible skips ${a.name} until you choose its APK.`,
    );
    const actions = el("div", "android-connect-actions");
    if (a.page) {
      const page = a.page;
      const get = el("button", "btn-ghost", `Get ${a.name}`) as HTMLButtonElement;
      get.type = "button";
      get.addEventListener("click", () => void window.bootible?.openPath?.(page));
      actions.append(get);
    }
    const choose = el("button", "btn-ghost", file ? "Choose another…" : "Choose APK…");
    (choose as HTMLButtonElement).type = "button";
    choose.addEventListener("click", async () => {
      const picked = await window.bootible?.android?.browseApk(a.name);
      if (!picked) return;
      androidState.apkFiles[a.id] = picked;
      if (!androidState.apps.includes(a.id)) androidState.apps = [...androidState.apps, a.id];
      document.querySelector("#android-apps")?.replaceWith(appsSection(apps));
      document.querySelector("#android-own-apks")?.replaceWith(...ownApkSection(apps));
      updateAndroidSummary(apps);
    });
    actions.append(choose);
    if (file) {
      const clear = el("button", "btn-ghost", "Clear") as HTMLButtonElement;
      clear.type = "button";
      clear.addEventListener("click", () => {
        delete androidState.apkFiles[a.id];
        document.querySelector("#android-own-apks")?.replaceWith(...ownApkSection(apps));
        updateAndroidSummary(apps);
      });
      actions.append(clear);
    }
    row.append(el("div", "cz-name", a.name), status, actions);
    return row;
  });
  const note = el(
    "p",
    "cz-desc cz-span",
    "These apps aren't free downloads. Get the APK yourself, then choose the file here; bootible installs it over USB.",
  );
  const section = Section("Your own APKs", [note, ...rows]);
  section.id = "android-own-apks";
  return [section];
}

function appItem(a: AndroidAppOption): PickerItem {
  let logoCls = "app-logo";
  if (FORCE_WHITE.has(a.id)) logoCls += " force-white";
  if (LOGO_SCALE.has(a.id)) logoCls += " scaled";
  return {
    id: a.id,
    label: a.name,
    sublabel: [a.desc, SOURCE_LABEL[a.source]].filter(Boolean).join(" · "),
    checked: androidState.apps.includes(a.id),
    icon: logoEl(APP_LOGOS[a.id], logoCls, a.name),
  };
}

function dualScreenSection(apps: AndroidAppOption[]): HTMLElement {
  const names = apps.filter((a) => DUAL_SCREEN_APPS.includes(a.id)).map((a) => a.name);
  const row = ToggleRow({
    label: "Set up dual-screen layouts",
    checked: androidState.dualScreenPresets,
    desc: `Game on the top screen, touch screen or GamePad on the bottom, in whichever of these you pick: ${names.join(", ")}.`,
    onChange: (v) => {
      androidState.dualScreenPresets = v;
    },
  });
  row.classList.add("cz-span");
  return Section("Dual screen", [row]);
}

function systemSection(apps: AndroidAppOption[]): HTMLElement {
  const needs = apps.filter((a) => CHILD_PROCESS_APPS.includes(a.id)).map((a) => a.name);
  const row = ToggleRow({
    label: "Let games run many processes",
    checked: androidState.liftChildProcessLimit,
    desc: `Turns off Android's child-process limit, which ends Steam, Proton and Wine sessions. ${needs.join(", ")} needs this; picking it turns this on.`,
    onChange: (v) => {
      androidState.liftChildProcessLimit = v;
    },
  });
  row.classList.add("cz-span");
  const section = Section("Android", [row]);
  section.id = "android-system";
  return section;
}

function aynSection(): HTMLElement {
  const field = <T extends string>(
    label: string,
    options: readonly { id: T; label: string }[],
    value: T,
    set: (v: T) => void,
  ): HTMLElement => {
    const sel = el("select", "uw-select") as HTMLSelectElement;
    for (const o of options) {
      const opt = document.createElement("option");
      opt.value = o.id;
      opt.textContent = o.label;
      sel.append(opt);
    }
    sel.value = value;
    sel.addEventListener("change", () => {
      const picked = options.find((o) => o.id === sel.value);
      if (picked) set(picked.id);
    });
    const wrap = el("div", "deck-field");
    wrap.append(el("div", "cz-name", label), sel);
    return wrap;
  };
  const note = el(
    "p",
    "cz-desc cz-span",
    "From Thor Settings. The button layout is set over ADB; performance and fan modes are saved with your profile and set once bootible has checked how on a Thor.",
  );
  return Section("AYN settings", [
    field("Performance mode", AYN_PERFORMANCE_MODES, androidState.ayn.performance, (v) => {
      androidState.ayn.performance = v;
    }),
    field("Fan mode", AYN_FAN_MODES, androidState.ayn.fan, (v) => {
      androidState.ayn.fan = v;
    }),
    field("Controller style", AYN_CONTROLLER_STYLES, androidState.ayn.controllerStyle, (v) => {
      androidState.ayn.controllerStyle = v;
    }),
    note,
  ]);
}

function updateAndroidSummary(apps: AndroidAppOption[]): void {
  const sum = document.querySelector("#android-summary");
  if (!sum) return;
  const chosen = apps.filter((a) => androidState.apps.includes(a.id));
  const fromPlay = chosen.filter((a) => a.source === "play").length;
  const noApk = chosen.filter((a) => a.source === "byo" && !androidState.apkFiles[a.id]);
  const n = chosen.length;
  sum.textContent =
    `${n} app${n === 1 ? "" : "s"} selected` +
    (fromPlay ? ` — ${fromPlay} from the Play Store (a tap each on the device).` : ".") +
    (noApk.length ? ` Choose the APK for ${noApk.map((a) => a.name).join(", ")}.` : "");
}

// ── Profiles (same store + cloud sync as the ROG and Deck) ──
function captureAndroidProfile(name: string): Profile {
  return {
    name,
    deviceModel: session.deviceId || undefined,
    ui: JSON.parse(JSON.stringify(androidState)) as Record<string, unknown>,
    secrets: {},
  };
}

async function androidProfileBar(mode: "load" | "save"): Promise<HTMLElement> {
  const grouped = (await window.bootible?.groupProfiles?.(session.deviceId)) ?? {
    model: [],
    family: [],
  };
  const save = async (name: string): Promise<void> => {
    const r = await window.bootible?.saveProfile?.(captureAndroidProfile(name));
    profileStatus = r?.ok ? `✓ Saved "${name}" to this PC` : "Save failed.";
    void window.bootible?.cloud?.syncNow();
    loadedProfile = name;
    void hydrateAndroid();
  };
  return ProfileBar({
    mode,
    profiles: grouped,
    modelLabel: `This ${session.deviceName || "device"}`,
    familyLabel: "Other Android handhelds",
    loadedName: loadedProfile,
    status: profileStatus,
    onLoad: async (name) => {
      const p = await window.bootible?.loadProfile?.(name);
      if (p) {
        loadedProfile = name;
        profileStatus = `Loaded "${name}"`;
        Object.assign(androidState, normalizeAndroidConfig(p.ui as Partial<AndroidConfig>));
        void hydrateAndroid();
      }
    },
    onSaveNew: save,
    onUpdate: save,
    onDelete: async (name) => {
      await window.bootible?.deleteProfile?.(name);
      if (loadedProfile === name) loadedProfile = null;
      profileStatus = `Deleted "${name}"`;
      void hydrateAndroid();
    },
  });
}
