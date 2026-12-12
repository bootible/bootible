// @vitest-environment jsdom
import type { DeviceEntry } from "@bootible/core";
import { DEFAULT_DECK_CONFIG } from "@bootible/core/browser";
import { beforeEach, describe, expect, it } from "vitest";
import { deckState } from "../features/deck/config";
import { rog } from "../lib/rog-state";
import { session } from "../lib/session";
import { surface } from "../lib/surface";
import { createWebBridge } from "./bridge";
import { keepChoices, restoreChoices } from "./keep";
import { setWebRegistry } from "./registry";

const KEY = "bootible.setup.choices";

const registry: DeviceEntry[] = [
  {
    id: "rog-ally",
    name: "ROG Ally",
    os: "windows",
    provisioning_models: ["on-device"],
    detect: { manufacturer: "ASUSTeK", models: ["RC71L"] },
  },
  { id: "steamdeck", name: "Steam Deck", os: "steamos", provisioning_models: ["host-media-prep"] },
];

const noGithub = (async () => new Response("[]")) as unknown as typeof fetch;

/** What a reload does to the page: every choice back to how a fresh page has it. */
function reload(): void {
  session.deviceId = "";
  session.deviceName = "";
  session.deviceOs = "";
  session.pickerKind = "";
  for (const key of Object.keys(deckState)) Reflect.deleteProperty(deckState, key);
  Object.assign(deckState, structuredClone(DEFAULT_DECK_CONFIG));
  rog.hostname = "";
  rog.sunshineEnabled = false;
  rog.sunshineUser = "";
  rog.sunshinePass = "";
  rog.sunshinePromptPass = false;
  rog.acctPass = "";
  rog.wifiPass = "";
  rog.selectedApps.clear();
  rog.selectedBaseId = "";
}

function pick(id: string, os: string): void {
  session.deviceId = id;
  session.deviceName = id;
  session.deviceOs = os;
}

beforeEach(() => {
  surface.web = true;
  setWebRegistry(registry);
  window.bootible = createWebBridge(registry, noGithub);
  sessionStorage.clear();
  reload();
});

describe("the setup page's choices through a reload", () => {
  it("puts a Deck's choices back", async () => {
    pick("steamdeck", "steamos");
    deckState.hostname = "couch";
    deckState.sunshine = { ...deckState.sunshine, enabled: true, user: "me" };
    session.pickerKind = "emulators";
    keepChoices();
    reload();

    expect(await restoreChoices()).toBe(true);
    expect(session).toMatchObject({
      deviceId: "steamdeck",
      deviceOs: "steamos",
      pickerKind: "emulators",
    });
    expect(session.deviceName).toBe("Steam Deck");
    expect(deckState.hostname).toBe("couch");
    expect(deckState.sunshine).toMatchObject({ enabled: true, user: "me" });
  });

  it("puts a Windows handheld's choices back", async () => {
    pick("rog-ally", "windows");
    rog.hostname = "ally";
    rog.sunshineEnabled = true;
    rog.sunshineUser = "me";
    rog.selectedApps.add("moonlight");
    keepChoices();
    reload();

    expect(await restoreChoices()).toBe(true);
    expect(session.deviceId).toBe("rog-ally");
    expect(rog.hostname).toBe("ally");
    expect(rog.sunshineEnabled).toBe(true);
    expect(rog.sunshineUser).toBe("me");
    expect([...rog.selectedApps]).toEqual(["moonlight"]);
  });

  it("never writes a password down, and never brings one back", async () => {
    pick("rog-ally", "windows");
    rog.sunshineEnabled = true;
    rog.sunshinePass = "hunter2-sunshine";
    rog.acctPass = "hunter2-account";
    rog.wifiPass = "hunter2-wifi";
    keepChoices();
    expect(sessionStorage.getItem(KEY)).not.toContain("hunter2");

    pick("steamdeck", "steamos");
    deckState.sunshine = { ...deckState.sunshine, enabled: true, pass: "hunter2-deck" };
    keepChoices();
    expect(sessionStorage.getItem(KEY)).not.toContain("hunter2");

    // Even if something else wrote one into the tab's storage.
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "{}");
    kept.profile.secrets = { sunshinePass: "planted" };
    sessionStorage.setItem(KEY, JSON.stringify(kept));
    reload();
    await restoreChoices();
    expect(deckState.sunshine.pass).toBeUndefined();
  });

  it("keeps nothing before a device is picked, and forgets what it had", () => {
    pick("steamdeck", "steamos");
    keepChoices();
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
    reload();
    keepChoices();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("starts as new when there is nothing kept", async () => {
    expect(await restoreChoices()).toBe(false);
    expect(session.deviceId).toBe("");
  });

  it.each([
    ["text that is not JSON", "{not json"],
    [
      "a device the page does not set up",
      JSON.stringify({ deviceId: "gone", profile: { ui: {} } }),
    ],
    ["no choices", JSON.stringify({ deviceId: "steamdeck" })],
    ["a list", "[1, 2]"],
  ])("starts as new, without an error, when what was kept is %s", async (_what, text) => {
    sessionStorage.setItem(KEY, text);
    expect(await restoreChoices()).toBe(false);
    expect(session.deviceId).toBe("");
  });
});
