import { describe, expect, it } from "vitest";
import { clampBounds, firstWindow, MIN_HEIGHT, MIN_WIDTH, parseWindowState } from "./window-state";

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const second = { x: 1920, y: 0, width: 1280, height: 984 };

describe("clampBounds", () => {
  it("keeps bounds that already fit", () => {
    const saved = { x: 100, y: 80, width: 1040, height: 720 };
    expect(clampBounds(saved, [primary])).toEqual(saved);
  });

  it("pulls a window that hangs off the edge back inside the work area", () => {
    const r = clampBounds({ x: 1500, y: 800, width: 1040, height: 720 }, [primary]);
    expect(r).toEqual({ x: 880, y: 320, width: 1040, height: 720 });
  });

  it("never returns less than the minimum window", () => {
    const r = clampBounds({ x: 10, y: 10, width: 300, height: 200 }, [primary]);
    expect(r.width).toBe(MIN_WIDTH);
    expect(r.height).toBe(MIN_HEIGHT);
  });

  it("shrinks to a work area smaller than the saved size", () => {
    const small = { x: 0, y: 0, width: 900, height: 600 };
    expect(clampBounds({ x: 0, y: 0, width: 1600, height: 1000 }, [small])).toEqual(small);
  });

  it("stays on the display it overlaps most", () => {
    const r = clampBounds({ x: 2000, y: 100, width: 1040, height: 720 }, [primary, second]);
    expect(r).toEqual({ x: 2000, y: 100, width: 1040, height: 720 });
  });

  it("falls back to the first display when its monitor is gone", () => {
    const r = clampBounds({ x: 4000, y: 100, width: 1040, height: 720 }, [primary]);
    expect(r).toEqual({ x: 880, y: 100, width: 1040, height: 720 });
  });

  it("respects a work area that does not start at the origin", () => {
    const left = { x: -1280, y: 40, width: 1280, height: 984 };
    const r = clampBounds({ x: -1400, y: 0, width: 1040, height: 720 }, [left, primary]);
    expect(r).toEqual({ x: -1280, y: 40, width: 1040, height: 720 });
  });

  it("returns the saved bounds untouched when no display is known", () => {
    const saved = { x: 5, y: 5, width: 100, height: 100 };
    expect(clampBounds(saved, [])).toEqual(saved);
  });
});

describe("parseWindowState", () => {
  it("reads what saveWindowState writes", () => {
    const state = { bounds: { x: 1, y: 2, width: 900, height: 600 }, maximized: true };
    expect(parseWindowState(JSON.stringify(state))).toEqual(state);
  });

  it("rejects anything else", () => {
    expect(parseWindowState("not json")).toBeNull();
    expect(parseWindowState("null")).toBeNull();
    expect(parseWindowState('{"bounds":{"x":"1","y":2,"width":3,"height":4}}')).toBeNull();
    expect(parseWindowState('{"bounds":{"x":1,"y":2,"width":null,"height":4}}')).toBeNull();
  });
});

describe("firstWindow", () => {
  it("fills a handheld's work area and starts maximised, so nothing hangs off the screen", () => {
    // The ROG Ally at its default scaling: 1920x1080 at 150% less the taskbar.
    const ally = { x: 0, y: 0, width: 1280, height: 672 };
    expect(firstWindow(ally)).toEqual({ bounds: ally, maximized: true });
  });

  it("starts at the default size, centred, where there is room", () => {
    expect(firstWindow({ x: 0, y: 0, width: 1920, height: 1040 })).toEqual({
      bounds: { x: 440, y: 160, width: 1040, height: 720 },
      maximized: false,
    });
  });
});
