// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CloudProfileSummary, DeviceEntry, ProfilePayload } from "@bootible/core";
import QRCode from "qrcode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../features/deck/adapter";
import "../features/rog/adapter";
import { rog } from "../lib/rog-state";
import { session } from "../lib/session";
import { surface } from "../lib/surface";
import { createWebBridge } from "./bridge";
import { webHtml } from "./html";
import { type LinkClient, type LinkEvent, LinkStartError, SignInEnded } from "./link";
import { setWebRegistry } from "./registry";
import { clearLoadedProfile, enterLastStep, enterSaved, loadedProfile } from "./saved";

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
  { id: "ayn-thor", name: "AYN Thor", os: "android", provisioning_models: ["android-host"] },
];

function payload(overrides: Partial<ProfilePayload>): ProfilePayload {
  return {
    id: "p1",
    name: "Living room",
    version: 1,
    updated_at: 1,
    deleted: 0,
    device_id: "steamdeck",
    base_id: null,
    ui_json: "{}",
    secrets_enc: null,
    ...overrides,
  };
}

function summary(p: ProfilePayload): CloudProfileSummary {
  return {
    id: p.id,
    name: p.name,
    version: p.version,
    updated_at: p.updated_at,
    deleted: p.deleted,
  };
}

interface FakeClient extends LinkClient {
  signed: boolean;
  email: string | null;
  emit(e: LinkEvent): void;
  start: ReturnType<typeof vi.fn> & LinkClient["start"];
  stop: ReturnType<typeof vi.fn> & LinkClient["stop"];
  profiles: ReturnType<typeof vi.fn> & LinkClient["profiles"];
  profile: ReturnType<typeof vi.fn> & LinkClient["profile"];
}

/** A link client whose phone and server the test plays. */
function fakeClient(saved: ProfilePayload[] = []): FakeClient {
  let listener: ((e: LinkEvent) => void) | null = null;
  const client = {
    signed: false,
    email: null as string | null,
    emit: (e: LinkEvent) => listener?.(e),
    start: vi.fn(async (onEvent: (e: LinkEvent) => void) => {
      listener = onEvent;
      return { id: "req-1", code: "K7QX", expiresAt: Date.now() + 600_000 };
    }),
    stop: vi.fn(),
    signedIn: () => client.signed,
    account: () => (client.signed ? client.email : null),
    profiles: vi.fn(async () => saved.map(summary)),
    profile: vi.fn(async (id: string) => {
      const found = saved.find((p) => p.id === id);
      if (!found) throw new Error("not found");
      return found;
    }),
    forget: vi.fn(),
  };
  return client as unknown as FakeClient;
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve: (v: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const view = () => document.querySelector('.view[data-view="saved"]') as HTMLElement;
const heading = () => view().querySelector("h1") as HTMLElement;
const cards = () => [...view().querySelectorAll<HTMLButtonElement>(".saved-card")];
const button = (label: string) =>
  [...view().querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === label,
  );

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
  rog.selectedBaseId = "";
  clearLoadedProfile();
});

afterEach(() => {
  surface.web = false;
  vi.restoreAllMocks();
});

