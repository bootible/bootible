// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { rog } from "../../lib/rog-state";
import { rogProfile } from "./profile";

function stubMissing(missing: string[]): string[][] {
  const asked: string[][] = [];
  window.bootible = {
    missingImages: async (paths: string[]) => {
      asked.push(paths);
      return paths.filter((p) => missing.includes(p));
    },
  } as unknown as typeof window.bootible;
  return asked;
}

const WALL = "C:\\Users\\someone\\Pictures\\wallpaper.jpg";
const LOCK = "C:\\Users\\someone\\Pictures\\lockscreen.jpg";

describe("rogProfile.afterApply", () => {
  it("clears images a profile names that are not on this computer, and says so", async () => {
    stubMissing([WALL, LOCK]);
    rogProfile.apply({ name: "p", ui: { wallpaperPath: WALL, lockscreenPath: LOCK } });
    expect(await rogProfile.afterApply?.()).toBe(
      "its wallpaper and lock screen are not on this computer, so choose them again",
    );
    expect(rog.wallpaperPath).toBe("");
    expect(rog.lockscreenPath).toBe("");
  });

  it("keeps the images that are here", async () => {
    stubMissing([LOCK]);
    rogProfile.apply({ name: "p", ui: { wallpaperPath: WALL, lockscreenPath: LOCK } });
    expect(await rogProfile.afterApply?.()).toBe(
      "its lock screen is not on this computer, so choose it again",
    );
    expect(rog.wallpaperPath).toBe(WALL);
    expect(rog.lockscreenPath).toBe("");
  });

  it("asks nothing when the profile has no images", async () => {
    const asked = stubMissing([]);
    rogProfile.apply({ name: "p", ui: {} });
    expect(await rogProfile.afterApply?.()).toBeUndefined();
    expect(asked).toEqual([]);
  });
});
