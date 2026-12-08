// @vitest-environment jsdom
import type { AppGroup } from "@bootible/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rog } from "../../lib/rog-state";
import { session } from "../../lib/session";
import { enterApps } from "../wizard/screens";
import { rogAccess, rogAccessSummary } from "./access";
import { withAccessTools } from "./access-tools";
import "./adapter";
import { pickedCount } from "./pickers";

// Every remote-access tool has one switch, shown on the Access screen and in the
// apps list. These tests turn each one on in one place and read it in the other.

const groups: AppGroup[] = [
  {
    id: "streaming",
    label: "Streaming",
    apps: [
      { id: "moonlight", name: "Moonlight" },
      { id: "parsec", name: "Parsec" },
    ],
  },
  { id: "network", label: "Network", apps: [{ id: "tailscale", name: "Tailscale" }] },
];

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
  const a = rogAccess();
  if (!a.streaming || !a.remoteAccess) throw new Error("no streaming or remote access");
  return { streaming: a.streaming, remoteAccess: a.remoteAccess };
};
const option = (id: string) =>
  access()
    .remoteAccess.options()
    .find((o) => o.id === id);

describe("one switch for each remote-access tool on a Windows handheld", () => {
  const before = { ...rog };
  beforeEach(() => {
    document.body.innerHTML =
      '<h1 data-field="apps-title"></h1><p data-field="apps-sub"></p>' +
      '<p id="apps-count"></p><div id="apps-body"></div>';
    (window as unknown as { bootible: unknown }).bootible = { getAppGroups: async () => groups };
    session.deviceId = "rog-ally-x";
    session.deviceOs = "windows";
    rog.appsHydrated = false;
    rog.appGroups = [];
    rog.selectedApps = new Set();
    rog.sunshineEnabled = false;
    rog.moonlight = false;
  });
  afterEach(() => {
    Object.assign(rog, before);
    session.deviceOs = "";
    session.deviceId = "";
  });

  it("the apps list shows Sunshine next to Moonlight, once", () => {
    const shown = withAccessTools(groups);
    expect(shown[0]?.apps.map((a) => a.id)).toEqual(["moonlight", "sunshine", "parsec"]);
    expect(withAccessTools(shown)[0]?.apps.filter((a) => a.id === "sunshine")).toHaveLength(1);
    // A group with no Moonlight is left alone.
    expect(shown[1]).toBe(groups[1]);
  });

  it("Sunshine ticked in the apps list is Sunshine on the Access screen", async () => {
    await openApps();
    expect(box("sunshine").checked).toBe(false);
    tick("sunshine", true);
    expect(rog.sunshineEnabled).toBe(true);
    expect(access().streaming.value().sunshineEnabled).toBe(true);
    // It is installed by the setup flow, never as a plain app.
    expect(rog.selectedApps.has("sunshine")).toBe(false);
    expect(pickedCount("apps")).toBe(1);
  });

  it("Sunshine turned on on the Access screen is ticked in the apps list", async () => {
    const { streaming } = access();
    streaming.set({ ...streaming.value(), sunshineEnabled: true });
    await openApps();
    expect(box("sunshine").checked).toBe(true);
    tick("sunshine", false);
    expect(access().streaming.value().sunshineEnabled).toBe(false);
  });

  it("Moonlight is one switch in both places", async () => {
    await openApps();
    tick("moonlight", true);
    expect(access().streaming.value().moonlight).toBe(true);
    expect(rog.selectedApps.has("moonlight")).toBe(false);
    const { streaming } = access();
    streaming.set({ ...streaming.value(), moonlight: false });
    await openApps();
    expect(box("moonlight").checked).toBe(false);
  });

  it("a profile saved with only the Moonlight app picked still shows it on, and off turns it off everywhere", async () => {
    rog.selectedApps = new Set(["moonlight"]);
    expect(access().streaming.value().moonlight).toBe(true);
    await openApps();
    expect(box("moonlight").checked).toBe(true);
    tick("moonlight", false);
    expect(rog.moonlight).toBe(false);
    expect(rog.selectedApps.has("moonlight")).toBe(false);
    expect(access().streaming.value().moonlight).toBe(false);
  });

  it("the Access screen offers Tailscale, and it is the apps list's Tailscale", async () => {
    expect(option("tailscale")?.enabled).toBe(false);
    access().remoteAccess.toggle("tailscale", true);
    expect(option("tailscale")?.enabled).toBe(true);
    expect(rog.selectedApps.has("tailscale")).toBe(true);
    await openApps();
    expect(box("tailscale").checked).toBe(true);
    tick("tailscale", false);
    expect(option("tailscale")?.enabled).toBe(false);
  });

  it("ticking the whole Streaming group turns on both streaming tools", async () => {
    await openApps();
    const group = document.querySelector<HTMLInputElement>('input[data-group-check="streaming"]');
    if (!group) throw new Error("no group checkbox");
    group.checked = true;
    group.dispatchEvent(new Event("change", { bubbles: true }));
    const v = access().streaming.value();
    expect(v.sunshineEnabled).toBe(true);
    expect(v.moonlight).toBe(true);
    expect([...rog.selectedApps]).toEqual(["parsec"]);
  });

  it("the summary's streaming line follows the one Moonlight switch", () => {
    rog.selectedApps = new Set(["moonlight"]);
    const line = rogAccessSummary().find((r) => r.key === "streaming");
    expect(line?.value).toContain("Moonlight");
  });
});
