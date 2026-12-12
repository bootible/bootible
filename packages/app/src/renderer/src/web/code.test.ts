// @vitest-environment jsdom
import type { DeviceEntry } from "@bootible/core";
import { DEFAULT_DECK_CONFIG } from "@bootible/core/browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deckState } from "../features/deck/config";
import { rog } from "../lib/rog-state";
import { session } from "../lib/session";
import { surface } from "../lib/surface";
import { createWebBridge } from "./bridge";
import { CODE_KEYS, choicesToSend, enterCode, sendChoices, sendToHandheld, useCode } from "./code";
import { setWebRegistry } from "./registry";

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

/** bootible's two short code routes, kept in memory. */
function fakeApi() {
  const held = new Map<string, string>();
  const calls: { url: string; body: string; credentials?: string }[] = [];
  let status = 0;
  const get = (async (url: string, init: RequestInit) => {
    const body = String(init.body);
    calls.push({ url, body, credentials: init.credentials });
    if (status) return new Response("{}", { status });
    if (url.endsWith("/api/setups")) {
      held.set("7KQ2MX", body);
      return Response.json({ code: "7KQ2MX", expiresAt: Date.UTC(2026, 11, 19) });
    }
    const stored = held.get((JSON.parse(body) as { code: string }).code);
    return stored
      ? new Response(stored, { headers: { "Content-Type": "application/json" } })
      : Response.json({ error: "gone" }, { status: 404 });
  }) as unknown as typeof fetch;
  return {
    get,
    held,
    calls,
    answer: (code: number) => {
      status = code;
    },
  };
}

function freshPage(): void {
  session.deviceId = "";
  session.deviceName = "";
  session.deviceOs = "";
  session.pickerKind = "";
  for (const key of Object.keys(deckState)) Reflect.deleteProperty(deckState, key);
  Object.assign(deckState, structuredClone(DEFAULT_DECK_CONFIG));
  rog.hostname = "";
  rog.sunshineEnabled = false;
  rog.sunshinePass = "";
  rog.acctPass = "";
  rog.wifiPass = "";
  rog.wallpaperPath = "";
  rog.selectedApps.clear();
}

function pick(id: string, os: string): void {
  session.deviceId = id;
  session.deviceName = id;
  session.deviceOs = os;
}

const CODE_VIEW = `<main class="view" data-view="code"><h1>Enter your code</h1><div class="code-body"></div></main>`;
const keyFor = (char: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".code-key")].find(
    (k) => k.textContent === char,
  );
const tap = (text: string) => {
  for (const char of text) keyFor(char)?.click();
};
const slots = () => [...document.querySelectorAll(".code-slot")].map((s) => s.textContent).join("");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  surface.web = true;
  setWebRegistry(registry);
  window.bootible = createWebBridge(registry, noGithub);
  freshPage();
  location.hash = "";
});

describe("Send to my handheld", () => {
  it("sends the choices and never a password or a file path", async () => {
    pick("rog-ally", "windows");
    rog.hostname = "ally";
    rog.sunshineEnabled = true;
    rog.sunshinePass = "hunter2-sunshine";
    rog.acctPass = "hunter2-account";
    rog.wifiPass = "hunter2-wifi";
    rog.wallpaperPath = "C:\\Users\\someone\\Pictures\\wall.png";
    const api = fakeApi();

    expect(await sendChoices(api.get)).toEqual({
      code: "7KQ2MX",
      expiresAt: Date.UTC(2026, 11, 19),
    });
    const call = api.calls[0];
    if (!call) throw new Error("nothing was sent");
    expect(call.url).toMatch(/\/api\/setups$/);
    expect(call.credentials).toBe("omit");
    expect(call.body).not.toContain("hunter2");
    expect(call.body).not.toContain("someone");
    const sent = JSON.parse(call.body);
    expect(Object.keys(sent).sort()).toEqual(["deviceId", "pickerKind", "profile"]);
    expect(sent.profile.secrets).toBeUndefined();
    expect(sent.profile.ui.hostname).toBe("ally");
  });

  it("leaves a Deck's password and wallpaper file out too", () => {
    pick("steamdeck", "steamos");
    deckState.sunshine = { enabled: true, user: "me", pass: "hunter2-deck" };
    deckState.wallpaperPath = "C:\\Pictures\\deck.png";
    const sent = JSON.stringify(choicesToSend());
    expect(sent).not.toContain("hunter2");
    expect(sent).not.toContain("deck.png");
    expect(sent).toContain('"user":"me"');
  });

  it("shows the code on the done screen", async () => {
    pick("steamdeck", "steamos");
    session.deviceName = "Steam Deck";
    const result = await sendToHandheld(fakeApi().get).run();
    if (result.kind !== "done") throw new Error(`expected done, got ${result.kind}`);
    expect(result.receipt.title).toBe("Your code is 7KQ 2MX");
    expect(result.receipt.rows).toContainEqual(["code", "7KQ 2MX"]);
    expect(result.receipt.sub).toContain("Enter a code");
  });

  it.each([
    [429, "Too many tries. Wait a minute, then try again."],
    [500, "Something went wrong. Try again."],
  ])("says what went wrong when bootible answers %i", async (status, message) => {
    pick("steamdeck", "steamos");
    const api = fakeApi();
    api.answer(status);
    expect(await sendToHandheld(api.get).run()).toEqual({ kind: "error", error: { message } });
  });

  it("says so when bootible can't be reached", async () => {
    pick("steamdeck", "steamos");
    const down = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    expect(await sendToHandheld(down).run()).toEqual({
      kind: "error",
      error: { message: "Couldn't reach bootible. Check your connection and try again." },
    });
  });
});

