import { beforeEach, describe, expect, it } from "vitest";
import { rog } from "../../lib/rog-state";
import { gatherUsbRequest, isCleanInstall } from "./request";

beforeEach(() => {
  rog.accountMode = "local";
  rog.acctUser = "";
  rog.acctPass = "";
  rog.wifiSsid = "";
  rog.wifiPass = "";
  rog.selectedBaseId = "raw";
});

describe("gatherUsbRequest", () => {
  it("never invents a Windows username (finding 56)", () => {
    expect(rog.acctUser).toBe("");
    expect(gatherUsbRequest().account).toEqual({
      mode: "local",
      username: undefined,
      password: undefined,
    });
    rog.acctUser = "  gavin ";
    expect(gatherUsbRequest().account).toMatchObject({ username: "gavin" });
  });

  it("carries no Wi-Fi once its name is cleared, whatever password was typed", () => {
    rog.wifiSsid = "HomeWiFi";
    rog.wifiPass = "secret";
    expect(gatherUsbRequest().wifi).toEqual({ ssid: "HomeWiFi", password: "secret" });
    rog.wifiSsid = "";
    expect(gatherUsbRequest().wifi).toBeUndefined();
  });

  it("knows a factory-image base from a clean install", () => {
    expect(isCleanInstall()).toBe(true);
    rog.selectedBaseId = "full-rog";
    expect(isCleanInstall()).toBe(false);
  });
});
