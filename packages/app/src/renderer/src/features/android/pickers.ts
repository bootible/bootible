import type { AndroidAppOption, ApkAccountState, AppCategory } from "@bootible/core";
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  CHILD_PROCESS_APPS,
  OBTAINIUM_GITHUB_PROXY_HELP,
  OBTAINIUM_GITHUB_PROXY_INVALID,
  OBTAINIUM_GITHUB_PROXY_LABEL,
  OBTAINIUM_GITHUB_TOKEN_HELP,
  OBTAINIUM_GITHUB_TOKEN_LABEL,
  OBTAINIUM_GITLAB_TOKEN_HELP,
  OBTAINIUM_GITLAB_TOKEN_LABEL,
  OBTAINIUM_SEED_DESC,
  OBTAINIUM_SEED_LABEL,
  obtainiumProxyHost,
} from "@bootible/core/browser";
import { Field } from "../../components/Field";
import { FilePick } from "../../components/FilePick";
import { GroupedPicker, type PickerItem } from "../../components/GroupedPicker";
import { PasswordField } from "../../components/PasswordField";
import { ToggleRow } from "../../components/ToggleRow";
import { countSelectedInView } from "../../lib/app-selection";
import type { PickerKind } from "../../lib/capabilities";
import type { PickerBinding } from "../../lib/device-adapter";
import { el } from "../../lib/dom";
import { thisComputer } from "../../lib/host";
import { APP_LOGOS, LOGO_SCALE, logoEl, logoTone } from "../../lib/logos";
import { androidApps, androidState, loadAndroidApps, setAndroidApp } from "./state";

// The Android lists for the shared picker screen: apps and emulators. Both come
// from one catalog; each count describes only what its own list shows. An app
// is listed once, and what it needs from the person (its APK, a setting of its
// own) sits under its row while it is ticked.

const EMULATOR: AppCategory = "Emulator";

/** EmuDeck is a manager, not a per-system emulator, so it is its own row above
 *  the list (as on the Steam Deck), and can be on with or without the list. */
const EMUDECK = "emudeck";

const OBTAINIUM = "obtainium";

/** The heading over a group's apps that install from the person's own file. */
const OWN_APK_RUN = "You bring the APK";

const SOURCE_LABEL: Record<AndroidAppOption["source"], string> = {
  github: "GitHub release",
  fdroid: "F-Droid",
  vendor: "Developer's site",
  url: "Developer's site",
  play: "Play Store: you install it from a list at the end",
  byo: "You bring the APK",
};

const inList = (kind: PickerKind) => (app: AndroidAppOption) =>
  kind === "emulators" ? app.category === EMULATOR : app.category !== EMULATOR;

// Group headings: the shared labels, except Utilities (whose shared label says
// "Desktop", which reads wrong on a handheld).
function categoryLabel(category: AppCategory): string {
  return category === "Utility" ? "Utilities" : CATEGORY_META[category].label;
}

function toggle(id: string, on: boolean): void {
  setAndroidApp(id, on);
  // An app that can't run with the limit in place turns the fix on with it.
  if (on && CHILD_PROCESS_APPS.includes(id)) androidState.liftChildProcessLimit = true;
}

/** Why a file chosen on this computer is not in the person's bootible account, in words. */
export function onlyHereWords(state: Exclude<ApkAccountState, "kept" | "not-kept">): string {
  const why: Record<typeof state, string> = {
    "signed-out": "Sign in to keep it in your bootible account.",
    locked: "Unlock your bootible account to keep it there.",
    unavailable: "bootible can't keep files in accounts yet.",
    "over-limit": "It is too big for your bootible account, or the account is full.",
    failed: "Couldn't reach your bootible account. bootible tries again next time.",
  };
  return `It is only on ${thisComputer()}. ${why[state]}`;
}

/** Where an APK stands with the person's bootible account, in words. */
function accountWords(state: ApkAccountState | undefined, chosen: boolean): string {
  if (state === "kept") {
    return chosen
      ? "Kept in your bootible account, so any computer you sign in on can install it."
      : "In your bootible account. bootible fetches it when it sets up your device.";
  }
  if (!chosen || !state || state === "not-kept") return "";
  return onlyHereWords(state);
}

