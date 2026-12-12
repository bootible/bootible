// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PadLike } from "./controller";
import { HINTS_ID, type InputWindow, watchInput } from "./input-mode";

// The root element says how the app is being driven, and the stylesheet sizes
// and rings controls from that. These hold the marks to what was last used.

const appHtml = readFileSync(join(__dirname, "../../index.html"), "utf8");

function fakeWindow(finger = false) {
  const frames: ((time: number) => void)[] = [];
  const listeners = new Map<string, (event: Event) => void>();
  const plugged: (PadLike | null)[] = [];
  const media = {
    matches: finger,
    changed: null as (() => void) | null,
    addEventListener(_type: "change", listener: () => void) {
      media.changed = listener;
    },
    removeEventListener() {
      media.changed = null;
    },
  };
  const win: InputWindow = {
    document,
    navigator: { getGamepads: () => plugged },
    requestAnimationFrame: (callback) => frames.push(callback),
    cancelAnimationFrame: () => {
      frames.length = 0;
    },
    addEventListener: (type, listener) => void listeners.set(type, listener),
    removeEventListener: (type) => void listeners.delete(type),
    matchMedia: (query) => {
      expect(query).toBe("(pointer: coarse)");
      return media;
    },
  };
  let time = 0;
  return {
    win,
    media,
    listeners,
    plugged,
    frame() {
      time += 16;
      frames.shift()?.(time);
    },
    /** Plug a controller in, at rest. */
    plug() {
      plugged[0] = padWith();
      listeners.get("gamepadconnected")?.(new Event("gamepadconnected"));
      this.frame();
    },
    /** Press and let go of one button. */
    press(button: number) {
      plugged[0] = padWith(button);
      this.frame();
      plugged[0] = padWith();
      this.frame();
    },
    pointer(pointerType: string) {
      const event = new Event("pointerdown");
      Object.defineProperty(event, "pointerType", { value: pointerType });
      listeners.get("pointerdown")?.(event);
    },
  };
}

const padWith = (...down: number[]): PadLike => ({
  connected: true,
  mapping: "standard",
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) })),
  axes: [0, 0, 0, 0],
});

const root = document.documentElement;
const hints = () => document.getElementById(HINTS_ID) as HTMLElement;

beforeEach(() => {
  const page = new DOMParser().parseFromString(appHtml, "text/html");
  document.body.innerHTML = page.body.innerHTML;
  delete root.dataset.input;
  delete root.dataset.targets;
});

afterEach(() => {
  delete root.dataset.input;
  delete root.dataset.targets;
});

describe("with a mouse", () => {
  it("marks nothing, and the footer says nothing about a controller", () => {
    watchInput(fakeWindow().win);
    expect(root.dataset.targets).toBeUndefined();
    expect(root.dataset.input).toBeUndefined();
    expect(hints().hidden).toBe(true);
  });

  it("works where the browser cannot say what the pointer is", () => {
    const fake = fakeWindow();
    fake.win.matchMedia = undefined;
    expect(() => watchInput(fake.win)).not.toThrow();
    expect(root.dataset.targets).toBeUndefined();
  });
});

describe("with a finger", () => {
  it("asks for large targets, and no controller ring", () => {
    watchInput(fakeWindow(true).win);
    expect(root.dataset.targets).toBe("large");
    expect(root.dataset.input).toBeUndefined();
    expect(hints().hidden).toBe(true);
  });

  it("follows a touch screen being switched to and from", () => {
    const fake = fakeWindow(false);
    watchInput(fake.win);
    fake.media.matches = true;
    fake.media.changed?.();
    expect(root.dataset.targets).toBe("large");
    fake.media.matches = false;
    fake.media.changed?.();
    expect(root.dataset.targets).toBeUndefined();
  });
});

describe("with a controller", () => {
  it("changes nothing while it is only plugged in", () => {
    const fake = fakeWindow();
    watchInput(fake.win);
    fake.plug();
    fake.frame();
    expect(root.dataset.input).toBeUndefined();
    expect(root.dataset.targets).toBeUndefined();
  });

  it("asks for large targets and the controller ring once it is used", () => {
    const fake = fakeWindow();
    watchInput(fake.win);
    fake.plug();
    fake.press(13);
    expect(root.dataset.input).toBe("controller");
    expect(root.dataset.targets).toBe("large");
  });

  it("says in the footer what the buttons do", () => {
    const fake = fakeWindow();
    watchInput(fake.win);
    fake.plug();
    fake.press(13);
    expect(hints().hidden).toBe(false);
    expect(hints().textContent?.replace(/\s+/g, " ").trim()).toBe(
      "A Select B Back Menu Main button",
    );
    expect([...hints().querySelectorAll("kbd")].map((key) => key.textContent)).toEqual([
      "A",
      "B",
      "Menu",
    ]);
  });

  it("hands back to the mouse on a mouse click", () => {
    const fake = fakeWindow();
    watchInput(fake.win);
    fake.plug();
    fake.press(13);
    fake.pointer("mouse");
    expect(root.dataset.input).toBeUndefined();
    expect(root.dataset.targets).toBeUndefined();
    expect(hints().hidden).toBe(true);
  });

  it("comes back when the controller is used again", () => {
    const fake = fakeWindow();
    watchInput(fake.win);
    fake.plug();
    fake.press(13);
    fake.pointer("mouse");
    fake.press(0);
    expect(root.dataset.input).toBe("controller");
  });

  it("stays on through a tap on the screen", () => {
    const fake = fakeWindow(true);
    watchInput(fake.win);
    fake.plug();
    fake.press(13);
    fake.pointer("touch");
    fake.pointer("pen");
    expect(root.dataset.input).toBe("controller");
    expect(root.dataset.targets).toBe("large");
  });

  it("keeps large targets for a finger after the mouse takes over", () => {
    const fake = fakeWindow(true);
    watchInput(fake.win);
    fake.plug();
    fake.press(13);
    fake.pointer("mouse");
    expect(root.dataset.input).toBeUndefined();
    expect(root.dataset.targets).toBe("large");
  });
});

describe("stopping", () => {
  it("stops listening for everything", () => {
    const fake = fakeWindow();
    const stop = watchInput(fake.win);
    expect(fake.listeners.has("pointerdown")).toBe(true);
    stop();
    expect(fake.listeners.size).toBe(0);
    expect(fake.media.changed).toBeNull();
  });
});
