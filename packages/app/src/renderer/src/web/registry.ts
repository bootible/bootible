import type { DeviceEntry } from "@bootible/core";

// The device registry as it was when the page was built. The desktop app reads
// it from disk in its main process; a browser page carries it.

let entries: readonly DeviceEntry[] = [];

export function setWebRegistry(registry: readonly DeviceEntry[]): void {
  entries = registry;
}

/** Every device the page was built with. */
export function webRegistry(): readonly DeviceEntry[] {
  return entries;
}

/** The registry entry for a device id, or undefined when the page has none. */
export function webDevice(id: string): DeviceEntry | undefined {
  return entries.find((d) => d.id === id);
}
