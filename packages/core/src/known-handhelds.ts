/**
 * Android handhelds bootible can name from what they report, but does not set up
 * yet. A device bootible sets up has a registry entry instead (registry/devices);
 * this list only lets the device check say "that is a Retroid Pocket 6" before
 * anyone has plugged one in.
 *
 * The strings are the ones Project Barry's PB-OS Installer matches on
 * (github.com/project-barry/pb-os-installer-apk, docs/HOW-IT-WORKS.md, "Tested
 * handhelds"), not ones bootible has read itself. `read` says whether Project
 * Barry took them from `getprop` on a device or from the stock firmware's
 * build.prop.
 *
 * Pure, no Node imports.
 */

export interface KnownHandheld {
  name: string;
  /** `ro.product.manufacturer`. */
  make: string;
  /** `ro.product.model`. */
  model: string;
  /** `ro.soc.model` as the stock firmware reports it. */
  chip: string;
  /** Where the strings came from: a device's getprop, or the firmware files. */
  read: "device" | "firmware";
}

export const KNOWN_HANDHELDS: readonly KnownHandheld[] = [
  {
    name: "Retroid Pocket 6",
    make: "Moorechip",
    model: "Retroid Pocket 6",
    chip: "QCS8550",
    read: "device",
  },
  {
    name: "Retroid Pocket Nova",
    make: "Moorechip",
    model: "Retroid Pocket Nova",
    chip: "QCS8550",
    read: "device",
  },
  {
    name: "Retroid Pocket Duo",
    make: "Moorechip",
    model: "Retroid Pocket Duo",
    chip: "CQ7790S",
    read: "device",
  },
  { name: "KONKR Pocket FIT", make: "AYANEO", model: "Pocket FIT", chip: "SM8650", read: "device" },
  { name: "AYN Odin 2", make: "AYN", model: "Odin2", chip: "SM8550", read: "firmware" },
  {
    name: "AYN Odin 2 Portal",
    make: "AYN",
    model: "Odin2 Portal",
    chip: "SM8550",
    read: "firmware",
  },
  { name: "AYN Odin 2 Mini", make: "AYN", model: "Odin2 Mini", chip: "SM8550", read: "firmware" },
];

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The handheld that reports this make and model (case ignored), or null. Both
 *  must match: a model name alone is not enough to name a device. */
export function knownHandheld(make: string, model: string): KnownHandheld | null {
  return KNOWN_HANDHELDS.find((h) => same(h.make, make) && same(h.model, model)) ?? null;
}