describe("a code used on the handheld", () => {
  it("loads the choices made on the other device", async () => {
    pick("steamdeck", "steamos");
    deckState.hostname = "couch";
    deckState.sunshine = { enabled: true, user: "me" };
    session.pickerKind = "emulators";
    const api = fakeApi();
    const { code } = await sendChoices(api.get);
    freshPage();

    await useCode(code, api.get);
    expect(session).toMatchObject({
      deviceId: "steamdeck",
      deviceName: "Steam Deck",
      deviceOs: "steamos",
      pickerKind: "emulators",
    });
    expect(deckState.hostname).toBe("couch");
    expect(deckState.sunshine).toMatchObject({ enabled: true, user: "me" });
  });

  it("never loads a password, whatever came back", async () => {
    const api = fakeApi();
    api.held.set(
      "ABCDEF",
      JSON.stringify({
        deviceId: "steamdeck",
        profile: { ui: {}, secrets: { sunshinePass: "planted" } },
      }),
    );
    await useCode("ABCDEF", api.get);
    expect(deckState.sunshine.pass).toBeUndefined();
  });

  it("says a code is not known, and loads nothing", async () => {
    await expect(useCode("ABCDEF", fakeApi().get)).rejects.toMatchObject({ wrongCode: true });
    expect(session.deviceId).toBe("");
  });

  it("refuses choices for a device the page does not set up", async () => {
    const api = fakeApi();
    api.held.set("ABCDEF", JSON.stringify({ deviceId: "ayn-thor", profile: { ui: {} } }));
    await expect(useCode("ABCDEF", api.get)).rejects.toMatchObject({
      message: "That setup is for a device this page can't set up.",
    });
  });
});

describe("the Enter a code screen", () => {
  beforeEach(() => {
    document.body.innerHTML = CODE_VIEW;
  });

  it("has a button for every character a code can hold, and none that look alike", () => {
    enterCode(() => {}, fakeApi().get);
    const keys = [...document.querySelectorAll(".code-key")].map((k) => k.textContent);
    expect(keys).toEqual([...CODE_KEYS, "Delete"]);
    for (const char of "0O1IL") expect(keys).not.toContain(char);
    expect(document.activeElement).toBe(keyFor("2"));
  });

  it("loads the choices on the sixth tap and goes to the last step", async () => {
    const api = fakeApi();
    api.held.set("7KQ2MX", JSON.stringify({ deviceId: "steamdeck", profile: { ui: {} } }));
    const loaded = vi.fn();
    enterCode(loaded, api.get);
    tap("7KQ2M");
    expect(slots()).toBe("7KQ2M");
    expect(api.calls).toHaveLength(0);
    tap("X");
    await settle();
    expect(api.calls.map((c) => c.body)).toEqual(['{"code":"7KQ2MX"}']);
    expect(session.deviceId).toBe("steamdeck");
    expect(loaded).toHaveBeenCalledOnce();
    expect(location.hash).toBe("#media");
  });

  it("takes a character back with Delete", () => {
    enterCode(() => {}, fakeApi().get);
    tap("7K");
    document.querySelector<HTMLButtonElement>("[data-code-delete]")?.click();
    expect(slots()).toBe("7");
  });

  it("clears a wrong code and says so, ready for another try", async () => {
    const api = fakeApi();
    enterCode(() => {}, api.get);
    tap("ABCDEF");
    await settle();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "That code isn't known.",
    );
    expect(slots()).toBe("");
    expect(keyFor("A")?.disabled).toBe(false);
    expect(location.hash).not.toBe("#media");
  });

  it("keeps the code and offers Try again when bootible can't be reached", async () => {
    const api = fakeApi();
    api.answer(500);
    enterCode(() => {}, api.get);
    tap("7KQ2MX");
    await settle();
    expect(slots()).toBe("7KQ2MX");
    api.answer(0);
    api.held.set("7KQ2MX", JSON.stringify({ deviceId: "steamdeck", profile: { ui: {} } }));
    [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again")?.click();
    await settle();
    expect(location.hash).toBe("#media");
  });

  it("takes the code from a real keyboard as well", async () => {
    const api = fakeApi();
    enterCode(() => {}, api.get);
    const view = document.querySelector<HTMLElement>('.view[data-view="code"]');
    for (const key of ["7", "k", "0", "Backspace", "q"])
      view?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    expect(slots()).toBe("7Q");
  });
});
