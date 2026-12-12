// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DeviceEntry, ProfilePayload } from "@bootible/core";
import { DEFAULT_DECK_CONFIG } from "@bootible/core/browser";
import QRCode from "qrcode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../features/deck/adapter";
import "../features/rog/adapter";
import type { MediaActionMethod } from "../components/MediaBuilder";
import { deckState } from "../features/deck/config";
import { rog } from "../lib/rog-state";
import { session } from "../lib/session";
import { surface } from "../lib/surface";
import { createWebBridge } from "./bridge";
import { deckDownload, windowsDownload } from "./download";
import { webHtml } from "./html";
import type { LinkClient, LinkEvent } from "./link";
import { setWebRegistry } from "./registry";
import { clearLoadedProfile, enterLastStep, enterSaved } from "./saved";
import { savedSunshinePass } from "./saved-password";
import { currentChoices } from "./saved-profiles";

// Saved passwords on the handheld's page (design-web-signin.md, choice B): the
// phone sends them after the list is already showing, and the script made on
// the last step sets the loaded profile's Sunshine password without asking.

const appHtml = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../index.html"),
  "utf8",
);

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

const KEY = "B".repeat(87);
const SAVED = "correct horse battery";
const b64 = (text: string) => btoa(text);
const ARRIVED = "Your saved passwords arrived. The script won't ask for them.";
const NOT_INCLUDED = "Saved passwords aren't included. The script asks for them when it runs.";
const INCLUDED = "Your saved Sunshine password is included. The script won't ask for it.";
const SAVED_SIGN_IN = "Sunshine sign-in, with your saved password";

function payload(overrides: Partial<ProfilePayload>): ProfilePayload {
  return {
    id: "p1",
    name: "Lounge",
    version: 1,
    updated_at: 1,
    deleted: 0,
    device_id: "steamdeck",
    base_id: null,
    ui_json: JSON.stringify({ sunshine: { enabled: true, user: "deck" } }),
    secrets_enc: "locked",
    ...overrides,
  };
}

const windowsProfile = payload({
  id: "p2",
  name: "Ally",
  device_id: "rog-ally",
  base_id: "steam-bp",
  ui_json: JSON.stringify({
    ra: { sunshine: true },
    sunshineUser: "gavin",
    sunshinePromptPass: false,
  }),
});

/** A link client whose phone the test plays: `send` is the phone's passwords arriving. */
function fakeClient(saved: ProfilePayload[], key: string | null = KEY) {
  const held: Record<string, string> = {};
  let arrive: (() => void) | null = null;
  const client = {
    start: vi.fn(async (_onEvent: (e: LinkEvent) => void) => ({
      id: "req-1",
      code: "K7QX",
      expiresAt: Date.now() + 600_000,
    })),
    stop: vi.fn(),
    signed: true,
    signedIn: () => client.signed,
    account: () => "u@example.com",
    profiles: async () =>
      saved.map(({ id, name, version, updated_at, deleted }) => ({
        id,
        name,
        version,
        updated_at,
        deleted,
      })),
    profile: async (id: string) => saved.find((p) => p.id === id) as ProfilePayload,
    forget: vi.fn(),
    key: () => key,
    collectPasswords: vi.fn((onArrive: () => void) => {
      arrive = onArrive;
    }),
    hasPasswords: () => client.signed && Object.keys(held).length > 0,
    password: (id: string) => (client.signed ? (held[id] ?? null) : null),
    send(passwords: Record<string, string>) {
      Object.assign(held, passwords);
      arrive?.();
    },
  };
  return client as typeof client & LinkClient;
}

const view = () => document.querySelector('.view[data-view="saved"]') as HTMLElement;
const cards = () => [...view().querySelectorAll<HTMLButtonElement>(".saved-card")];
const notes = () => document.querySelector("#media-main .saved-notes")?.textContent ?? "";

let downloaded: Blob | undefined;

function read(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

async function scriptFrom(method: MediaActionMethod): Promise<string> {
  downloaded = undefined;
  const result = await method.run();
  expect(result.kind).toBe("done");
  if (!downloaded) throw new Error("nothing was downloaded");
  return read(downloaded);
}

/** Open the list, press the first card, and land on the last step. */
async function load(client: ReturnType<typeof fakeClient>): Promise<void> {
  await enterSaved(client);
  cards()[0]?.click();
  await vi.waitFor(() => expect(location.hash).toBe("#media"));
  await enterLastStep();
}

beforeEach(() => {
  surface.web = true;
  setWebRegistry(registry);
  window.bootible = createWebBridge(registry);
  const page = new DOMParser().parseFromString(webHtml(appHtml, { csp: false }), "text/html");
  document.body.innerHTML = page.body.innerHTML;
  history.replaceState(null, "", "#saved");
  session.deviceId = "";
  session.deviceName = "";
  session.deviceOs = "";
  for (const key of Object.keys(deckState)) Reflect.deleteProperty(deckState, key);
  Object.assign(deckState, structuredClone(DEFAULT_DECK_CONFIG));
  rog.selectedBaseId = "";
  rog.sunshineEnabled = false;
  rog.sunshineUser = "";
  rog.sunshinePass = "";
  rog.sunshinePromptPass = false;
  clearLoadedProfile();
  sessionStorage.clear();
  URL.createObjectURL = vi.fn((blob: Blob) => {
    downloaded = blob;
    return "blob:test";
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  surface.web = false;
  vi.restoreAllMocks();
});

describe("the QR code", () => {
  it("carries the handheld's one-time key after the #", async () => {
    const draw = vi.spyOn(QRCode, "toString");
    const client = fakeClient([]);
    client.signed = false;
    await enterSaved(client);
    expect(draw).toHaveBeenCalledWith(`${location.origin}/l/req-1#k=${KEY}`, expect.anything());
  });

  it("is the plain address where the browser could make no key", async () => {
    const draw = vi.spyOn(QRCode, "toString");
    const client = fakeClient([], null);
    client.signed = false;
    await enterSaved(client);
    expect(draw).toHaveBeenCalledWith(`${location.origin}/l/req-1`, expect.anything());
  });
});

describe("the list", () => {
  it("says nothing about passwords until the phone has sent them", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    expect(client.collectPasswords).toHaveBeenCalledTimes(1);
    const line = view().querySelector(".saved-passwords") as HTMLElement;
    expect(line.childElementCount).toBe(0);
    expect(view().textContent).not.toContain(ARRIVED);
  });

  it("says so, in a line that is read out, when they arrive", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ p1: SAVED });
    const line = view().querySelector(".saved-passwords") as HTMLElement;
    expect(line.textContent).toContain(ARRIVED);
    expect(line.querySelector("[aria-live]")).not.toBeNull();
    // Below the account, above the profiles.
    const account = view().querySelector(".saved-account") as HTMLElement;
    const first = cards()[0] as HTMLElement;
    expect(account.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says so straight away on coming back to the list", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ p1: SAVED });
    await enterSaved(client);
    expect(view().querySelector(".saved-passwords")?.textContent).toContain(ARRIVED);
  });

  it("never shows a password", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ p1: SAVED });
    expect(document.body.innerHTML).not.toContain(SAVED);
  });
});

