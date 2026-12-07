// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerRoute, syncFromHash } from "./router";
import { choosePlatform, session, setAccountSkipped } from "./session";
import { surface } from "./surface";

// jsdom has no layout, so it implements neither scroll call the router makes.
Element.prototype.scrollTo = () => {};
window.scrollTo = () => {};

function mount(): void {
  document.body.innerHTML = `
    <button id="old">Continue</button>
    <div class="views">
      <main class="view" data-view="welcome" data-title="Sign in"><h1>bootible</h1></main>
      <main class="view" data-view="platform"><h1>What are you setting up?</h1></main>
      <main class="view" data-view="devices"><h1>Which model?</h1></main>
      <main class="view" data-view="home"><h1 data-field="name"></h1></main>
      <main class="view" data-view="media"><h1>Apply your setup</h1></main>
      <main class="view" data-view="apps"><h1>Choose apps</h1></main>
    </div>`;
}

function go(hash: string): void {
  history.replaceState(null, "", hash ? `#${hash}` : location.pathname);
  syncFromHash();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  session.deviceId = "";
  session.deviceName = "";
  session.signedIn = false;
  choosePlatform("");
  mount();
  // Start each test from a screen none of them asserts on.
  session.deviceId = "x";
  go("media");
  session.deviceId = "";
});

describe("syncFromHash", () => {
  it("moves focus to the new screen's heading", () => {
    document.querySelector<HTMLElement>("#old")?.focus();
    go("platform");
    const h1 = document.querySelector<HTMLElement>('.view[data-view="platform"] h1');
    expect(document.activeElement).toBe(h1);
    expect(h1?.getAttribute("tabindex")).toBe("-1");
    expect(document.body.dataset.view).toBe("platform");
  });

  it("sets the window title from the screen's heading", () => {
    go("platform");
    expect(document.title).toBe("What are you setting up? — bootible");
  });

  it("prefers data-title when the heading is the product name", () => {
    go("welcome");
    expect(document.title).toBe("Sign in — bootible");
  });

  it("follows a heading that is filled in after the screen is shown", async () => {
    session.deviceId = "steamdeck";
    go("home");
    expect(document.title).toBe("bootible");
    const h1 = document.querySelector<HTMLElement>('.view[data-view="home"] h1');
    if (h1) h1.textContent = "Steam Deck";
    await Promise.resolve();
    expect(document.title).toBe("Steam Deck — bootible");
  });

  it("sends an unknown hash to welcome when signed out", () => {
    go("usbwrite");
    expect(document.body.dataset.view).toBe("welcome");
    expect(location.hash).toBe("#welcome");
  });

  it("sends an unknown hash to the platform picker once past welcome", () => {
    setAccountSkipped(true);
    go("usbwrite");
    expect(document.body.dataset.view).toBe("platform");
    session.signedIn = true;
    setAccountSkipped(false);
    go("method");
    expect(document.body.dataset.view).toBe("platform");
  });

  it("never shows a device screen without a device", () => {
    go("home");
    expect(document.body.dataset.view).toBe("platform");
    expect(location.hash).toBe("#platform");
  });

  it("re-runs the devices handler on reload when a platform is remembered", () => {
    const handler = vi.fn();
    registerRoute("devices", handler);
    go("devices");
    expect(document.body.dataset.view).toBe("platform");
    expect(handler).not.toHaveBeenCalled();
    choosePlatform("windows");
    go("devices");
    expect(document.body.dataset.view).toBe("devices");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does not steal focus when the same screen is synced again", () => {
    go("platform");
    const other = document.querySelector<HTMLElement>("#old");
    other?.focus();
    syncFromHash();
    expect(document.activeElement).toBe(other);
  });

  it("redirects a retired route in place and keeps which list it meant", () => {
    session.deviceId = "steamdeck";
    go("deckplugins");
    expect(document.body.dataset.view).toBe("apps");
    expect(location.hash).toBe("#apps");
    expect(session.pickerKind).toBe("plugins");
  });

  it("knows the saved-profile screen on the web only, and needs no device for it", () => {
    go("saved");
    expect(document.body.dataset.view).toBe("welcome");
    surface.web = true;
    try {
      go("saved");
      expect(document.body.dataset.view).toBe("saved");
      expect(location.hash).toBe("#saved");
    } finally {
      surface.web = false;
    }
  });
});
