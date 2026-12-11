import type { BundleFile, UsbBuildSpec } from "@bootible/core";
import { genDeckBundle, genUsbBundle } from "../../e2e/lib/generate.mts";

/**
 * How the shipped writer lays out the stick for this payload.
 * - `usb-fat32`: GPT, one FAT32 partition labelled BOOTIBLE, at most 32 GiB
 *   (packages/app/resources/prepare-usb.ps1).
 * - `deck-steamos`: the SteamOS recovery image written raw, the GPT moved to the
 *   end of the stick by deck-gpt.ps1, and an exFAT BOOTIBLE partition after it
 *   (packages/app/resources/prepare-deck-usb.ps1).
 */
export type L1Layout = "usb-fat32" | "deck-steamos";

export interface L1Payload {
  layout: L1Layout;
  files: BundleFile[];
}

function windowsUsb(edition: string): L1Payload {
  const spec: UsbBuildSpec = {
    device: { id: "rog-ally", name: "ROG Ally", provisioning_models: ["on-device"] },
    config: { schema: 2, device: "rog-ally", groups: ["system"] },
    account: { mode: "local", username: "player", password: "l1-test-only" },
    edition,
  };
  return { layout: "usb-fat32", files: genUsbBundle(spec) };
}

function deckUsb(): L1Payload {
  return {
    layout: "deck-steamos",
    files: genDeckBundle({
      flatpakApps: ["flatseal"],
      ssh: { enabled: true, port: 22, authorizedKeys: [] },
    }),
  };
}

/** The payload bootible writes for each target with an L1 layer. */
export const L1_PAYLOADS: Readonly<Record<string, () => L1Payload>> = {
  "win11-home": () => windowsUsb("Windows 11 Home"),
  "win11-pro": () => windowsUsb("Windows 11 Pro"),
  "steamos-stable": deckUsb,
};