describe("the QR code", () => {
  it("shows a QR code and the code, with nothing to type", async () => {
    await enterSaved(fakeClient());
    expect(heading().textContent).toBe("Scan this with your phone");
    expect(view().querySelector(".saved-qr svg")).not.toBeNull();
    expect(view().querySelector(".saved-code")?.textContent).toBe("K7QX");
    // The code sits in the same block as the QR code, so both stay on one screen.
    expect(view().querySelector(".saved-pair .saved-qr")).not.toBeNull();
    expect(view().querySelector(".saved-pair .saved-code")).not.toBeNull();
    expect(view().textContent).toContain("Your phone will show this code");
    expect(view().textContent).toContain("This code lasts 10 minutes.");
    expect(view().querySelectorAll("input, textarea").length).toBe(0);
  });

  it("encodes the page's own /l/ address", async () => {
    const draw = vi.spyOn(QRCode, "toString");
    await enterSaved(fakeClient());
    expect(draw).toHaveBeenCalledWith(
      `${location.origin}/l/req-1`,
      expect.objectContaining({ type: "svg", errorCorrectionLevel: "M" }),
    );
  });

  it("says when bootible can't be reached, above the code, until it can", async () => {
    const client = fakeClient();
    await enterSaved(client);
    client.emit({ kind: "unreachable" });
    const banner = view().querySelector(".saved-reach");
    expect(banner?.textContent).toContain(
      "Couldn't reach bootible. Check your connection and try again.",
    );
    const qr = view().querySelector(".saved-qr") as HTMLElement;
    expect(
      (banner as HTMLElement).compareDocumentPosition(qr) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    client.emit({ kind: "reachable" });
    expect(view().textContent).not.toContain("Couldn't reach bootible.");
  });

  it("turns into the list when the phone approves", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.signed = true;
    client.emit({ kind: "approved" });
    await vi.waitFor(() => expect(cards()).toHaveLength(1));
    expect(heading().textContent).toBe("Your saved profiles");
    expect(view().querySelector(".saved-qr")).toBeNull();
    // The QR code is gone, so focus moves to the new heading, not into nothing.
    expect(document.activeElement).toBe(heading());
  });

  it("offers a new code after a refusal and after running out", async () => {
    const client = fakeClient();
    await enterSaved(client);
    client.emit({ kind: "refused" });
    expect(view().textContent).toContain("Your phone said no.");
    expect(heading().textContent).toBe("Your phone said no.");
    expect(view().querySelector(".saved-qr")).toBeNull();
    expect(document.activeElement).toBe(button("Show a new code"));
    button("Show a new code")?.click();
    await vi.waitFor(() => expect(view().querySelector(".saved-qr svg")).not.toBeNull());
    expect(client.start).toHaveBeenCalledTimes(2);

    client.emit({ kind: "expired" });
    expect(view().textContent).toContain("This code has run out.");
    expect(heading().textContent).toBe("This code has run out.");
    button("Show a new code")?.click();
    await vi.waitFor(() => expect(view().querySelector(".saved-qr svg")).not.toBeNull());
    expect(heading().textContent).toBe("Scan this with your phone");
    expect(client.start).toHaveBeenCalledTimes(3);
  });

  it.each([
    [0, "Couldn't reach bootible. Check your connection and try again."],
    [429, "Too many tries. Wait a minute, then try again."],
    [403, "Something went wrong. Try again."],
    [500, "Something went wrong. Try again."],
  ])("when a code can't be started (%i) it says so and offers to try again", async (status, message) => {
    const client = fakeClient();
    client.start.mockRejectedValueOnce(new LinkStartError(status));
    await enterSaved(client);
    expect(view().textContent).toContain(message);
    expect(view().querySelector(".saved-qr")).toBeNull();
    expect(document.activeElement).toBe(button("Try again"));
    button("Try again")?.click();
    await vi.waitFor(() => expect(view().querySelector(".saved-qr svg")).not.toBeNull());
    expect(client.start).toHaveBeenCalledTimes(2);
  });
});

