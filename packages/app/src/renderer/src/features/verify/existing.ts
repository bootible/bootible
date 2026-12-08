import { capabilitiesFor } from "@bootible/core/browser";
import { DeviceReach } from "../../components/DeviceReach";
import { currentAdapter } from "../../lib/device-adapter";
import { session } from "../../lib/session";

/** The "Verify existing device" screen: deep-verify a device bootible set up
 *  earlier, reached by address. Which shell the checks run under comes from the
 *  device's verify capability, so a new device needs no change here. */
export function hydrateVerifyExisting(): void {
  const host = document.querySelector<HTMLElement>(".verify-existing");
  if (!host) return;
  const mode = capabilitiesFor(session.deviceId)?.verify;
  if (!mode) {
    host.replaceChildren();
    location.hash = "home";
    return;
  }
  // What the app already knows about this device is filled in: the user
  // corrects it, not retypes it.
  const known = currentAdapter()?.reach();
  host.replaceChildren(
    DeviceReach({
      user: known?.user,
      address: known?.address,
      onVerify: (ip, user) =>
        window.bootible?.verifyDevice?.(ip, user, mode) ??
        Promise.resolve({ reachable: false, output: "unavailable" }),
      userPlaceholder: known?.userPlaceholder,
      userSource: known?.userSource,
    }),
  );
}
