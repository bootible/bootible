import { allyExecutor } from "./ally-executor";
import { allyBundles, allyCatalog } from "./ally-modules";
import type { PickStatus } from "./app-ipc";
import type { Bundle } from "./bundles";
import type { BootibleModule } from "./modules";
import type { Executor } from "./orchestrator";
import type { DeviceEntry } from "./registry";
import type { Exec } from "./secrets";

/**
 * Everything that makes a device fully supported by the generic provisioning
 * flow: its module catalog, its recommended bundles, and the executor that
 * runs them. Adding a device is a matter of adding a profile here — the
 * persona / bundles / tinker UI is device-agnostic and renders from this.
 */
export interface DeviceProfile {
  catalog: BootibleModule[];
  bundles: Bundle[];
  executor: (exec: Exec) => Executor;
}

const PROFILES: Record<string, DeviceProfile> = {
  "rog-ally": { catalog: allyCatalog, bundles: allyBundles, executor: allyExecutor },
};

/** The provisioning profile for a device id, or null if none is registered. */
export function deviceProfile(id: string): DeviceProfile | null {
  return PROFILES[id] ?? null;
}

/**
 * OSes provisioned via the SteamOS/Linux host-carrier flow — the desktop builds
 * a USB carrying a generated `provision.sh` (see deck-provision.ts), rather than
 * the Windows-style {@link DeviceProfile} catalog/executor machinery. SteamOS
 * today; add Bazzite here when its payload mapping lands. A device whose OS is a
 * carrier OS is "ready" to build even though it has no `DeviceProfile`.
 */
const CARRIER_OSES = new Set(["steamos"]);

/** True when a device's OS builds via the Deck/Linux host-carrier flow. */
export function usesDeckCarrier(os: string | undefined): boolean {
  return os !== undefined && CARRIER_OSES.has(os);
}

/** True when bootible can set a device up: it has a Windows-style
 *  {@link DeviceProfile}, its OS uses the SteamOS/Linux host-carrier flow, or it
 *  is set up from the PC over ADB (android-host). */
function canSetUp(device: DeviceEntry): boolean {
  return (
    !!deviceProfile(device.id) ||
    usesDeckCarrier(device.os) ||
    device.provisioning_models.includes("android-host")
  );
}

/** How the device picker shows a registry device: ready, a preview (its entry
 *  says the setup hasn't been run on a real one) or coming soon. */
export function devicePickStatus(device: DeviceEntry): PickStatus {
  if (!canSetUp(device)) return "coming-soon";
  return device.preview ? "preview" : "ready";
}