/** The APK of an app the person brings the file for: where to get it, the file
 *  chosen, and what happens without one. */
function apkPick(app: AndroidAppOption, changed: () => void): HTMLElement {
  return FilePick({
    id: app.id,
    path: androidState.apkFiles[app.id] ?? "",
    emptyHint: () => `No file chosen yet, so bootible skips ${app.name}.`,
    source: app.page ? { label: `Get ${app.name}`, url: app.page } : undefined,
    chooseLabel: "Choose APK…",
    browse: async () => (await window.bootible?.android?.browseApk(app.name)) ?? null,
    set: (path) => {
      if (path) {
        androidState.apkFiles[app.id] = path;
      } else {
        delete androidState.apkFiles[app.id];
        void window.bootible?.android?.forgetApk(app.id);
      }
    },
    account: async (path) =>
      accountWords(await window.bootible?.android?.keepApk(app.id, path), path !== ""),
    onChange: changed,
  });
}

/** Obtainium's one setting: whether it is handed the apps picked here. */
function obtainiumList(changed: () => void): HTMLElement {
  return ToggleRow({
    label: OBTAINIUM_SEED_LABEL,
    desc: OBTAINIUM_SEED_DESC,
    checked: androidState.obtainium.seed,
    data: { setting: "obtainium-list" },
    onChange: (on) => {
      androidState.obtainium.seed = on;
      changed();
    },
  });
}

/** One of Obtainium's tokens: kept with the profile's passwords, and given to
 *  Obtainium with its list. It never goes on a stick, so there is no warning. */
function obtainiumToken(
  key: "githubToken" | "gitlabToken",
  label: string,
  help: string,
  changed: () => void,
): HTMLElement {
  const field = PasswordField({
    label,
    help,
    value: androidState.obtainium[key] ?? "",
    plaintextWarning: false,
    onChange: (value) => {
      androidState.obtainium[key] = value.trim() || undefined;
      changed();
    },
  });
  field.dataset.setting = `obtainium-${key}`;
  return field;
}

/** The proxy Obtainium reaches GitHub through, for where GitHub is blocked. */
function obtainiumProxy(changed: () => void): HTMLElement {
  const input = el("input", "form-control");
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "gh-proxy.com";
  input.value = androidState.obtainium.githubProxy ?? "";
  const field = Field({
    label: OBTAINIUM_GITHUB_PROXY_LABEL,
    control: input,
    help: OBTAINIUM_GITHUB_PROXY_HELP,
  });
  input.addEventListener("input", () => {
    const host = obtainiumProxyHost(input.value);
    field.setError(input.value.trim() && !host ? OBTAINIUM_GITHUB_PROXY_INVALID : null);
    androidState.obtainium.githubProxy = host || undefined;
    changed();
  });
  field.root.dataset.setting = "obtainium-githubProxy";
  return field.root;
}

/** What lets Obtainium reach GitHub and GitLab. Only where bootible hands
 *  Obtainium its list itself: the website keeps no passwords. */
function obtainiumAccess(changed: () => void): HTMLElement[] {
  if (!window.bootible?.android?.apply) return [];
  return [
    obtainiumToken(
      "githubToken",
      OBTAINIUM_GITHUB_TOKEN_LABEL,
      OBTAINIUM_GITHUB_TOKEN_HELP,
      changed,
    ),
    obtainiumToken(
      "gitlabToken",
      OBTAINIUM_GITLAB_TOKEN_LABEL,
      OBTAINIUM_GITLAB_TOKEN_HELP,
      changed,
    ),
    obtainiumProxy(changed),
  ];
}

/** What sits under an app's row while it is ticked. */
function under(app: AndroidAppOption, changed: () => void): HTMLElement[] | undefined {
  if (app.source === "byo") return [apkPick(app, changed)];
  if (app.id === OBTAINIUM) return [obtainiumList(changed), ...obtainiumAccess(changed)];
  return undefined;
}

