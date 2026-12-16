// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAC_PRIVACY_SETTINGS } from "../../../../main/errors";
import { renderDiscovered } from "./watch";

const openPath = vi.fn(async () => "");

function screen(hostOs: "windows" | "mac" | "linux"): HTMLElement {
  window.bootible = { hostOs, openPath } as unknown as typeof window.bootible;
  document.body.innerHTML = '<div class="watch-list"></div>';
  renderDiscovered();
  return document.querySelector(".watch-list") as HTMLElement;
}

beforeEach(() => openPath.mockClear());

describe("Find my device, before anything is found", () => {
  it("says what macOS asks and opens the settings main allows", () => {
    const list = screen("mac");
    expect(list.textContent).toMatch(/Listening on the network.*choose Allow.*Local Network/);
    list.querySelector("button")?.click();
    expect(openPath).toHaveBeenCalledWith(MAC_PRIVACY_SETTINGS.url);
  });

  it("says nothing about macOS on Windows or Linux", () => {
    for (const os of ["windows", "linux"] as const) {
      expect(screen(os).textContent).toMatch(/Listening on the network/);
      expect(screen(os).textContent).not.toMatch(/macOS|Local Network/);
    }
  });
});
