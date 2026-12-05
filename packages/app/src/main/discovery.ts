import { createSocket, type Socket } from "node:dgram";
import { BEACON_PORT, CHANNELS, type DiscoveryStartResult, parseBeacon } from "@bootible/core";
import type { WebContents } from "electron";
import { lastBuild, sawBuildAt } from "./build-state";
import { explain } from "./errors";

// ── device discovery (the beacon listener) ───────────────────────────────────

let beaconSocket: Socket | null = null;
// The window the beacons go to. Kept outside the socket so a reload (a new
// WebContents) keeps receiving on the socket that is already bound.
let beaconSender: WebContents | null = null;

/** Listen for device beacons on the LAN and stream each to the renderer. The
 *  device broadcasts {bootible, buildId, mac, ip, hostname, status}; we match
 *  buildId against the last build to flag "mine".
 *
 *  Resolves once the socket is actually bound. A bind that fails (the port is
 *  taken, the firewall refuses) is reported, never left looking like "listening". */
export function startDiscovery(sender: WebContents): Promise<DiscoveryStartResult> {
  beaconSender = sender;
  if (beaconSocket) return Promise.resolve({ ok: true });
  return new Promise((resolve) => {
    let settled = false;
    const fail = (error: unknown): void => {
      if (beaconSocket === sock) beaconSocket = null;
      try {
        sock.close();
      } catch {}
      if (settled) return;
      settled = true;
      resolve({ ok: false, error: explain("discovery", error) });
    };
    let sock: Socket;
    try {
      sock = createSocket({ type: "udp4", reuseAddr: true });
    } catch (error) {
      resolve({ ok: false, error: explain("discovery", error) });
      return;
    }
    sock.on("message", (buf) => {
      const device = parseBeacon(buf, lastBuild.id);
      // The device we built has shown where it is: Verify may trust that address.
      if (device?.mine) sawBuildAt(device.ip);
      if (device && beaconSender && !beaconSender.isDestroyed()) {
        beaconSender.send(CHANNELS.beaconDevice, device);
      }
    });
    sock.on("error", fail);
    sock.once("listening", () => {
      settled = true;
      resolve({ ok: true });
    });
    beaconSocket = sock;
    try {
      sock.bind(BEACON_PORT);
    } catch (error) {
      fail(error);
    }
  });
}

export function stopDiscovery(): void {
  if (beaconSocket) {
    try {
      beaconSocket.close();
    } catch {}
    beaconSocket = null;
  }
}
