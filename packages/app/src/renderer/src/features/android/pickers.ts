import type { AndroidAppOption, AppCategory } from "@bootible/core";
import { CATEGORY_META, CATEGORY_ORDER, CHILD_PROCESS_APPS } from "@bootible/core/browser";
import { GroupedPicker, type PickerItem } from "../../components/GroupedPicker";
import { ToggleRow } from "../../components/ToggleRow";
import { countSelectedInView } from "../../lib/app-selection";
import type { PickerKind } from "../../lib/capabilities";
import type { PickerBinding } from "../../lib/device-adapter";
import { APP_LOGOS, LOGO_SCALE, logoEl, logoTone } from "../../lib/logos";
import { androidApps, androidState, loadAndroidApps, setAndroidApp } from "./state";

// The Android lists for the shared picker screen: apps and emulators. Both come
// from one catalog; each count describes only what its own list shows.

const EMULATOR: AppCategory = "Emulator";

/** EmuDeck is a manager, not a per-system emulator, so it is its own row above
 *  the list (as on the Steam Deck), and can be on with or without the list. */
const EMUDECK = "emudeck";

const SOURCE_LABEL: Record<AndroidAppOption["source"], string> = {
  github: "GitHub release",
  fdroid: "F-Droid",
  vendor: "Developer's site",
  url: "Developer's site",
  play: "Play Store: you install it from a list at the end",
  byo: "Your own APK: choose the file on the configure screen",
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

function item(app: AndroidAppOption): PickerItem {
  let logoCls = `app-logo${logoTone(app.id)}`;
  if (LOGO_SCALE.has(app.id)) logoCls += " scaled";
  return {
    id: app.id,
    label: app.name,
    sublabel: [app.desc, SOURCE_LABEL[app.source]].filter(Boolean).join(" · "),
    checked: androidState.apps.includes(app.id),
    icon: logoEl(APP_LOGOS[app.id], logoCls, app.name),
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
      const visible = listed.filter((app) => app !== emudeck);
      const groups = CATEGORY_ORDER.map((category) => ({
        category,
        list: visible.filter((app) => app.category === category),
      })).filter((group) => group.list.length > 0);
      const manager = emudeck
        ? [
            ToggleRow({
              label: emudeck.name,
              checked: androidState.apps.includes(EMUDECK),
              desc: "Installs and sets up emulators for you. Its wizard runs on the device. Pick emulators below as well for systems EmuDeck doesn't cover, or instead of it.",
              changes: "installs EmuDeck from your own APK, chosen on the configure screen",
              className: "span-all",
              onChange: (on) => {
                toggle(EMUDECK, on);
                changed();
              },
            }),
          ]
        : [];
      return [
        ...manager,
        GroupedPicker({
          groups: groups.map((group) => ({
            id: group.category,
            label: categoryLabel(group.category),
            note: CATEGORY_META[group.category].note || undefined,
            // Open the only group, and any group with something picked in it.
            open:
              groups.length === 1 || group.list.some((app) => androidState.apps.includes(app.id)),
            items: group.list.map(item),
          })),
          onToggleItem: (_group, id, on) => {
            toggle(id, on);
            changed();
          },
          onToggleGroup: (groupId, on) => {
            for (const app of visible.filter((a) => a.category === groupId)) toggle(app.id, on);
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
