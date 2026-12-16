import type { NetworkInterfaceInfo } from "node:os";
import { describe, expect, it } from "vitest";
import { homeNetwork } from "./system";

const v4 = (address: string, netmask = "255.255.255.0"): NetworkInterfaceInfo[] => [
  { address, netmask, family: "IPv4", mac: "", internal: false, cidr: null },
];

describe("homeNetwork", () => {
  it("skips a Mac's virtual machine and VPN networks", () => {
    const pick = homeNetwork({
      bridge100: v4("192.168.64.1"),
      utun4: v4("10.8.0.2"),
      vmnet8: v4("172.16.5.1"),
      en0: v4("192.168.1.20"),
    });
    expect(pick).toEqual({ prefix: 24, gateway: "192.168.1.1", subnet: "192.168.1." });
  });

  it("skips Linux's container, virtual machine and VPN networks", () => {
    const pick = homeNetwork({
      virbr0: v4("192.168.122.1"),
      "br-3f2a91c0d4e5": v4("172.18.0.1"),
      docker0: v4("172.17.0.1"),
      podman0: v4("10.88.0.1"),
      tun0: v4("10.8.0.6"),
      wlan0: v4("10.90.100.5", "255.255.0.0"),
    });
    expect(pick).toEqual({ prefix: 16, gateway: "10.90.100.1", subnet: "10.90.100." });
  });

  it("keeps a bridge the person set up as their own network", () => {
    expect(homeNetwork({ br0: v4("192.168.1.30") })?.subnet).toBe("192.168.1.");
    expect(homeNetwork({ bridge0: v4("192.168.1.31") })?.subnet).toBe("192.168.1.");
  });

  it("still skips Windows' virtual adapters", () => {
    const pick = homeNetwork({
      "vEthernet (WSL)": v4("172.31.240.1"),
      "VMware Network Adapter VMnet8": v4("192.168.246.1"),
      "Wi-Fi": v4("192.168.1.40"),
    });
    expect(pick?.subnet).toBe("192.168.1.");
  });

  it("is null with no network", () => {
    expect(homeNetwork({ utun0: v4("10.8.0.2") })).toBeNull();
  });
});
