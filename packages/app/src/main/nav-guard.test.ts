import { describe, expect, it } from "vitest";
import { MAC_FULL_DISK_ACCESS, MAC_PRIVACY_SETTINGS } from "./errors";
import { isExternalHttpUrl, isOpenableLink, isSameAppPage } from "./nav-guard";

describe("isExternalHttpUrl", () => {
  it("allows http and https only", () => {
    expect(isExternalHttpUrl("https://bootible.dev/docs")).toBe(true);
    expect(isExternalHttpUrl("http://192.168.1.20:47990")).toBe(true);
    expect(isExternalHttpUrl("file:///C:/Windows/System32/calc.exe")).toBe(false);
    expect(isExternalHttpUrl("ms-settings:network")).toBe(false);
    expect(isExternalHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isExternalHttpUrl("not a url")).toBe(false);
  });
});

describe("isOpenableLink", () => {
  it("opens web pages anywhere, and the two settings pages only on a Mac", () => {
    expect(isOpenableLink("https://bootible.dev/docs", "win32")).toBe(true);
    expect(isOpenableLink(MAC_FULL_DISK_ACCESS.url, "darwin")).toBe(true);
    expect(isOpenableLink(MAC_FULL_DISK_ACCESS.url, "win32")).toBe(false);
    expect(isOpenableLink(MAC_FULL_DISK_ACCESS.url, "linux")).toBe(false);
    expect(isOpenableLink(MAC_PRIVACY_SETTINGS.url, "darwin")).toBe(true);
    expect(isOpenableLink(MAC_PRIVACY_SETTINGS.url, "win32")).toBe(false);
    // No other settings pane, and nothing else of that scheme.
    expect(
      isOpenableLink("x-apple.systempreferences:com.apple.preference.security", "darwin"),
    ).toBe(false);
    expect(isOpenableLink("file:///Applications/Calculator.app", "darwin")).toBe(false);
  });
});

describe("isSameAppPage", () => {
  const packaged = "file:///C:/app/resources/app.asar/out/renderer/index.html#platform";
  const dev = "http://localhost:5173/#home";

  it("allows hash changes on the app page", () => {
    expect(
      isSameAppPage("file:///C:/app/resources/app.asar/out/renderer/index.html#build", packaged),
    ).toBe(true);
    expect(isSameAppPage("http://localhost:5173/#deck", dev)).toBe(true);
    expect(isSameAppPage("http://localhost:5173/", dev)).toBe(true);
  });

  it("blocks a dropped file, another origin and another page", () => {
    expect(isSameAppPage("file:///C:/Users/me/Desktop/photo.png", packaged)).toBe(false);
    expect(isSameAppPage("https://example.com/", packaged)).toBe(false);
    expect(isSameAppPage("https://example.com/", dev)).toBe(false);
    expect(isSameAppPage("http://localhost:5173/other.html", dev)).toBe(false);
    expect(isSameAppPage("nonsense", dev)).toBe(false);
  });
});
