import type { AppEntry, AppGroup } from "@bootible/core";
import { GroupedPicker, type PickerItem } from "../../components/GroupedPicker";
import type { PickerKind } from "../../lib/capabilities";
import type { PickerBinding } from "../../lib/device-adapter";
import { APP_LOGOS, LOGO_SCALE, logoEl, logoTone } from "../../lib/logos";
import { rog } from "../../lib/rog-state";
import { rogAccessTool, withAccessTools } from "./access-tools";

// The Windows app and emulator lists for the shared picker screen. Both come
// from one catalog; the emulator group is its own list, so each count describes
// only what its list shows.

const EMU_GROUP = "emulators";

/** An entry is "on" if its winget pick is selected, or, for a module entry like
 *  EmuDeck, its module is enabled. A remote-access tool answers from its one
 *  switch, the same one the Access screen shows. */
function entryOn(a: AppEntry): boolean {
  const tool = rogAccessTool(a.id);
  if (tool) return tool.on();
  return a.module ? rog.enabledExtras.has(a.module) : rog.selectedApps.has(a.id);
}

/** Apply a toggle to the right set (winget app or module entry), or to a
 *  remote-access tool's one switch. */
function applyToggle(a: AppEntry, on: boolean): void {
  const tool = rogAccessTool(a.id);
  if (tool) {
    tool.set(on);
    return;
  }
  const set = a.module ? rog.enabledExtras : rog.selectedApps;
  const key = a.module ?? a.id;
  if (on) set.add(key);
  else set.delete(key);
}

function groupsFor(kind: PickerKind): AppGroup[] {
  return kind === "emulators"
    ? rog.appGroups.filter((g) => g.id === EMU_GROUP)
    : withAccessTools(rog.appGroups.filter((g) => g.id !== EMU_GROUP));
}

/** How many entries are picked in one list. */
export function pickedCount(kind: PickerKind): number {
  return groupsFor(kind).reduce((n, g) => n + g.apps.filter(entryOn).length, 0);
}

function item(a: AppEntry): PickerItem {
  let logoCls = `app-logo${logoTone(a.id)}`;
  if (LOGO_SCALE.has(a.id)) logoCls += " scaled";
  return {
    id: a.id,
    label: a.name,
    sublabel: a.desc ?? a.wingetId ?? "",
    checked: entryOn(a),
    icon: logoEl(APP_LOGOS[a.id], logoCls, a.name),
  };
}

/** Load the app catalog once. Rejects when it can't be read. */
async function loadAppGroups(): Promise<void> {
  if (rog.appsHydrated) return;
  const api = window.bootible;
  if (!api?.getAppGroups) throw new Error("no bridge");
  rog.appGroups = await api.getAppGroups();
  rog.appsHydrated = true;
}

function binding(
  kind: PickerKind,
  copy: Pick<PickerBinding, "title" | "sub" | "noun" | "loading" | "failed">,
): PickerBinding {
  return {
    ...copy,
    count: () => pickedCount(kind),
    async load(changed) {
      await loadAppGroups();
      const groups = groupsFor(kind);
      // On entering, open the groups that have selections (or the only group).
      rog.openGroups.clear();
      for (const g of groups) {
        if (groups.length === 1 || g.apps.some(entryOn)) rog.openGroups.add(g.id);
      }
      const find = (groupId: string) => groups.find((x) => x.id === groupId);
      return [
        GroupedPicker({
          groups: groups.map((g) => ({
            id: g.id,
            label: g.label,
            note: g.note,
            open: rog.openGroups.has(g.id),
            items: g.apps.map(item),
          })),
          onToggleItem: (groupId, itemId, on) => {
            const a = find(groupId)?.apps.find((x) => x.id === itemId);
            if (a) applyToggle(a, on);
            changed();
          },
          onToggleGroup: (groupId, on) => {
            for (const a of find(groupId)?.apps ?? []) applyToggle(a, on);
            changed();
          },
          onToggleOpen: (groupId, open) => {
            if (open) rog.openGroups.add(groupId);
            else rog.openGroups.delete(groupId);
          },
        }),
      ];
    },
  };
}

export const rogPickers: Partial<Record<PickerKind, PickerBinding>> = {
  apps: binding("apps", {
    title: "Choose apps",
    sub: "Tick a whole group, or expand it and pick individual items. Each is installed during setup.",
    noun: "app",
    loading: "Loading apps…",
    failed: "Couldn't load the app catalog.",
  }),
  emulators: binding("emulators", {
    title: "Choose emulators",
    sub: "EmuDeck sets emulators up for you, or pick individual ones. Bring your own legally owned backups.",
    noun: "emulator",
    loading: "Loading emulators…",
    failed: "Couldn't load the emulator list.",
  }),
};
