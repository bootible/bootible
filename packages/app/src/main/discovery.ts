import { createSocket, type Socket } from "node:dgram";
import {
  BEACON_PORT,
  CHANNELS,
  type DiscoveryStartResult,
  LEGACY_BEACON_PORTS,
  parseBeacon,
} from "@bootible/core";
import type { WebContents } from "electron";
import { lastBuild, sawBuildAt } from "./build-state";
import { explain, isPortTaken, portTakenMessage } from "./errors";
import { askForLocalNetwork } from "./local-network";
import { udpPortOwner } from "./port-owner";

// ── device discovery (the beacon listener) ───────────────────────────────────

let beaconSocket: Socket | null = null;
// Listeners on the ports earlier builds' sticks announce on. Extra: discovery
// works without them.
let legacySockets: Socket[] = [];
// The window the beacons go to. Kept outside the socket so a reload (a new
// WebContents) keeps receiving on the socket that is already bound.
let beaconSender: WebContents | null = null;

function onBeacon(buf: Buffer): void {
  const device = parseBeacon(buf, lastBuild.id);
  // The device we built has shown where it is: Verify may trust that address.
  if (device?.mine) sawBuildAt(device.ip);
  if (device && beaconSender && !beaconSender.isDestroyed()) {
    beaconSender.send(CHANNELS.beaconDevice, device);
  }
}

function close(sock: Socket): void {
  try {
    sock.close();
  } catch {}
}

/** Also listen where earlier builds' sticks announce. A port that can't be had
 *  (another program holds it) is left out without a word: the port above is the
 *  one that has to work. */
function listenOnLegacyPorts(): void {
  for (const port of LEGACY_BEACON_PORTS) {
    let sock: Socket;
    try {
      sock = createSocket({ type: "udp4", reuseAddr: true });
    } catch {
      continue;
    }
    sock.on("message", onBeacon);
    sock.on("error", () => {
      legacySockets = legacySockets.filter((s) => s !== sock);
      close(sock);
    });
    legacySockets.push(sock);
    try {
      sock.bind(port);
    } catch {
      legacySockets = legacySockets.filter((s) => s !== sock);
      close(sock);
    }
  }
}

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
      close(sock);
      if (settled) return;
      settled = true;
      const explained = explain("discovery", error);
      if (!isPortTaken(error)) {
        resolve({ ok: false, error: explained });
        return;
      }
      // Say which program has the port, so there is something to close.
      void udpPortOwner(BEACON_PORT).then((program) => {
        resolve({ ok: false, error: { ...explained, message: portTakenMessage(program) } });
      });
    };
    let sock: Socket;
    try {
      sock = createSocket({ type: "udp4", reuseAddr: true });
    } catch (error) {
      resolve({ ok: false, error: explain("discovery", error) });
      return;
    }
    sock.on("message", onBeacon);
    sock.on("error", fail);
    sock.once("listening", () => {
      settled = true;
      listenOnLegacyPorts();
      askForLocalNetwork();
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
  for (const sock of legacySockets) close(sock);
  legacySockets = [];
  if (beaconSocket) {
    close(beaconSocket);
    beaconSocket = null;
  }
}
