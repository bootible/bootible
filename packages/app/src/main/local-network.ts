import { randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";
import { type NetworkInterfaceInfo, networkInterfaces } from "node:os";

/** The discard port: anything that did arrive there is thrown away. */
const DISCARD_PORT = 9;

/** A made-up neighbour on each network this computer is on. */
export function neighbours(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string[] {
  const found: string[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const ni of list ?? []) {
      if (ni.internal || ni.family !== "IPv6" || !ni.address.startsWith("fe80:")) continue;
      const host = randomBytes(8).toString("hex").match(/.{4}/g)?.join(":");
      found.push(`fe80::${host}%${name}`);
    }
  }
  return found;
}

/**
 * Have macOS ask whether bootible may reach devices on the local network.
 *
 * macOS drops the broadcasts an app listens for until the person allows it, and
 * listening alone doesn't make it ask. There is no call for asking either:
 * Apple's way (TN3179) is to connect a UDP socket to a link-local address, which
 * counts as using the network and sends nothing. Once the person has answered,
 * macOS doesn't ask again.
 */
export function askForLocalNetwork(): void {
  if (process.platform !== "darwin") return;
  for (const address of neighbours(networkInterfaces())) {
    const sock = createSocket("udp6");
    // Refused until the person answers, which is the point: nothing to report.
    sock.on("error", () => sock.close());
    sock.connect(DISCARD_PORT, address, () => sock.close());
  }
}
