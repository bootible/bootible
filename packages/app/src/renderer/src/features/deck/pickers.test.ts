// @vitest-environment jsdom
import type { DeckyStorePlugin, PasswordManager } from "@bootible/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PickerKind } from "../../lib/capabilities";
import { session } from "../../lib/session";
import { enterApps } from "../wizard/screens";
import "./adapter";
import { deckState } from "./config";

const tick = () => new Promise((r) => setTimeout(r, 0));

const plugins: DeckyStorePlugin[] = [
  {
    name: "CSS Loader",
    author: "suchmememanyskill",
    description: "Loads custom themes.",
    tags: ["themes"],
    version: "2.1.0",
    downloads: 1_200_000,
    imageUrl: "",
  },
  {
    name: "PowerTools",
    author: "NGnius",
    description: "CPU and GPU tweaks.",
    tags: ["performance"],
    version: "1.4.0",
    downloads: 34_000,
    imageUrl: "",
  },
] as DeckyStorePlugin[];

const managers = [
  { id: "bitwarden", name: "Bitwarden" },
  { id: "keepassxc", name: "KeePassXC" },
] as PasswordManager[];

function mountApi(api: Record<string, unknown>): void {
  (window as unknown as { bootible: unknown }).bootible = api;
}

// The Deck's lists are shown by the one shared picker screen; which list is
// state (session.pickerKind), not a route.
function open(kind: PickerKind): Promise<void> {
  session.pickerKind = kind;
  return enterApps();
}
const hydrateDeckPlugins = () => open("plugins");
const hydrateDeckPm = () => open("password-managers");

it("shows an app's one-line description, so a limit is read before it is ticked", async () => {
  mountApi({
    getDeckApps: async () => [
      { id: "luna", name: "Amazon Luna", category: "Streaming", desc: "Some countries only" },
    ],
  });
  await open("apps");
  expect(document.getElementById("apps-body")?.textContent).toContain("Some countries only");
});

beforeEach(() => {
  document.body.innerHTML =
    '<h1 data-field="apps-title"></h1><p data-field="apps-sub"></p>' +
    '<p id="apps-count"></p><div id="apps-body"></div>';
  session.deviceId = "steamdeck";
  session.deviceOs = "steamos";
  deckState.decky.enabled = true;
  deckState.decky.plugins = [];
  deckState.passwordManagers.managers = [];
});

