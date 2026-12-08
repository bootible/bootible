import { describe, expect, it } from "vitest";
import { onHandheld } from "./where";

const CHROME_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 13; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const CHROME_LINUX =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

describe("where the device check page is open", () => {
  it("a computer is not a handheld, touch screen or not", () => {
    expect(onHandheld({ userAgent: CHROME_WINDOWS, smallTouchScreen: false })).toBe(false);
    expect(onHandheld({ userAgent: CHROME_LINUX, smallTouchScreen: false })).toBe(false);
  });

  it("an Android handheld is one at any screen size, so sideways counts", () => {
    expect(onHandheld({ userAgent: CHROME_ANDROID, smallTouchScreen: true })).toBe(true);
    expect(onHandheld({ userAgent: CHROME_ANDROID, smallTouchScreen: false })).toBe(true);
  });

  it("a phone that is not Android is told by its small touch screen", () => {
    expect(onHandheld({ userAgent: SAFARI_IPHONE, smallTouchScreen: true })).toBe(true);
  });
});
