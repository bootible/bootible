// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { session } from "../../lib/session";
import "./adapter";
import {
  hydrateDevices,
  hydratePlatforms,
  isSelectable,
  selectDeviceAndGo,
  selectPlatform,
} from "./device";

function stubApi(api: Record<string, unknown>): void {
  window.bootible = api as unknown as typeof window.bootible;
}

beforeEach(() => {
  sessionStorage.clear();
  session.platformId = "";
  document.body.innerHTML = `<div class="platform-list"></div><div class="device-list"></div>`;
});

describe("isSelectable", () => {
  it("is true only for what can be set up today", () => {
    expect(isSelectable({ status: "ready" })).toBe(true);
    expect(isSelectable({ status: "preview" })).toBe(true);
    expect(isSelectable({ status: "coming-soon" })).toBe(false);
    expect(isSelectable({ status: "" })).toBe(false);
  });
});

describe("hydratePlatforms", () => {
  it("leaves roadmap platforms out instead of showing dead cards", async () => {
    stubApi({
      getPlatforms: async () => [
        {
          id: "windows",
          label: "Windows handheld",
          blurb: "ROG Ally and friends",
          status: "ready",
        },
        { id: "android", label: "Android handheld", blurb: "", status: "preview" },
        { id: "linux", label: "Linux handheld", blurb: "", status: "coming-soon" },
      ],
    });
    await hydratePlatforms();
    const cards = [...document.querySelectorAll<HTMLButtonElement>(".platform-list .method-card")];
    expect(cards.map((c) => c.dataset.id)).toEqual(["windows", "android"]);
    expect(cards.every((c) => !c.disabled && c.dataset.pick === "platform")).toBe(true);
    expect(document.body.textContent).not.toMatch(/coming soon/i);
    expect(cards[1]?.querySelector(".group-tag")?.textContent).toBe("preview");
    expect(cards[0]?.querySelector(".group-tag")).toBeNull();
  });
});

describe("hydrateDevices", () => {
  it("lists the remembered platform's selectable devices", async () => {
    const asked: string[] = [];
    stubApi({
      getDevices: async (platformId: string) => {
        asked.push(platformId);
        return [
          { id: "rog-ally-x", name: "ROG Ally X", status: "ready" },
          { id: "legion-go", name: "Legion Go", status: "coming-soon" },
        ];
      },
    });
    selectPlatform("windows");
    expect(session.platformId).toBe("windows");
    expect(location.hash).toBe("#devices");
    await hydrateDevices();
    expect(asked).toEqual(["windows"]);
    const cards = [...document.querySelectorAll<HTMLButtonElement>(".device-list .method-card")];
    expect(cards.map((c) => c.dataset.id)).toEqual(["rog-ally-x"]);
    expect(cards[0]?.querySelector(".arrow svg")).not.toBeNull();
  });

  it("says so when the platform has nothing to set up yet", async () => {
    stubApi({ getDevices: async () => [{ id: "x", name: "X", status: "coming-soon" }] });
    await hydrateDevices("linux");
    expect(document.querySelector(".device-list .method-card")).toBeNull();
    expect(document.querySelector(".device-list")?.textContent).toMatch(/No devices can be set up/);
  });
});

describe("selectDeviceAndGo", () => {
  it("records the device and its OS, and fills the summary from its adapter", async () => {
    document.body.innerHTML =
      '<h1 data-field="name"></h1><span data-field="flow"></span>' +
      '<span data-field="next-step"></span><button data-verify-existing hidden></button>';
    stubApi({
      selectDevice: async () => ({
        id: "rog-ally",
        name: "ROG Ally X",
        os: "windows",
        system: "Windows",
        provisioning: "usb",
        emulationCount: 0,
      }),
    });
    await selectDeviceAndGo("rog-ally");
    expect(session.deviceId).toBe("rog-ally");
    expect(session.deviceOs).toBe("windows");
    expect(location.hash).toBe("#home");
    expect(document.querySelector("[data-field=name]")?.textContent).toBe("ROG Ally X");
    expect(document.querySelector("[data-field=flow]")?.textContent).toBe(
      "wipe, install, configure",
    );
    expect(document.querySelector("[data-field=next-step]")?.textContent).toBe("pick your base");
    expect(document.querySelector<HTMLElement>("[data-verify-existing]")?.hidden).toBe(false);
  });
});
