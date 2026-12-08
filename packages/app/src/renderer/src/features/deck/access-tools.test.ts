// @vitest-environment jsdom
import type { FlatpakApp } from "@bootible/core";
import { beforeEach, describe, expect, it } from "vitest";
import { currentAdapter } from "../../lib/device-adapter";
import { session } from "../../lib/session";
import { enterApps } from "../wizard/screens";
import "./adapter";
import { deckState } from "./config";
import { deckPickers } from "./pickers";

// Every remote-access tool has one switch, shown on the Access screen and in the
// apps list. These tests turn each one on in one place and read it in the other.

const catalog = [
  { id: "moonlight", name: "Moonlight", category: "Streaming" },
  { id: "chiaki", name: "Chiaki", category: "Streaming" },
  { id: "firefox", name: "Firefox", category: "Browser" },
  { id: "retroarch", name: "RetroArch", category: "Emulator" },
] as FlatpakApp[];

const box = (id: string): HTMLInputElement => {
  const cb = document.querySelector<HTMLInputElement>(`.app-check[data-item="${id}"]`);
  if (!cb) throw new Error(`no row for ${id}`);
  return cb;
};
const tick = (id: string, on: boolean): void => {
  const cb = box(id);
  cb.checked = on;
  cb.dispatchEvent(new Event("change", { bubbles: true }));
};
const openApps = (): Promise<void> => {
  session.pickerKind = "apps";
  return enterApps();
};
const access = () => {
  const a = currentAdapter()?.access?.();
  if (!a?.streaming || !a.remoteAccess) throw new Error("no streaming or remote access");
  return { streaming: a.streaming, remoteAccess: a.remoteAccess };
};
const option = (id: string) =>
  access()
    .remoteAccess.options()
    .find((o) => o.id === id);

describe("one switch for each remote-access tool on a SteamOS handheld", () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<h1 data-field="apps-title"></h1><p data-field="apps-sub"></p>' +
      '<p id="apps-count"></p><div id="apps-body"></div>';
    (window as unknown as { bootible: unknown }).bootible = { getDeckApps: async () => catalog };
    session.deviceId = "steamdeck";
    session.deviceOs = "steamos";
    deckState.flatpakApps = [];
    deckState.tailscale = false;
    deckState.sunshine = { ...deckState.sunshine, enabled: false };
  });

  it("the apps list has Sunshine, Moonlight and Tailscale, and no emulators", async () => {
    await openApps();
    expect(box("sunshine").closest("label")?.textContent).toContain("Sunshine");
    expect(box("moonlight")).toBeTruthy();
    expect(box("tailscale")).toBeTruthy();
    expect(document.querySelector('.app-check[data-item="retroarch"]')).toBeNull();
  });

  it("Sunshine ticked in the apps list is Sunshine on the Access screen", async () => {
    await openApps();
    tick("sunshine", true);
    expect(access().streaming.value().sunshineEnabled).toBe(true);
    // It is set up with its sign-in, never as a plain Flatpak.
    expect(deckState.flatpakApps).toEqual([]);
    expect(deckPickers.apps?.count()).toBe(1);
  });

  it("Sunshine turned on on the Access screen is ticked in the apps list, and keeps its sign-in", async () => {
    const { streaming } = access();
    streaming.set({ ...streaming.value(), sunshineEnabled: true, sunshineUser: "player" });
    await openApps();
    expect(box("sunshine").checked).toBe(true);
    tick("sunshine", false);
    expect(access().streaming.value().sunshineEnabled).toBe(false);
    expect(access().streaming.value().sunshineUser).toBe("player");
  });

  it("Moonlight is one switch in both places", async () => {
    await openApps();
    tick("moonlight", true);
    expect(access().streaming.value().moonlight).toBe(true);
    const { streaming } = access();
    streaming.set({ ...streaming.value(), moonlight: false });
    await openApps();
    expect(box("moonlight").checked).toBe(false);
  });

  it("Tailscale is one switch in both places", async () => {
    access().remoteAccess.toggle("tailscale", true);
    await openApps();
    expect(box("tailscale").checked).toBe(true);
    tick("tailscale", false);
    expect(option("tailscale")?.enabled).toBe(false);
    // Never a Flatpak: the setup script installs it.
    expect(deckState.flatpakApps).toEqual([]);
  });

  it("ticking the whole Streaming group turns on Sunshine and Moonlight", async () => {
    await openApps();
    const group = document.querySelector<HTMLInputElement>('input[data-group-check="Streaming"]');
    if (!group) throw new Error("no group checkbox");
    group.checked = true;
    group.dispatchEvent(new Event("change", { bubbles: true }));
    const v = access().streaming.value();
    expect(v.sunshineEnabled).toBe(true);
    expect(v.moonlight).toBe(true);
    expect([...deckState.flatpakApps].sort()).toEqual(["chiaki", "moonlight"]);
    expect(deckPickers.apps?.count()).toBe(3);
  });
});
