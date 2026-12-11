import {
  allyExecutor,
  allyUsbMediaPlan,
  deckReimageMediaPlan,
  type MediaPlan,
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

export const L1_PAYLOADS: Readonly<Record<string, () => MediaPlan>> = {
  "win11-home": () => windowsUsb("Windows 11 Home"),
  "win11-pro": () => windowsUsb("Windows 11 Pro"),
  "steamos-stable": deckUsb,
};
