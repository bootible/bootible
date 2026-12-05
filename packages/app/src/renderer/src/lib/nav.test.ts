// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { needsDevicePick, RETIRED_VIEWS, resolveView } from "./nav";
import { VIEWS } from "./router";

const ACCOUNT_AND_PICKERS = [
  "welcome",
  "synckey",
  "verifymail",
  "twofa",
  "twofasetup",
  "platform",
  "devices",
];

describe("needsDevicePick", () => {
  it("redirects every device-dependent screen reached without a selected device", () => {
    for (const v of ["home", "configure", "apps", "access", "media", "watch", "verify", "done"]) {
      expect(needsDevicePick(v, "")).toBe(true);
    }
  });

  it("treats a screen it has never heard of as needing a device", () => {
    expect(needsDevicePick("some-new-screen", "")).toBe(true);
  });

  it("allows them once a device is selected", () => {
    expect(needsDevicePick("configure", "rog-ally")).toBe(false);
    expect(needsDevicePick("access", "steamdeck")).toBe(false);
    expect(needsDevicePick("configure", "ayn-thor")).toBe(false);
  });

  it("never redirects the account screens or the two pickers", () => {
    for (const v of ACCOUNT_AND_PICKERS) {
      expect(needsDevicePick(v, "")).toBe(false);
    }
  });
});

describe("resolveView", () => {
  const known = [...ACCOUNT_AND_PICKERS, "home", "configure", "access", "media", "apps", "done"];
  const fresh = { deviceId: "", platformId: "", pastWelcome: false };
  const past = { deviceId: "", platformId: "", pastWelcome: true };

  it("sends an unknown or empty hash to the platform picker, never to home", () => {
    expect(resolveView("usbwrite", known, past)).toBe("platform");
    expect(resolveView("method", known, past)).toBe("platform");
    expect(resolveView("", known, past)).toBe("platform");
  });

  it("sends an unknown or empty hash to welcome before sign-in or skip", () => {
    expect(resolveView("usbwrite", known, fresh)).toBe("welcome");
    expect(resolveView("", known, fresh)).toBe("welcome");
  });

  it("sends a device screen without a device to the platform picker", () => {
    expect(resolveView("home", known, past)).toBe("platform");
    expect(resolveView("configure", known, fresh)).toBe("platform");
    expect(resolveView("configure", known, { ...past, deviceId: "rog-ally" })).toBe("configure");
  });

  it("shows the model list only once a platform is chosen", () => {
    expect(resolveView("devices", known, past)).toBe("platform");
    expect(resolveView("devices", known, { ...past, platformId: "windows" })).toBe("devices");
  });

  it("leaves the account screens alone", () => {
    expect(resolveView("welcome", known, past)).toBe("welcome");
    expect(resolveView("twofa", known, fresh)).toBe("twofa");
  });

  it("sends every retired route to the task route that replaced it", () => {
    const withDevice = { ...past, deviceId: "steamdeck" };
    const go = (hash: string) => resolveView(hash, known, withDevice);
    for (const old of ["base", "customise", "android", "deck"]) expect(go(old)).toBe("configure");
    for (const old of ["account", "wifi", "decksetup"]) expect(go(old)).toBe("access");
    for (const old of ["build", "deckbuild"]) expect(go(old)).toBe("media");
    for (const old of ["deckapps", "deckemu", "deckplugins", "deckpm"])
      expect(go(old)).toBe("apps");
  });

  it("still needs a device behind a retired route", () => {
    expect(resolveView("deckbuild", known, past)).toBe("platform");
  });
});

describe("RETIRED_VIEWS", () => {
  it("only points at views that exist, and no retired name is still a view", () => {
    const views: readonly string[] = VIEWS;
    for (const [old, to] of Object.entries(RETIRED_VIEWS)) {
      expect(views, old).toContain(to.view);
      expect(views).not.toContain(old);
    }
  });

  it("remembers which list each old Deck picker route meant", () => {
    expect(RETIRED_VIEWS.deckemu?.picker).toBe("emulators");
    expect(RETIRED_VIEWS.deckplugins?.picker).toBe("plugins");
    expect(RETIRED_VIEWS.deckpm?.picker).toBe("password-managers");
  });

  it("names no device in any route", () => {
    for (const view of VIEWS) expect(view).not.toMatch(/deck|rog|android|ally/);
  });
});
