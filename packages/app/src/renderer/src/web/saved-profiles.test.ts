// @vitest-environment jsdom
import type { DeviceEntry, ProfilePayload } from "@bootible/core";
import { DEFAULT_DECK_CONFIG, REMOVAL_CATALOG } from "@bootible/core/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaActionMethod } from "../components/MediaBuilder";
import { deckProfile, deckState } from "../features/deck/config";
import { rogProfile } from "../features/rog/profile";
import { rog } from "../lib/rog-state";
import { session } from "../lib/session";
import { surface } from "../lib/surface";
import { createWebBridge } from "./bridge";
import { deckDownload, windowsDownload } from "./download";
import { setWebRegistry } from "./registry";
import { loadSaved, savedRows, toProfile } from "./saved-profiles";

const registry: DeviceEntry[] = [
  {
    id: "rog-ally",
    name: "ROG Ally",
    os: "windows",
    provisioning_models: ["on-device"],
    detect: { manufacturer: "ASUSTeK", models: ["RC71L"] },
  },
  { id: "steamdeck", name: "Steam Deck", os: "steamos", provisioning_models: ["host-media-prep"] },
  { id: "ayn-thor", name: "AYN Thor", os: "android", provisioning_models: ["android-host"] },
];

const GITHUB_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGithubKeyForTheTest octocat";
const PASTED_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPastedKeyForTheTest me@pc";
const INSTALL_NOTE = "Install choices, Wi-Fi and wallpaper in this profile aren't used here.";
const PASSWORD_NOTE = "Saved passwords aren't included. The script asks for them when it runs.";

// The last download's blob, so a test can read the script it holds.
let downloaded: Blob | undefined;

/** GitHub as the page sees it: one key for octocat. */
const github = (async () =>
  new Response(JSON.stringify([{ id: 1, key: GITHUB_KEY }]))) as unknown as typeof fetch;

/** Every piece of state back to how a fresh page has it. */
function resetState(): void {
  session.deviceId = "";
  session.deviceName = "";
  session.deviceOs = "";
  for (const key of Object.keys(deckState)) Reflect.deleteProperty(deckState, key);
  Object.assign(deckState, structuredClone(DEFAULT_DECK_CONFIG));
  Object.assign(rog.github, { fetchedFor: "", keys: [], failed: false, pending: undefined });
  rog.pastedKeys = [];
  rog.githubUser = "";
  rog.selectedKeyIds.clear();
  rog.savedSshKeys = [];
  rog.sshKeyNames = [];
  rog.sunshineEnabled = false;
  rog.sunshineUser = "";
  rog.sunshinePass = "";
  rog.sunshinePromptPass = false;
  rog.sunshineHost = false;
  rog.moonlight = false;
  rog.moonlightHost = false;
  rog.rdp = false;
  rog.hostname = "";
  rog.edition = "home";
  rog.accountMode = "local";
  rog.acctUser = "";
  rog.acctPass = "";
  rog.wifiSsid = "";
  rog.wifiPass = "";
  rog.baseOptions = [];
  rog.selectedBaseId = "";
  rog.customiseHydrated = false;
  rog.keepRestoredCustomise = false;
  rog.disabledModules.clear();
  rog.enabledExtras.clear();
  rog.selectedRemovals.clear();
  rog.selectedApps.clear();
  rog.defaultBrowser = undefined;
  rog.staticIp = undefined;
  rog.wallpaperPath = "";
  rog.lockscreenPath = "";
}

