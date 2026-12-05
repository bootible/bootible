import { matchModel } from "./device-match";
import type { DeviceEntry } from "./registry";

/** A registry device projected into the shape the desktop renderer needs. */
export interface DeviceSummary {
  id: string;
  name: string;
  /** Raw OS registry id, e.g. "steamos" — used by the renderer to route to the
   *  right provisioning flow (the SteamOS/Deck carrier vs the Windows wizard). */
  os: string;
  /** Human display of the device's OS, e.g. "Windows". */
  system: string;
  /** The device's primary provisioning model. */
  provisioning: string;
  /** How many systems this device emulates well (capabilities.great). */
  emulationCount: number;
}

const OS_NAMES: Record<string, string> = {
  windows: "Windows 11",
  linux: "Linux",
  steamos: "SteamOS",
  macos: "macOS",
};

/** What the running machine reports about itself, for hardware detection. */
export interface SystemInfo {
  platform: NodeJS.Platform;
  manufacturer?: string;
  model?: string;
}

/** Display name for an `os` registry id, title-casing anything unknown. */
export function prettyOs(os: string): string {
  return OS_NAMES[os] ?? os.charAt(0).toUpperCase() + os.slice(1);
}

/** True when the machine's manufacturer passes a device's whitelist (any case). */
function manufacturerMatches(entry: DeviceEntry, system: SystemInfo): boolean {
  const want = entry.detect?.manufacturer?.toLowerCase();
  return !want || (system.manufacturer ?? "").toLowerCase().includes(want);
}

/** Project a registry entry into the renderer's device view-model. */
export function deviceSummary(entry: DeviceEntry): DeviceSummary {
  const os = typeof entry.os === "string" ? entry.os : "unknown";
  return {
    id: entry.id,
    name: entry.name,
    os,
    system: prettyOs(os),
    provisioning: entry.provisioning_models[0] ?? "guided",
    emulationCount: entry.capabilities?.great?.length ?? 0,
  };
}

/**
 * Pick the registry entry whose hardware whitelist matches this machine. It's
 * a whitelist, not a greylist: only an explicit hardware match counts, so a
 * non-handheld (or any device without a `detect` block) returns null and the
 * renderer shows its no-device state. This is what hard-blocks "Run on device"
 * from touching the wrong machine.
 *
 * The model is matched in stages (exact, then letters and digits only, then
 * contained; see device-match.ts), so a model two entries both claim matches
 * neither rather than whichever is listed first.
 */
export function selectDevice(registry: DeviceEntry[], system: SystemInfo): DeviceEntry | null {
  const candidates = registry.filter((e) => e.detect && manufacturerMatches(e, system));
  const anyModel = candidates.find((e) => !e.detect?.models?.length);
  if (anyModel) return anyModel;
  const id = matchModel(
    candidates.map((e) => ({ id: e.id, models: e.detect?.models ?? [] })),
    system.model,
  );
  return candidates.find((e) => e.id === id) ?? null;
}
