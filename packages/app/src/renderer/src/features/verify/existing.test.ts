// @vitest-environment jsdom
import type { DeviceVerifyResult } from "@bootible/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../lib/session";
import "../deck/adapter";
import { deckState } from "../deck/config";
import { hydrateVerifyExisting } from "./existing";

const verifyDevice = vi.fn(
  async (): Promise<DeviceVerifyResult> => ({
    reachable: true,
    output: "",
    checks: [{ status: "pass", id: "hostname", label: "Computer name", detail: "" }],
    summary: { pass: 1, fail: 0, skip: 0, total: 1 },
  }),
);

const tick = () => new Promise((r) => setTimeout(r, 0));

function verifyAs(user: string, ip: string): void {
  const host = document.querySelector(".verify-existing") as HTMLElement;
  const [userIn, ipIn] = [...host.querySelectorAll<HTMLInputElement>("input")] as [
    HTMLInputElement,
    HTMLInputElement,
  ];
  userIn.value = user;
  ipIn.value = ip;
  (host.querySelector(".device-reach-form button") as HTMLButtonElement).click();
}

beforeEach(() => {
  document.body.innerHTML = '<div class="verify-existing"></div>';
  session.deviceOs = "";
  verifyDevice.mockClear();
  (window as unknown as { bootible: unknown }).bootible = { verifyDevice };
  location.hash = "verify";
});

describe("hydrateVerifyExisting", () => {
  it("verifies a Deck with the bash checks, by address only (no beacon)", async () => {
    session.deviceId = "steamdeck";
    session.deviceName = "Steam Deck / Deck OLED";
    hydrateVerifyExisting();
    expect(document.body.textContent).not.toContain("Find my device");
    verifyAs("deck", "10.0.0.5");
    await tick();
    expect(verifyDevice).toHaveBeenCalledWith("10.0.0.5", "deck", "linux");
    expect(document.querySelector(".device-reach-report")?.textContent).toContain(
      "All 1 checks passed",
    );
  });

  it("verifies a ROG Ally with the PowerShell checks", async () => {
    session.deviceId = "rog-ally";
    session.deviceName = "ROG Ally";
    hydrateVerifyExisting();
    verifyAs("gavin", "ally.local");
    await tick();
    expect(verifyDevice).toHaveBeenCalledWith("ally.local", "gavin", "windows");
  });

  it("fills in the account and address the app already knows (finding 75)", () => {
    session.deviceId = "steamdeck";
    session.deviceOs = "steamos";
    deckState.staticIp = { iface: "wifi", ip: "192.168.1.60", prefix: 24 };
    hydrateVerifyExisting();
    const [userIn, ipIn] = [
      ...document.querySelectorAll<HTMLInputElement>(".verify-existing input"),
    ];
    expect(userIn?.value).toBe("deck");
    expect(ipIn?.value).toBe("192.168.1.60");
    deckState.staticIp = undefined;
  });

  it("sends a device with no verifier back to its page", () => {
    session.deviceId = "not-a-device";
    hydrateVerifyExisting();
    expect(location.hash).toBe("#home");
    expect(document.querySelector(".verify-existing")?.childElementCount).toBe(0);
  });
});
