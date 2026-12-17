import type { DeckyStorePlugin, FlatpakApp } from "@bootible/core";
import { missingDeckyPlugins } from "@bootible/core/browser";
import { Field } from "../../components/Field";
import { GroupedPicker } from "../../components/GroupedPicker";
import { MissingPluginsNotice } from "../../components/MissingPluginsNotice";
import { Section } from "../../components/Section";
import { ToggleRow } from "../../components/ToggleRow";
import { countSelectedInView } from "../../lib/app-selection";
import type { PickerKind } from "../../lib/capabilities";
import type { PickerBinding } from "../../lib/device-adapter";
import { el } from "../../lib/dom";
import { deckAccessTools } from "./access-tools";
import { deckState } from "./config";

// The Steam Deck's lists for the shared picker screen: apps, emulators, Decky
// plugins and password managers. Each count describes only its own list.

const EMULATOR = "Emulator";

// The Flatpak catalog, loaded once: it says which ids are emulators.
let catalog: FlatpakApp[] | null = null;

/** Load the Flatpak catalog once. Rejects when it can't be read. */
export async function loadDeckApps(): Promise<FlatpakApp[]> {
  if (catalog) return catalog;
  const api = window.bootible;
  if (!api?.getDeckApps) throw new Error("no bridge");
  catalog = await api.getDeckApps();
  return catalog;
}

// Moonlight is in Apps as well as on the Access screen: both show the app
// selection, so it is one switch seen in two places.
const inApps = (a: FlatpakApp): boolean => a.category !== EMULATOR;
const inEmulators = (a: FlatpakApp): boolean => a.category === EMULATOR;

function setFlatpak(id: string, on: boolean): void {
  const set = new Set(deckState.flatpakApps);
  if (on) set.add(id);
  else set.delete(id);
  deckState.flatpakApps = [...set];
}

/** 1234567 → "1.2M", 34000 → "34K", 999 → "999". */
function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

const apps: PickerBinding = {
  title: "Choose apps",
  sub: "Tick a category to select all, or expand it and pick individual apps. Each is installed during setup.",
  noun: "app",
  loading: "Loading apps…",
  failed: "Couldn't load the app list.",
  count: () =>
    countSelectedInView((catalog ?? []).filter(inApps), deckState.flatpakApps) +
    deckAccessTools.filter((t) => t.on()).length,
  async load(changed) {
    const visible = (await loadDeckApps()).filter(inApps);
    // A row is a Flatpak (its switch is the app selection) or a remote-access
    // tool (its switch is the one the Access screen shows).
    interface Row {
      id: string;
      label: string;
      desc?: string;
      on(): boolean;
      set(on: boolean): void;
    }
    const byCat = new Map<string, Row[]>();
    const place = (category: string, row: Row): void => {
      const list = byCat.get(category);
      if (list) list.push(row);
      else byCat.set(category, [row]);
    };
    for (const app of visible) {
      place(app.category, {
        id: app.id,
        label: app.name,
        desc: app.desc,
        on: () => deckState.flatpakApps.includes(app.id),
        set: (on) => setFlatpak(app.id, on),
      });
    }
    for (const tool of deckAccessTools) place(tool.category, tool);
    return [
      GroupedPicker({
        groups: [...byCat].map(([cat, list]) => ({
          id: cat,
          label: cat,
          items: list.map((row) => ({
            id: row.id,
            label: row.label,
            sublabel: row.desc,
            checked: row.on(),
          })),
        })),
        onToggleItem: (group, id, on) => {
          byCat
            .get(group)
            ?.find((row) => row.id === id)
            ?.set(on);
          changed();
        },
        onToggleGroup: (group, on) => {
          for (const row of byCat.get(group) ?? []) row.set(on);
          changed();
        },
      }),
    ];
  },
};

const emulators: PickerBinding = {
  title: "Choose emulators",
  sub: "EmuDeck sets emulators up for you, or pick standalone ones. Bring your own legally owned backups.",
  noun: "emulator",
  loading: "Loading emulators…",
  failed: "Couldn't load the emulator list.",
  count: () =>
    countSelectedInView((catalog ?? []).filter(inEmulators), deckState.flatpakApps) +
    (deckState.emudeck ? 1 : 0),
  async load(changed) {
    const emus = (await loadDeckApps()).filter(inEmulators);
    // EmuDeck is a manager, not a per-system emulator, so it is its own row.
    const emudeck = ToggleRow({
      label: "EmuDeck",
      checked: deckState.emudeck,
      desc: "Sets up emulators and the Emulation folder tree for you. The wizard finishes on the device.",
      changes: "stages EmuDeck; run its wizard once",
      className: "span-all",
      onChange: (on) => {
        deckState.emudeck = on;
        changed();
      },
    });
    return [
      emudeck,
      GroupedPicker({
        groups: [
          {
            id: "emulators",
            label: "Standalone emulators",
            open: true,
            items: emus.map((a) => ({
              id: a.id,
              label: a.name,
              sublabel: a.desc,
              checked: deckState.flatpakApps.includes(a.id),
            })),
          },
        ],
        onToggleItem: (_group, id, on) => {
          setFlatpak(id, on);
          changed();
        },
        onToggleGroup: (_group, on) => {
          for (const a of emus) setFlatpak(a.id, on);
          changed();
        },
      }),
    ];
  },
};

