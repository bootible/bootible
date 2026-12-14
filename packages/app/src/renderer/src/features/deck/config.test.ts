// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { deckProfile, deckState } from "./config";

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

const WALL = "C:\\Users\\someone\\Pictures\\Steamdeck\\wallpaper.jpg";

describe("deckProfile.afterApply", () => {
  it("clears a wallpaper the profile names that is not on this computer, and says so", async () => {
    stubMissing([WALL]);
    deckProfile.apply({ name: "p", ui: { wallpaperPath: WALL } });
    expect(await deckProfile.afterApply?.()).toBe(
      "its wallpaper is not on this computer, so choose it again",
    );
    expect(deckState.wallpaperPath).toBeUndefined();
  });

  it("keeps a wallpaper that is here", async () => {
    stubMissing([]);
    deckProfile.apply({ name: "p", ui: { wallpaperPath: WALL } });
    expect(await deckProfile.afterApply?.()).toBeUndefined();
    expect(deckState.wallpaperPath).toBe(WALL);
  });

  it("asks nothing when the profile has no wallpaper", async () => {
    const asked = stubMissing([]);
    deckProfile.apply({ name: "p", ui: {} });
    expect(await deckProfile.afterApply?.()).toBeUndefined();
    expect(asked).toEqual([]);
  });
});