describe("the list", () => {
  it("says it is loading while the profiles are read", async () => {
    const client = fakeClient([payload({})]);
    const gate = deferred<CloudProfileSummary[]>();
    client.profiles.mockReturnValueOnce(gate.promise);
    client.signed = true;
    const entered = enterSaved(client);
    await vi.waitFor(() => expect(view().textContent).toContain("Loading your profiles…"));
    gate.resolve([summary(payload({}))]);
    await entered;
    expect(cards()).toHaveLength(1);
    expect(view().textContent).not.toContain("Loading your profiles…");
  });

  it("shows one card per profile with its name and device, newest first, without deleted ones", async () => {
    const client = fakeClient([
      payload({ id: "a", name: "Older", updated_at: 1 }),
      payload({ id: "b", name: "Newer", device_id: "rog-ally", updated_at: 5 }),
      payload({ id: "c", name: "Gone", deleted: 1 }),
    ]);
    client.signed = true;
    await enterSaved(client);
    expect(cards().map((c) => c.querySelector(".method-name")?.textContent)).toEqual([
      "Newer",
      "Older",
    ]);
    expect(cards()[0]?.textContent).toContain("ROG Ally");
    expect(cards()[1]?.textContent).toContain("Steam Deck");
    expect(client.profile).not.toHaveBeenCalledWith("c");
  });

  it("shows a disabled card for a profile it cannot use", async () => {
    const client = fakeClient([payload({ id: "t", name: "Thor", device_id: "ayn-thor" })]);
    client.signed = true;
    await enterSaved(client);
    const [card] = cards();
    expect(card?.getAttribute("aria-disabled")).toBe("true");
    expect(card?.textContent).toContain("Set this one up from the bootible app.");
    card?.click();
    await Promise.resolve();
    expect(location.hash).toBe("#saved");
    expect(loadedProfile()).toBeNull();
  });

  it("names the account above the list", async () => {
    const client = fakeClient([payload({})]);
    client.signed = true;
    client.email = "u@example.com";
    await enterSaved(client);
    const line = view().querySelector(".saved-account") as HTMLElement;
    expect(line.textContent).toBe("Signed in as u@example.com");
    const list = view().querySelector(".saved-list") as HTMLElement;
    expect(line.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names the account above the line that says there are no profiles", async () => {
    const client = fakeClient([]);
    client.signed = true;
    client.email = "u@example.com";
    await enterSaved(client);
    const line = view().querySelector(".saved-account") as HTMLElement;
    expect(line.textContent).toBe("Signed in as u@example.com");
    expect(line.nextElementSibling?.textContent).toContain("No saved profiles yet.");
  });

  it("sets the account as text, never as markup", async () => {
    const client = fakeClient([payload({})]);
    client.signed = true;
    client.email = "<img src=x>@example.com";
    await enterSaved(client);
    const line = view().querySelector(".saved-account") as HTMLElement;
    expect(line.textContent).toBe("Signed in as <img src=x>@example.com");
    expect(line.querySelector("img")).toBeNull();
  });

  it("shows no account line when there is no email", async () => {
    const client = fakeClient([payload({})]);
    client.signed = true;
    await enterSaved(client);
    expect(cards()).toHaveLength(1);
    expect(view().querySelector(".saved-account")).toBeNull();
    expect(view().textContent).not.toContain("Signed in as");
  });

  it("says so when there are no profiles", async () => {
    const client = fakeClient([]);
    client.signed = true;
    await enterSaved(client);
    expect(heading().textContent).toBe("Your saved profiles");
    expect(view().textContent).toContain(
      "No saved profiles yet. Save one from the bootible app on your computer.",
    );
    expect(cards()).toHaveLength(0);
  });

  it("leaves out a profile it could not read and shows the rest", async () => {
    const client = fakeClient([
      payload({ id: "a", name: "Good" }),
      payload({ id: "b", name: "Bad" }),
    ]);
    client.profile.mockImplementation(async (id: string) => {
      if (id === "b") throw new Error("Reading your profiles failed (500).");
      return payload({ id: "a", name: "Good" });
    });
    client.signed = true;
    await enterSaved(client);
    expect(cards().map((c) => c.querySelector(".method-name")?.textContent)).toEqual(["Good"]);
  });

  it("says it couldn't load the profiles when none can be read, and tries again", async () => {
    const client = fakeClient([payload({ id: "a" }), payload({ id: "b" })]);
    client.profile.mockRejectedValue(new Error("Reading your profiles failed (500)."));
    client.signed = true;
    await enterSaved(client);
    expect(view().textContent).toContain("Couldn't load your profiles.");
    expect(cards()).toHaveLength(0);
    client.profile.mockImplementation(async (id: string) => payload({ id }));
    button("Try again")?.click();
    await vi.waitFor(() => expect(cards()).toHaveLength(2));
  });

  it("says it couldn't load the profiles when the list can't be read", async () => {
    const client = fakeClient();
    client.profiles.mockRejectedValueOnce(new Error("Reading your profiles failed (500)."));
    client.signed = true;
    await enterSaved(client);
    expect(view().textContent).toContain("Couldn't load your profiles.");
    expect(button("Try again")).toBeDefined();
  });
});

describe("loading a profile", () => {
  it("a press loads the profile and goes to the last step", async () => {
    const client = fakeClient([payload({ name: "Lounge" })]);
    client.signed = true;
    await enterSaved(client);
    cards()[0]?.click();
    await vi.waitFor(() => expect(location.hash).toBe("#media"));
    expect(session.deviceId).toBe("steamdeck");
    expect(loadedProfile()?.name).toBe("Lounge");
  });

  it("disables every card while one loads, and loads it once", async () => {
    const client = fakeClient([
      payload({ id: "a", name: "One", updated_at: 2 }),
      payload({ id: "b", name: "Two", updated_at: 1 }),
    ]);
    client.signed = true;
    await enterSaved(client);
    const bridge = createWebBridge(registry);
    const gate = deferred<Awaited<ReturnType<typeof bridge.selectDevice>>>();
    const selectDevice = vi.fn(() => gate.promise);
    window.bootible = { ...bridge, selectDevice };
    const [first, second] = cards();
    first?.click();
    expect(cards().every((c) => c.getAttribute("aria-disabled") === "true")).toBe(true);
    expect(first?.getAttribute("aria-busy")).toBe("true");
    first?.click();
    second?.click();
    expect(selectDevice).toHaveBeenCalledTimes(1);
    gate.resolve(await bridge.selectDevice("steamdeck"));
    await vi.waitFor(() => expect(location.hash).toBe("#media"));
    expect(loadedProfile()?.name).toBe("One");
  });

  it("says when a profile couldn't be loaded and lets the person pick again", async () => {
    const client = fakeClient([payload({ id: "a", name: "One" })]);
    client.signed = true;
    await enterSaved(client);
    window.bootible = { ...createWebBridge(registry), selectDevice: vi.fn(async () => null) };
    cards()[0]?.click();
    await vi.waitFor(() =>
      expect(view().textContent).toContain("Couldn't load that profile. Try again."),
    );
    expect(cards()[0]?.getAttribute("aria-disabled")).not.toBe("true");
    expect(cards()[0]?.getAttribute("aria-busy")).not.toBe("true");
    expect(location.hash).toBe("#saved");
    expect(loadedProfile()).toBeNull();
  });

  it("shows the notes on the last step", async () => {
    const client = fakeClient([
      payload({ name: "Lounge", device_id: "rog-ally", ui_json: '{"wifiSsid":"home"}' }),
    ]);
    client.signed = true;
    await enterSaved(client);
    cards()[0]?.click();
    await vi.waitFor(() => expect(location.hash).toBe("#media"));
    await enterLastStep();
    const main = document.querySelector("#media-main") as HTMLElement;
    const notes = main.querySelector(".saved-notes") as HTMLElement;
    expect(main.firstElementChild).toBe(notes);
    expect(notes.querySelector("h2")?.textContent).toBe("From your saved profile “Lounge”");
    expect(notes.textContent).toContain(
      "Install choices, Wi-Fi and wallpaper in this profile aren't used here.",
    );
    // Shown again, not twice.
    await enterLastStep();
    expect(main.querySelectorAll(".saved-notes")).toHaveLength(1);
  });

  it("shows nothing on the last step when the profile has no notes", async () => {
    const client = fakeClient([payload({ name: "Lounge" })]);
    client.signed = true;
    await enterSaved(client);
    cards()[0]?.click();
    await vi.waitFor(() => expect(location.hash).toBe("#media"));
    expect(loadedProfile()).toEqual({ name: "Lounge", notes: [] });
    await enterLastStep();
    expect(document.querySelector("#media-main .saved-notes")).toBeNull();
  });

  it("a load that finishes after the view is left shows no notes and does not move the page", async () => {
    const client = fakeClient([
      payload({ name: "Lounge", device_id: "rog-ally", ui_json: '{"wifiSsid":"home"}' }),
    ]);
    client.signed = true;
    await enterSaved(client);
    const bridge = createWebBridge(registry);
    const gate = deferred<Awaited<ReturnType<typeof bridge.selectDevice>>>();
    window.bootible = { ...bridge, selectDevice: vi.fn(() => gate.promise) };
    cards()[0]?.click();
    location.hash = "platform";
    await vi.waitFor(() => expect(client.stop).toHaveBeenCalled());
    gate.resolve(await bridge.selectDevice("rog-ally"));
    await vi.waitFor(() => expect(session.deviceId).toBe("rog-ally"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(location.hash).toBe("#platform");
    expect(loadedProfile()).toBeNull();
    await enterLastStep();
    expect(document.querySelector("#media-main .saved-notes")).toBeNull();
  });

  it("a load that fails clears the notes of an earlier one", async () => {
    const client = fakeClient([
      payload({ name: "Lounge", device_id: "rog-ally", ui_json: '{"wifiSsid":"home"}' }),
    ]);
    client.signed = true;
    await enterSaved(client);
    cards()[0]?.click();
    await vi.waitFor(() => expect(location.hash).toBe("#media"));
    expect(loadedProfile()?.notes).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 0));

    history.replaceState(null, "", "#saved");
    await enterSaved(client);
    window.bootible = { ...createWebBridge(registry), selectDevice: vi.fn(async () => null) };
    cards()[0]?.click();
    await vi.waitFor(() =>
      expect(view().textContent).toContain("Couldn't load that profile. Try again."),
    );
    expect(loadedProfile()).toBeNull();
  });

  it("forgets the notes once a device is picked by hand", async () => {
    const client = fakeClient([
      payload({ name: "Lounge", device_id: "rog-ally", ui_json: '{"wifiSsid":"home"}' }),
    ]);
    client.signed = true;
    await enterSaved(client);
    cards()[0]?.click();
    await vi.waitFor(() => expect(loadedProfile()).not.toBeNull());
    const pick = document.createElement("button");
    pick.dataset.pick = "platform";
    document.querySelector(".platform-list")?.append(pick);
    pick.click();
    expect(loadedProfile()).toBeNull();
    await enterLastStep();
    expect(document.querySelector("#media-main .saved-notes")).toBeNull();
  });
});

describe("the sign-in", () => {
  it("goes back to the QR code when the sign-in has ended", async () => {
    const client = fakeClient([payload({})]);
    client.profiles.mockRejectedValueOnce(new SignInEnded());
    client.signed = true;
    await enterSaved(client);
    expect(heading().textContent).toBe("Scan this with your phone");
    expect(view().textContent).toContain("Your sign-in has ended. Scan again.");
    expect(view().querySelector(".saved-qr svg")).not.toBeNull();
    expect(client.start).toHaveBeenCalledTimes(1);
  });

  it("goes back to the QR code when the sign-in ends while profiles are read", async () => {
    const client = fakeClient([payload({ id: "a" }), payload({ id: "b" })]);
    client.profile.mockRejectedValue(new SignInEnded());
    client.signed = true;
    await enterSaved(client);
    expect(view().textContent).toContain("Your sign-in has ended. Scan again.");
    expect(view().querySelector(".saved-qr svg")).not.toBeNull();
  });

  it("stops asking when the view is left", async () => {
    const client = fakeClient();
    await enterSaved(client);
    expect(client.stop).not.toHaveBeenCalled();
    location.hash = "platform";
    await vi.waitFor(() => expect(client.stop).toHaveBeenCalled());
  });

  it("shows the list again on return while still signed in, without a new code", async () => {
    const client = fakeClient([payload({})]);
    await enterSaved(client);
    client.signed = true;
    client.emit({ kind: "approved" });
    await vi.waitFor(() => expect(cards()).toHaveLength(1));
    history.replaceState(null, "", "#platform");
    history.replaceState(null, "", "#saved");
    await enterSaved(client);
    expect(cards()).toHaveLength(1);
    expect(client.start).toHaveBeenCalledTimes(1);
  });
});