/** What the store says about a plugin, for its "Details" disclosure (there is
 *  no public per-plugin page, so this is what the store API returns). */
function pluginDetail(p: DeckyStorePlugin): HTMLElement {
  const detail = el("div", "plugin-detail-body");
  if (p.imageUrl) {
    const img = el("img", "plugin-img");
    img.src = p.imageUrl;
    img.alt = "";
    img.loading = "lazy";
    detail.append(img);
  }
  detail.append(el("p", "plugin-desc", p.description || "No description provided."));
  if (p.tags.length) {
    const tags = el("div", "plugin-tags");
    for (const t of p.tags) tags.append(el("span", "plugin-tag", t));
    detail.append(tags);
  }
  if (p.version) detail.append(el("p", "plugin-ver", `v${p.version}`));
  return detail;
}

const plugins: PickerBinding = {
  title: "Choose Decky plugins",
  sub: "Sorted by installs, the most popular first. Each is installed from the official Decky store.",
  noun: "plugin",
  loading: "Loading the plugin store…",
  failed: "Couldn't reach the Decky store. If you carry on, the default plugins are used.",
  count: () => deckState.decky.plugins.length,
  async load(changed) {
    const api = window.bootible;
    if (!api?.getDeckyPlugins) throw new Error("no bridge");
    const list = await api.getDeckyPlugins();
    // Flat (the store returns them most-installed first), with a search over
    // name, description, tags and author, and the store details per plugin.
    const picker = GroupedPicker({
      items: list.map((p) => ({
        id: p.name,
        label: p.name,
        sublabel: `${formatDownloads(p.downloads)} installs · ${p.author || "unknown"}`,
        keywords: `${p.description} ${p.tags.join(" ")} ${p.author}`,
        checked: deckState.decky.plugins.includes(p.name),
        detail: () => pluginDetail(p),
      })),
      search: { label: "Search plugins", placeholder: `Search ${list.length} plugins` },
      selectedCount: (n) => `${n} plugin${n === 1 ? "" : "s"} selected`,
      emptyMessage: "The Decky store returned no plugins. The default plugins will be used.",
      onToggleItem: (_group, name, on) => {
        const set = new Set(deckState.decky.plugins);
        if (on) set.add(name);
        else set.delete(name);
        deckState.decky.plugins = [...set];
        changed();
      },
    });
    const missing = missingDeckyPlugins(deckState.decky.plugins, list);
    if (!missing.length) return [picker];
    return [
      MissingPluginsNotice(missing, () => {
        deckState.decky.plugins = deckState.decky.plugins.filter((n) => !missing.includes(n));
        changed();
      }),
      picker,
    ];
  },
};

const passwordManagers: PickerBinding = {
  title: "Choose password managers",
  sub: "Pick any you use, then choose how they are installed. Flatpak is simpler; Distrobox adds system sign-in and the SSH agent.",
  noun: "manager",
  loading: "Loading password managers…",
  failed: "Couldn't load the password managers.",
  count: () => deckState.passwordManagers.managers.length,
  async load(changed) {
    const api = window.bootible;
    if (!api?.getDeckPasswordManagers) throw new Error("no bridge");
    const list = await api.getDeckPasswordManagers();
    const picker = GroupedPicker({
      items: list.map((pm) => ({
        id: pm.id,
        label: pm.name,
        checked: deckState.passwordManagers.managers.includes(pm.id),
      })),
      emptyMessage: "No password managers are available for this device.",
      onToggleItem: (_group, id, on) => {
        const set = new Set(deckState.passwordManagers.managers);
        if (on) set.add(id);
        else set.delete(id);
        deckState.passwordManagers.managers = [...set];
        changed();
      },
    });
    const method = el("select", "form-control");
    for (const [value, label] of [
      ["flatpak", "Flatpak (simpler)"],
      ["distrobox", "Distrobox (system sign-in and SSH agent)"],
    ] as const) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      method.append(opt);
    }
    method.value = deckState.passwordManagers.method;
    method.addEventListener("change", () => {
      deckState.passwordManagers.method = method.value === "distrobox" ? "distrobox" : "flatpak";
    });
    const methodField = Field({
      label: "How to install them",
      control: method,
      className: "span-all",
    });
    return [picker, Section("Install method", [methodField.root])];
  },
};

export const deckPickers: Partial<Record<PickerKind, PickerBinding>> = {
  apps,
  emulators,
  plugins,
  "password-managers": passwordManagers,
};
