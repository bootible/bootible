import type { StaticIp, UsbBuildRequest } from "@bootible/core";
import { rog } from "../../lib/rog-state";
import { surface } from "../../lib/surface";

/** The base that restores the factory image and strips it, instead of a clean
 *  Windows install. It creates no account and offers a kit, not an install USB. */
const STRIP_BASE = "full-rog";

/** True when the chosen base is a clean Windows install (the default kind).
 *  Never on the web: a downloaded script runs on the Windows already there. */
export function isCleanInstall(): boolean {
  return !surface.web && rog.selectedBaseId !== STRIP_BASE;
}

/** Every SSH public key the user chose: the selected keys from this PC, pasted
 *  keys, and the fetched GitHub keys. */
function chosenSshKeys(): string[] {
  const picked = rog.hostSshKeys
    .filter((k) => rog.selectedKeyIds.has(k.id))
    .map((k) => k.publicKey);
  return [...new Set([...picked, ...rog.pastedKeys, ...rog.github.keys])];
}

/** The whole build request, from the typed state (never the DOM). Every way of
 *  applying a setup (install USB, kit, export, run on this device) sends this
 *  same request, so they all end with the device set identically. */
export function gatherUsbRequest(): UsbBuildRequest {
  const account =
    rog.accountMode === "local"
      ? {
          mode: "local" as const,
          // Required on the access screen; a blank name is refused, never defaulted.
          username: rog.acctUser.trim() || undefined,
          password: rog.acctPass.trim() || undefined,
        }
      : { mode: "microsoft" as const };
  const ssid = rog.wifiSsid.trim();
  const wifi = ssid ? { ssid, password: rog.wifiPass.trim() } : undefined;
  const sshPublicKeys = chosenSshKeys();
  // The shared network section already folded in the inferred prefix, gateway
  // and DNS. No address means DHCP.
  const staticIp: StaticIp | undefined = rog.staticIp?.ip ? rog.staticIp : undefined;
  return {
    // The base defines the module set; these are the extras ticked on top of it.
    // The floor and base come from baseId minus disabledModules (resolved in main).
    modules: [...rog.enabledExtras],
    baseId: rog.selectedBaseId || undefined,
    sshPublicKeys: sshPublicKeys.length ? sshPublicKeys : undefined,
    hostname: rog.hostname.trim() || undefined,
    staticIp,
    edition: rog.edition,
    remoteAccess: { sunshine: rog.sunshineEnabled, moonlight: rog.moonlight, rdp: rog.rdp },
    remoteAccessHost: { sunshine: rog.sunshineHost, moonlight: rog.moonlightHost },
    sunshineUser: rog.sunshineUser || undefined,
    // Deferred: kept off the media, and set through the Sunshine web UI on first run.
    sunshinePass: rog.sunshinePromptPass ? undefined : rog.sunshinePass || undefined,
    wallpaperPath: rog.wallpaperPath || undefined,
    lockscreenPath: rog.lockscreenPath || undefined,
    disabledModules: rog.disabledModules.size ? [...rog.disabledModules] : undefined,
    selectedApps: rog.selectedApps.size ? [...rog.selectedApps] : undefined,
    defaultBrowser: rog.defaultBrowser || undefined,
    streamingServer: rog.streamingServer,
    selectedRemovals: rog.selectedRemovals.size ? [...rog.selectedRemovals] : undefined,
    account,
    wifi,
  };
}