describe("Decky plugin picker (findings 11, 52, 54)", () => {
  const body = () => document.querySelector("#apps-body") as HTMLElement;

  it("shows a loading state, then the plugins as labelled checkboxes", async () => {
    mountApi({ getDeckyPlugins: async () => plugins });
    const done = hydrateDeckPlugins();
    expect(body().querySelector(".status-loading")?.textContent).toBe("Loading the plugin store…");
    await done;
    const boxes = [...body().querySelectorAll<HTMLInputElement>(".app-check")];
    expect(boxes).toHaveLength(2);
    // The checkbox is inside a label naming the plugin, so the text ticks it.
    expect(boxes[0]?.closest("label")?.textContent).toContain("CSS Loader");
    expect(boxes[0]?.closest("label")?.textContent).toContain("1.2M installs");
  });

  it("a failed load is an error with Retry, and Retry loads the list", async () => {
    let fail = true;
    mountApi({
      getDeckyPlugins: async () => {
        if (fail) throw new Error("offline");
        return plugins;
      },
    });
    await hydrateDeckPlugins();
    expect(body().querySelector(".status-error")?.textContent).toContain(
      "Couldn't reach the Decky store.",
    );
    expect(body().querySelector(".app-check")).toBeNull();
    fail = false;
    (body().querySelector(".status-retry") as HTMLButtonElement).click();
    await tick();
    expect(body().querySelectorAll(".app-check")).toHaveLength(2);
  });

  it("ticking a plugin's name selects it and updates the count", async () => {
    mountApi({ getDeckyPlugins: async () => plugins });
    await hydrateDeckPlugins();
    (body().querySelector(".app-name") as HTMLElement).click();
    expect(deckState.decky.plugins).toEqual(["CSS Loader"]);
    expect(document.querySelector("#apps-count")?.textContent).toBe("1 plugin selected");
    expect(body().querySelector(".picker-status")?.textContent).toBe("1 plugin selected");
  });

  it("searches name, description, tags and author through a labelled input", async () => {
    mountApi({ getDeckyPlugins: async () => plugins });
    await hydrateDeckPlugins();
    const search = body().querySelector<HTMLInputElement>(
      "[data-field=search]",
    ) as HTMLInputElement;
    expect(body().querySelector(`label[for="${search.id}"]`)?.textContent).toBe("Search plugins");
    search.value = "performance";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const shown = [...body().querySelectorAll<HTMLElement>(".picker-item")].filter(
      (n) => !n.hidden,
    );
    expect(shown).toHaveLength(1);
    expect(shown[0]?.textContent).toContain("PowerTools");
    search.value = "nothing-like-this";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    expect(body().querySelector(".picker-empty")?.textContent).toBe(
      "No matches for “nothing-like-this”",
    );
  });

  it("keeps each plugin's store details in a disclosure beside its checkbox", async () => {
    mountApi({ getDeckyPlugins: async () => plugins });
    await hydrateDeckPlugins();
    const more = body().querySelector<HTMLDetailsElement>("details.picker-detail");
    expect(more?.querySelector("summary")?.textContent).toBe("Details for CSS Loader");
    if (!more) throw new Error("no details");
    more.open = true;
    more.dispatchEvent(new Event("toggle"));
    expect(more.textContent).toContain("Loads custom themes.");
    expect(more.textContent).toContain("v2.1.0");
    // Opening details never ticks the plugin.
    expect(deckState.decky.plugins).toEqual([]);
  });

  it("says so when the store returns nothing", async () => {
    mountApi({ getDeckyPlugins: async () => [] });
    await hydrateDeckPlugins();
    expect(body().querySelector(".status-empty")?.textContent).toContain(
      "The Decky store returned no plugins.",
    );
  });
});

describe("the one picker screen (finding 26)", () => {
  it("titles itself for the list it shows and counts only that list", async () => {
    mountApi({ getDeckPasswordManagers: async () => managers });
    deckState.decky.plugins = ["PowerTools"];
    await hydrateDeckPm();
    expect(document.querySelector("[data-field=apps-title]")?.textContent).toBe(
      "Choose password managers",
    );
    // A plugin picked on another list is not counted here.
    expect(document.querySelector("#apps-count")?.textContent).toBe("0 managers selected");
  });

  it("does not offer the plugin list while Decky Loader is off", async () => {
    mountApi({ getDeckApps: async () => [], getDeckyPlugins: async () => plugins });
    deckState.decky.enabled = false;
    await open("plugins");
    // It falls back to the first list the device has.
    expect(session.pickerKind).toBe("apps");
    expect(document.querySelector("[data-field=apps-title]")?.textContent).toBe("Choose apps");
  });
});

describe("Password manager picker", () => {
  const body = () => document.querySelector("#apps-body") as HTMLElement;

  it("lists the managers in the shared picker and records a tick", async () => {
    mountApi({ getDeckPasswordManagers: async () => managers });
    await hydrateDeckPm();
    const boxes = [...body().querySelectorAll<HTMLInputElement>(".picker-flat .app-check")];
    expect(boxes.map((b) => b.closest("label")?.textContent)).toEqual(["Bitwarden", "KeePassXC"]);
    boxes[1]?.click();
    expect(deckState.passwordManagers.managers).toEqual(["keepassxc"]);
    expect(document.querySelector("#apps-count")?.textContent).toBe("1 manager selected");
  });

  it("labels the install-method select", async () => {
    mountApi({ getDeckPasswordManagers: async () => managers });
    await hydrateDeckPm();
    const select = body().querySelector("select") as HTMLSelectElement;
    expect(body().querySelector(`label[for="${select.id}"]`)?.textContent).toBe(
      "How to install them",
    );
  });

  it("a failed load is an error with Retry", async () => {
    mountApi({
      getDeckPasswordManagers: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    await hydrateDeckPm();
    expect(body().querySelector(".status-error")?.textContent).toContain(
      "Couldn't load the password managers.",
    );
    expect(body().querySelector(".status-retry")).not.toBeNull();
  });
});
