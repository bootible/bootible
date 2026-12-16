import { fileURLToPath } from "node:url";
import {
  allyExecutor,
  allyUsbMediaPlan,
  buildConfig,
  deckProvisionMediaPlan,
  deckReimageMediaPlan,
  generateStripLauncher,
  generateStripReadme,
  generateStripScript,
  type MediaPlan,
  stripKitMediaPlan,
  type UsbBuildSpec,
} from "@bootible/core";
import { withTiKey } from "../../e2e/lib/generate.mts";

/**
 * The media plan bootible writes for each target with an L1 layer, built by the
 * same core functions the app calls (packages/core/src/media-plan.ts).
 */
function windowsUsb(edition: string): MediaPlan {
  const spec: UsbBuildSpec = {
    device: { id: "rog-ally", name: "ROG Ally", provisioning_models: ["on-device"] },
    config: { schema: 2, device: "rog-ally", groups: ["system"] },
    account: { mode: "local", username: "player", password: "l1-test-only" },
    edition,
  };
  return allyUsbMediaPlan(spec, allyExecutor);
}

function deckUsb(): MediaPlan {
  return deckReimageMediaPlan(
    withTiKey({
      flatpakApps: ["flatseal"],
      ssh: { enabled: true, port: 22, authorizedKeys: [] },
    }),
  );
}

/** The factory-image kit, with a picture copied from the host as a wallpaper is. */
function allyKitUsb(): MediaPlan {
  return stripKitMediaPlan([
    { path: "bootible.ps1", content: generateStripScript(buildConfig({ device: "rog-ally" })) },
    { path: "bootible.bat", content: generateStripLauncher() },
    { path: "README-restore.txt", content: generateStripReadme() },
    {
      path: "wallpapers/background.png",
      content: "",
      copyFrom: fileURLToPath(new URL("../../../packages/app/build/icon-512.png", import.meta.url)),
    },
  ]);
}

export const L1_PAYLOADS: Readonly<Record<string, () => MediaPlan>> = {
  "win11-home": () => windowsUsb("Windows 11 Home"),
  "win11-pro": () => windowsUsb("Windows 11 Pro"),
  "steamos-stable": deckUsb,
};

/** Every stick the Mac and Linux writers make: L1's, and the setup-only ones,
 *  which the app erases first. */
export const STICK_PAYLOADS: Readonly<Record<string, () => MediaPlan>> = {
  ...L1_PAYLOADS,
  "deck-provision": () => ({ ...deckProvisionMediaPlan({}), table: "new-gpt" }),
  "ally-kit": allyKitUsb,
};