describe("a Steam Deck profile with a saved Sunshine password", () => {
  it("makes a script that sets it and does not ask", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ p1: SAVED });
    await load(client);

    expect(notes()).toContain(INCLUDED);
    expect(notes()).not.toContain(NOT_INCLUDED);
    const script = await scriptFrom(deckDownload());
    expect(script).toContain(`BOOTIBLE_SUN_B64='${b64(SAVED)}'`);
    expect(script).toContain(SAVED_SIGN_IN);
    expect(script).not.toContain(SAVED);
  });

  it("uses a password that arrives after the profile was picked", async () => {
    const client = fakeClient([payload({})]);
    await load(client);
    expect(notes()).toContain(NOT_INCLUDED);
    expect(await scriptFrom(deckDownload())).not.toContain("BOOTIBLE_SUN_B64");

    client.send({ p1: SAVED });
    expect(notes()).toContain(INCLUDED);
    expect(notes()).not.toContain(NOT_INCLUDED);
    expect(await scriptFrom(deckDownload())).toContain(`BOOTIBLE_SUN_B64='${b64(SAVED)}'`);
  });

  it("says what the script will do with it before the download", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ p1: SAVED });
    await load(client);
    const preview = deckDownload().guide?.() as HTMLElement;
    expect(preview.querySelector(".plan-lines")?.textContent).toContain(SAVED_SIGN_IN);
  });

  it("asks on the device when only another profile has one", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ another: SAVED });
    await load(client);
    expect(notes()).toContain(NOT_INCLUDED);
    const script = await scriptFrom(deckDownload());
    expect(script).not.toContain("BOOTIBLE_SUN_B64");
    expect(script).toContain("Sunshine password for");
  });

  it("keeps it out of the choices the page stores and sends", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ p1: SAVED });
    await load(client);
    expect(savedSunshinePass()).toBe(SAVED);
    expect(currentChoices()?.secrets).toEqual({});
    expect(JSON.stringify(currentChoices())).not.toContain(SAVED);
    expect(deckState.sunshine.pass).toBeUndefined();
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(SAVED);
  });

  it("is not carried once a device is picked by hand", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ p1: SAVED });
    await load(client);
    clearLoadedProfile();
    expect(savedSunshinePass()).toBeUndefined();
    expect(await scriptFrom(deckDownload())).not.toContain("BOOTIBLE_SUN_B64");
  });

  it("is not carried once the sign-in has ended", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ p1: SAVED });
    await load(client);
    client.signed = false;
    expect(savedSunshinePass()).toBeUndefined();
    expect(await scriptFrom(deckDownload())).not.toContain("BOOTIBLE_SUN_B64");
  });

  it("is not carried when Sunshine was then turned off", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.send({ p1: SAVED });
    await load(client);
    deckState.sunshine = { ...deckState.sunshine, enabled: false };
    expect(await scriptFrom(deckDownload())).not.toContain(b64(SAVED));
  });
});

describe("a Windows profile with a saved Sunshine password", () => {
  it("makes a script that sets it and does not ask", async () => {
    const client = fakeClient([windowsProfile]);
    await enterSaved(client);
    client.send({ p2: SAVED });
    await load(client);

    expect(notes()).toContain(INCLUDED);
    const script = await scriptFrom(windowsDownload());
    expect(script).toContain(`$bootSunB64 = '${b64(SAVED)}'`);
    expect(script).toContain("Remove-BootibleSunPass $env:BOOTIBLE_CMD");
    expect(script).toContain(SAVED_SIGN_IN);
    expect(script).not.toContain(SAVED);
    expect(rog.sunshinePass).toBe("");
    expect(currentChoices()?.secrets?.sunshinePass ?? "").toBe("");
  });

  it("asks on the device when the phone sent none", async () => {
    const client = fakeClient([windowsProfile]);
    await load(client);
    const script = await scriptFrom(windowsDownload());
    expect(script).not.toContain("bootSunB64");
    expect(script).toContain("Choose a Sunshine password");
  });
});
