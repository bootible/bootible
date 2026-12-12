// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { permissionAhead, permissionPrompt } from "./host";

// Windows asks for permission on a screen of its own, where the app's
// controller navigation does not reach. With a finger or a controller the app
// says to tap, which works there; with a mouse it says what it always has.

const root = document.documentElement;

afterEach(() => {
  delete root.dataset.targets;
  Reflect.deleteProperty(window, "bootible");
});

describe("what the app says about the Windows permission prompt", () => {
  it("with a mouse, to choose Yes", () => {
    expect(permissionPrompt()).toBe("Waiting for Windows permission. Choose Yes on the prompt.");
    expect(permissionAhead()).toBe("Windows asks for permission first. Choose Yes on the prompt.");
  });

  it("with a finger or a controller, to tap Yes", () => {
    root.dataset.targets = "large";
    expect(permissionPrompt()).toBe("Waiting for Windows permission. Tap Yes on the screen.");
    expect(permissionAhead()).toBe("Windows asks for permission first. Tap Yes on the screen.");
  });

  it("on a Mac, to enter the Mac's password, whatever is in hand", () => {
    Object.defineProperty(window, "bootible", { value: { hostOs: "mac" }, configurable: true });
    root.dataset.targets = "large";
    expect(permissionPrompt()).toBe(
      "Waiting for your Mac's password. Enter it in the macOS prompt and choose OK.",
    );
  });
});