function read(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

/** Run the last step's download and return the script's text. */
async function scriptFrom(method: MediaActionMethod): Promise<string> {
  downloaded = undefined;
  const result = await method.run();
  expect(result.kind).toBe("done");
  if (!downloaded) throw new Error("nothing was downloaded");
  return read(downloaded);
}

function payload(overrides: Partial<ProfilePayload>): ProfilePayload {
  return {
    id: "p1",
    name: "Living room",
    version: 1,
    updated_at: 1,
    deleted: 0,
    device_id: "rog-ally",
    base_id: "steam-bp",
    ui_json: "{}",
    secrets_enc: null,
    ...overrides,
  };
}

beforeEach(() => {
  surface.web = true;
  setWebRegistry(registry);
  window.bootible = createWebBridge(registry, github);
  resetState();
  URL.createObjectURL = vi.fn((blob: Blob) => {
    downloaded = blob;
    return "blob:test";
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  // The script carries the day it was made and a random build id; both are held
  // still so two scripts made from the same choices can be compared whole.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T09:00:00Z") });
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(
    <T extends ArrayBufferView>(array: T): T => {
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(7);
      return array;
    },
  );
});

afterEach(() => {
  surface.web = false;
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetState();
});

describe("loading a saved profile", () => {
  it("gives the same Deck script as making the same choices by hand", async () => {
    session.deviceId = "steamdeck";
    session.deviceName = "Steam Deck";
    session.deviceOs = "steamos";
    deckState.flatpakApps = ["flatseal", "discord", "firefox", "moonlight"];
    deckState.defaultBrowser = "firefox";
    deckState.hostname = "lounge-deck";
    deckState.createSnapshot = false;
    deckState.ssh = {
      enabled: true,
      port: 2222,
      authorizedKeys: [PASTED_KEY],
      githubUser: "octocat",
    };
    deckState.decky = { enabled: true, plugins: ["CSS Loader"] };
    deckState.proton = { ge: false, protonUpQt: true, protontricks: false };
    deckState.emudeck = true;
    deckState.emulationStorage = "sdcard";
    deckState.sunshine = { enabled: true, user: "gavin", promptPass: true };
    deckState.rdp = true;
    deckState.tailscale = true;
    deckState.passwordManagers = { managers: ["bitwarden"], method: "distrobox" };
    deckState.staticIp = {
      iface: "wifi",
      ip: "10.90.102.21",
      prefix: 24,
      gateway: "10.90.102.1",
      dns: "10.90.102.1",
    };
    const byHand = await scriptFrom(deckDownload());

    const profile = deckProfile.capture("Lounge");
    const saved = payload({
      name: "Lounge",
      device_id: "steamdeck",
      base_id: profile.baseId ?? null,
      ui_json: JSON.stringify(profile.ui),
    });
    resetState();
    await loadSaved(saved);

    expect(session.deviceId).toBe("steamdeck");
    expect(session.deviceName).toBe("Steam Deck");
    expect(session.deviceOs).toBe("steamos");
    expect(await scriptFrom(deckDownload())).toBe(byHand);
  });

  it("gives the same Windows script as making the same choices by hand", async () => {
    session.deviceId = "rog-ally";
    session.deviceName = "ROG Ally";
    session.deviceOs = "windows";
    rog.baseOptions = await createWebBridge(registry).getBases();
    rog.selectedBaseId = "raw";
    rog.selectedApps.add("discord");
    rog.selectedApps.add("firefox");
    rog.selectedApps.add("7zip");
    rog.defaultBrowser = "firefox";
    for (const r of REMOVAL_CATALOG.slice(0, 2)) rog.selectedRemovals.add(r.id);
    rog.disabledModules.add("display");
    rog.hostname = "vengeance";
    rog.staticIp = {
      iface: "wifi",
      ip: "10.90.102.11",
      prefix: 24,
      gateway: "10.90.102.1",
      dns: "10.90.102.1",
    };
    rog.pastedKeys = [PASTED_KEY];
    // The SSH screen looks the GitHub user's keys up as it is typed.
    rog.githubUser = "octocat";
    Object.assign(rog.github, { fetchedFor: "octocat", keys: [GITHUB_KEY], failed: false });
    rog.sunshineEnabled = true;
    rog.sunshineUser = "gavin";
    rog.sunshinePromptPass = true;
    rog.moonlight = true;
    // The web page offers Remote Desktop whatever the edition: the script
    // finds the edition out on the device.
    rog.rdp = true;
    const byHand = await scriptFrom(windowsDownload());
    expect(byHand).toContain(GITHUB_KEY);

    const profile = rogProfile.capture("Vengeance");
    const saved = payload({
      name: "Vengeance",
      device_id: "rog-ally",
      base_id: profile.baseId ?? null,
      ui_json: JSON.stringify(profile.ui),
    });
    resetState();
    await loadSaved(saved);

    expect(session.deviceId).toBe("rog-ally");
    expect(session.deviceName).toBe("ROG Ally");
    expect(session.deviceOs).toBe("windows");
    expect(await scriptFrom(windowsDownload())).toBe(byHand);
  });

  it("never carries a saved password", async () => {
    const windows = payload({
      ui_json: JSON.stringify({
        ra: { sunshine: true },
        sunshineUser: "gavin",
        sunshinePromptPass: false,
      }),
      secrets_enc: "x",
    });
    expect(toProfile(windows).secrets).toEqual({});
    rog.sunshinePass = "left over";
    rog.acctPass = "left over";
    rog.wifiPass = "left over";
    await loadSaved(windows);
    expect(rog.sunshinePass).toBe("");
    expect(rog.acctPass).toBe("");
    expect(rog.wifiPass).toBe("");

    deckState.sunshine = { enabled: true, user: "gavin", pass: "left over" };
    await loadSaved(
      payload({
        device_id: "steamdeck",
        base_id: null,
        ui_json: JSON.stringify({ sunshine: { enabled: true, user: "gavin", pass: "hunter2" } }),
        secrets_enc: "x",
      }),
    );
    expect(deckState.sunshine.pass).toBeUndefined();
    expect(await scriptFrom(deckDownload())).not.toContain("hunter2");
  });

  it("loads when ui_json is not an object", async () => {
    for (const ui_json of ["[]", "null", "not json", '"text"', "42"]) {
      resetState();
      const saved = payload({ device_id: "steamdeck", base_id: null, ui_json });
      expect(toProfile(saved).ui).toEqual({});
      deckState.emudeck = true;
      await expect(loadSaved(saved)).resolves.toEqual({ notes: [] });
      expect(deckState).toEqual(DEFAULT_DECK_CONFIG);

      resetState();
      rog.hostname = "left over";
      await expect(loadSaved(payload({ ui_json }))).resolves.toEqual({ notes: [] });
      expect(rog.hostname).toBe("");
      expect(rog.selectedBaseId).toBe("steam-bp");
      expect(rog.selectedApps.size).toBe(0);
    }
  });

  it("drops app ids that are not in the catalogue", async () => {
    await loadSaved(
      payload({
        ui_json: JSON.stringify({ selectedApps: ["discord", "not-a-real-app"] }),
      }),
    );
    const windows = await scriptFrom(windowsDownload());
    expect(windows).toContain("discord");
    expect(windows).not.toContain("not-a-real-app");

    await loadSaved(
      payload({
        device_id: "steamdeck",
        base_id: null,
        ui_json: JSON.stringify({ flatpakApps: ["discord", "not-a-real-app"] }),
      }),
    );
    const deck = await scriptFrom(deckDownload());
    expect(deck).toContain("com.discordapp.Discord");
    expect(deck).not.toContain("not-a-real-app");
  });

  it("falls back when the base has no installed-system form", async () => {
    const { notes } = await loadSaved(payload({ base_id: "full-rog" }));
    const offered = (await createWebBridge(registry).getBases()).map((b) => b.id);
    expect(offered).not.toContain("full-rog");
    expect(offered).toContain(rog.selectedBaseId);
    expect(rog.selectedBaseId).toBe("steam-bp");
    expect(notes).toEqual([
      "This profile uses the “Full ROG, stripped” base, which only the bootible app can set up. This page will set it up as “Tune Windows and start in Steam Big Picture”.",
    ]);
  });

  it("keeps the profile's base over one picked earlier", async () => {
    rog.selectedBaseId = "steam-bp";
    const { notes } = await loadSaved(payload({ base_id: "raw" }));
    expect(rog.selectedBaseId).toBe("raw");
    expect(notes).toEqual([]);
  });

  it("says install-only choices aren't used", async () => {
    for (const ui of [
      { edition: "pro" },
      { accountMode: "microsoft" },
      { acctUser: "gavin" },
      { wifiSsid: "Home" },
      { wallpaperPath: "C:\\Pictures\\deck.png" },
      { lockscreenPath: "C:\\Pictures\\lock.png" },
    ]) {
      const { notes } = await loadSaved(payload({ ui_json: JSON.stringify(ui) }));
      expect(notes, JSON.stringify(ui)).toEqual([INSTALL_NOTE]);
    }
    const defaults = await loadSaved(
      payload({
        ui_json: JSON.stringify({
          edition: "home",
          accountMode: "local",
          acctUser: "",
          wifiSsid: "",
          wallpaperPath: "",
          lockscreenPath: "",
        }),
      }),
    );
    expect(defaults.notes).toEqual([]);
  });

  it("does not wait on a GitHub lookup that never answers", async () => {
    window.bootible = createWebBridge(registry, (() => new Promise(() => {})) as typeof fetch);
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout"],
      now: new Date("2026-12-07T09:00:00Z"),
    });
    const loading = loadSaved(payload({ ui_json: JSON.stringify({ githubUser: "octocat" }) }));
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(loading).resolves.toEqual({ notes: [] });
    expect(rog.github.failed).toBe(true);
    expect(rog.github.keys).toEqual([]);

    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T09:00:00Z") });
    // With no keys found here, the script fetches the user's keys on the device.
    expect(await scriptFrom(windowsDownload())).toContain("octocat");
  });

  it("drops a late answer for a user that is no longer the one chosen", async () => {
    let answer: (r: Response) => void = () => {};
    const lookup = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    window.bootible = createWebBridge(registry, lookup as unknown as typeof fetch);
    const first = loadSaved(payload({ ui_json: JSON.stringify({ githubUser: "octocat" }) }));
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1));

    await loadSaved(payload({ ui_json: JSON.stringify({ hostname: "no-github" }) }));
    expect(rog.githubUser).toBe("");
    answer(new Response(JSON.stringify([{ id: 1, key: GITHUB_KEY }])));
    await first;

    expect(rog.github).toMatchObject({ fetchedFor: "", keys: [], failed: false });
    expect(await scriptFrom(windowsDownload())).not.toContain(GITHUB_KEY);
  });

  it("says passwords are left to the device when streaming is on", async () => {
    const windows = await loadSaved(
      payload({ ui_json: JSON.stringify({ ra: { sunshine: true }, wifiSsid: "Home" }) }),
    );
    expect(windows.notes).toEqual([PASSWORD_NOTE, INSTALL_NOTE]);
    const deck = await loadSaved(
      payload({
        device_id: "steamdeck",
        base_id: null,
        ui_json: JSON.stringify({ sunshine: { enabled: true } }),
      }),
    );
    expect(deck.notes).toEqual([PASSWORD_NOTE]);
  });
});

describe("the saved profile list", () => {
  it("lists profiles newest first, with the device's name", () => {
    const rows = savedRows(
      [
        payload({ id: "old", name: "Old", updated_at: 10 }),
        payload({ id: "new", name: "New", updated_at: 30, device_id: "steamdeck" }),
      ],
      registry,
    );
    expect(rows).toEqual([
      { id: "new", name: "New", deviceName: "Steam Deck", usable: true },
      { id: "old", name: "Old", deviceName: "ROG Ally", usable: true },
    ]);
  });

  it("lists an Android profile as not usable here", () => {
    const [row] = savedRows([payload({ device_id: "ayn-thor", base_id: null })], registry);
    expect(row).toEqual({
      id: "p1",
      name: "Living room",
      deviceName: "AYN Thor",
      usable: false,
      why: "Set this one up from the bootible app.",
    });
  });

  it("lists a profile for an unknown device as not usable", () => {
    const rows = savedRows(
      [payload({ id: "a", device_id: "a-future-handheld" }), payload({ id: "b", device_id: null })],
      registry,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.usable).toBe(false);
      expect(row.why).toBe("Set this one up from the bootible app.");
    }
  });
});
