import type { NetworkInterfaceInfo } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sockets, createSocket } = vi.hoisted(() => {
  const sockets: { type: string; connected: string[]; closed: number }[] = [];
  const createSocket = (type: string) => {
    const seen = { type, connected: [] as string[], closed: 0 };
    sockets.push(seen);
    let fail = (): void => {};
    return {
      on: (_event: string, listener: () => void) => {
        fail = listener;
      },
      // macOS refuses the connection until the person has answered.
      connect: (port: number, address: string) => {
        seen.connected.push(`${address} ${port}`);
        fail();
      },
      close: () => {
        seen.closed += 1;
      },
    };
  };
  return { sockets, createSocket };
});

const v6 = (address: string, internal = false): NetworkInterfaceInfo => ({
  address,
  internal,
  family: "IPv6",
  netmask: "ffff:ffff:ffff:ffff::",
  mac: "",
  cidr: null,
  scopeid: 1,
});
const v4: NetworkInterfaceInfo = {
  address: "192.168.1.20",
  internal: false,
  family: "IPv4",
  netmask: "255.255.255.0",
  mac: "",
  cidr: null,
};

vi.mock("node:dgram", () => ({ createSocket }));
vi.mock("node:os", () => ({
  networkInterfaces: () => ({ lo0: [v6("fe80::1", true)], en0: [v4, v6("fe80::10")] }),
}));

const { askForLocalNetwork, neighbours } = await import("./local-network");

const onPlatform = (platform: NodeJS.Platform): void => {
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
};
const real = process.platform;

describe("asking macOS for the local network", () => {
  beforeEach(() => {
    sockets.length = 0;
  });
  afterEach(() => onPlatform(real));

  it("picks a link-local neighbour on each real network", () => {
    const found = neighbours({
      lo0: [v6("fe80::1", true)],
      en0: [v4, v6("fe80::10"), v6("2001:db8::5")],
      en7: [v6("fe80::20")],
    });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/^fe80::(?:[0-9a-f]{4}:){3}[0-9a-f]{4}%en0$/);
    expect(found[1]).toMatch(/%en7$/);
  });

  it("connects to it on a Mac, and a refusal is not an error", () => {
    onPlatform("darwin");
    expect(() => askForLocalNetwork()).not.toThrow();
    expect(sockets).toEqual([
      { type: "udp6", connected: [expect.stringMatching(/^fe80::.*%en0 9$/)], closed: 1 },
    ]);
  });

  it("does nothing on Windows and Linux, which don't ask", () => {
    for (const platform of ["win32", "linux"] as const) {
      onPlatform(platform);
      askForLocalNetwork();
    }
    expect(sockets).toEqual([]);
  });
});