function item(app: AndroidAppOption, changed: () => void): PickerItem {
  let logoCls = `app-logo${logoTone(app.id)}`;
  if (LOGO_SCALE.has(app.id)) logoCls += " scaled";
  const adds = androidApps().filter((other) => other.under === app.id);
  return {
    id: app.id,
    label: app.name,
    sublabel: [app.desc, SOURCE_LABEL[app.source]].filter(Boolean).join(" · "),
    checked: androidState.apps.includes(app.id),
    icon: logoEl(APP_LOGOS[app.id], logoCls, app.name),
    extra: under(app, changed),
    children: adds.length ? adds.map((other) => item(other, changed)) : undefined,
  };
}

/** How many are picked in one list. */
export function pickedAndroid(kind: PickerKind): number {
  return countSelectedInView(androidApps().filter(inList(kind)), androidState.apps);
}

function binding(
  kind: PickerKind,
  copy: Pick<PickerBinding, "title" | "sub" | "noun" | "loading" | "failed">,
): PickerBinding {
  return {
    ...copy,
    count: () => pickedAndroid(kind),
    async load(changed) {
      const listed = (await loadAndroidApps()).filter(inList(kind));
      const emudeck = kind === "emulators" ? listed.find((app) => app.id === EMUDECK) : undefined;
      const grouped = listed.filter((app) => app !== emudeck);
      // An app that adds to another is a tick box under that one, not a row.
      const rows = grouped.filter((app) => !app.under);
      const groups = CATEGORY_ORDER.map((category) => ({
        category,
        list: rows.filter((app) => app.category === category),
      })).filter((group) => group.list.length > 0);
      const manager: HTMLElement[] = [];
      if (emudeck) {
        const apk = apkPick(emudeck, changed);
        apk.hidden = !androidState.apps.includes(EMUDECK);
        manager.push(
          ToggleRow({
            label: emudeck.name,
            checked: androidState.apps.includes(EMUDECK),
            desc: "Installs and sets up emulators for you. Its wizard runs on the device. Pick emulators below as well for systems EmuDeck doesn't cover, or instead of it.",
            changes: "installs EmuDeck from your own APK",
            className: "span-all",
            extra: [apk],
            onChange: (on) => {
              toggle(EMUDECK, on);
              apk.hidden = !on;
              changed();
            },
          }),
        );
      }
      return [
        ...manager,
        GroupedPicker({
          groups: groups.map((group) => {
            const own = group.list.filter((app) => app.source === "byo");
            return {
              id: group.category,
              label: categoryLabel(group.category),
              note: CATEGORY_META[group.category].note || undefined,
              // Open the only group, and any group with something picked in it.
              open:
                groups.length === 1 ||
                grouped.some(
                  (app) => app.category === group.category && androidState.apps.includes(app.id),
                ),
              items: group.list
                .filter((app) => app.source !== "byo")
                .map((app) => item(app, changed)),
              more: own.length
                ? [{ label: OWN_APK_RUN, items: own.map((app) => item(app, changed)) }]
                : undefined,
            };
          }),
          onToggleItem: (_group, id, on) => {
            toggle(id, on);
            changed();
          },
          onToggleGroup: (groupId, on) => {
            for (const app of grouped.filter((a) => a.category === groupId)) toggle(app.id, on);
            changed();
          },
        }),
      ];
    },
  };
}

export const androidPickers: Partial<Record<PickerKind, PickerBinding>> = {
  apps: binding("apps", {
    title: "Choose apps",
    sub: "Tick a whole group, or expand it and pick individual apps. Each line says where the app comes from.",
    noun: "app",
    loading: "Loading apps…",
    failed: "Couldn't load the app list.",
  }),
  emulators: binding("emulators", {
    title: "Choose emulators",
    sub: "EmuDeck sets emulators up for you, or pick the ones you want. Bring your own legally owned backups.",
    noun: "emulator",
    loading: "Loading emulators…",
    failed: "Couldn't load the emulator list.",
  }),
};
