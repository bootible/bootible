import type {
  BaseOption,
  BasePlan,
  DeviceEntry,
  DeviceOption,
  GithubKeysResult,
  PlanModule,
  PlatformOption,
} from "@bootible/core";
import {
  APP_GROUPS,
  BASES,
  baseById,
  baseModuleIds,
  deviceProfile,
  deviceSummary,
  FLATPAK_APPS,
  PASSWORD_MANAGERS,
  PLATFORMS,
  platformForOs,
  REMOVAL_CATALOG,
  UNIVERSAL_FLOOR,
  usesDeckCarrier,
} from "@bootible/core/browser";
import type { BootibleApi } from "../lib/bootible-api";
import { chooseWallpaper } from "./wallpaper";

const LOOKUP_FAILED =
  "Couldn't reach GitHub to look up the keys. Check your connection, then try again.";

/** A device a downloaded script can set up: Windows already installed, or SteamOS. */
export function scriptable(device: DeviceEntry): boolean {
  return !!deviceProfile(device.id) || usesDeckCarrier(device.os);
}

/**
 * `window.bootible` for the page on bootible.dev. It answers the questions the
 * shared wizard screens ask (which devices, which bases, which apps) from the
 * same core data the desktop app uses, and has nothing for the things only the
 * app can do (drives, profiles, accounts, reaching a device): the screens
 * already treat a missing method as "not available here".
 */
export function createWebBridge(
  registry: readonly DeviceEntry[],
  get: typeof fetch = (...args) => fetch(...args),
): BootibleApi {
  let selected: DeviceEntry | undefined;
  const api: Partial<BootibleApi> = {
    version: "",
    getDevice: async () => null,
    getPlatforms: async (): Promise<PlatformOption[]> =>
      PLATFORMS.map((p) => ({
        id: p.id,
        label: p.label,
        blurb: p.blurb,
        status: registry.some((d) => platformForOs(d.os) === p.id && scriptable(d))
          ? "ready"
          : "coming-soon",
      })),
    getDevices: async (platformId): Promise<DeviceOption[]> =>
      registry
        .filter((d) => platformForOs(d.os) === platformId && scriptable(d))
        .map((d) => ({ id: d.id, name: d.name, status: "ready" })),
    selectDevice: async (id) => {
      const entry = registry.find((d) => d.id === id);
      if (!entry || !scriptable(entry)) return null;
      selected = entry;
      return deviceSummary(entry);
    },
    // Windows is already on the device, so each base is named by what the
    // script does to it. A base with no such wording does the same as another.
    getBases: async (): Promise<BaseOption[]> =>
      BASES.flatMap((b) =>
        b.installed
          ? [
              {
                id: b.id,
                label: b.installed.label,
                description: b.installed.description,
                recommended: b.recommended,
              },
            ]
          : [],
      ),
    getBasePlan: async (baseId): Promise<BasePlan> => {
      const catalog = deviceProfile(selected?.id ?? "")?.catalog ?? [];
      const info = (id: string): PlanModule => {
        const m = catalog.find((x) => x.id === id);
        return { id, name: m?.name ?? id, description: m?.description ?? "", changes: m?.changes };
      };
      const base = baseById(baseId);
      const ids = base ? baseModuleIds(base) : [...UNIVERSAL_FLOOR];
      return {
        floor: UNIVERSAL_FLOOR.filter((id) => ids.includes(id)).map(info),
        base: ids.filter((id) => !UNIVERSAL_FLOOR.includes(id)).map(info),
        extras: [],
      };
    },
    // The one picture the page takes: the Desktop Mode wallpaper.
    browseImage: () => chooseWallpaper(),
    getAppGroups: async () => APP_GROUPS,
    getRemovals: async () => REMOVAL_CATALOG,
    getDeckApps: async () => [...FLATPAK_APPS],
    getDeckPasswordManagers: async () => [...PASSWORD_MANAGERS],
    // The Decky store does not answer web pages, so the page carries a saved
    // copy of its list (scripts/refresh-decky.mts), loaded when the picker opens.
    getDeckyPlugins: async () => (await import("./decky-plugins.json")).default,
    // github.com/<user>.keys cannot be read from a web page; the API can.
    githubKeys: async (user): Promise<GithubKeysResult> => {
      const name = (user ?? "").trim().replace(/[^A-Za-z0-9-]/g, "");
      if (!name) return { ok: true, keys: [] };
      try {
        const res = await get(`https://api.github.com/users/${name}/keys`);
        if (res.status === 404) return { ok: true, keys: [], notFound: true };
        if (!res.ok) {
          return {
            ok: false,
            error: { message: LOOKUP_FAILED, detail: `GitHub answered HTTP ${res.status}` },
          };
        }
        const rows = (await res.json()) as { key?: unknown }[];
        return {
          ok: true,
          keys: rows.map((r) => r.key).filter((k): k is string => typeof k === "string"),
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            message: LOOKUP_FAILED,
            detail: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  };
  return api as BootibleApi;
}
