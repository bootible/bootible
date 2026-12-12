import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { imageName, imageRefusal, missingImages } from "./images";

const dir = mkdtempSync(join(tmpdir(), "bootible-images-"));
const here = join(dir, "wallpaper.jpg");
writeFileSync(here, "jpg");
const gone = join(dir, "lockscreen.jpg");

describe("missingImages", () => {
  it("names the chosen paths that are not a file here", () => {
    expect(missingImages([here, gone, "", dir, "relative.jpg", 7])).toEqual([
      gone,
      dir,
      "relative.jpg",
    ]);
  });
});

describe("imageName", () => {
  it("takes the file name from a Windows or a Mac path", () => {
    expect(imageName("C:\\Users\\gavin\\Pictures\\wallpaper.jpg")).toBe("wallpaper.jpg");
    expect(imageName("/Users/gavin/Pictures/lockscreen.jpg")).toBe("lockscreen.jpg");
  });
});

describe("imageRefusal", () => {
  it("lets the write start when every chosen image is here, or none is chosen", () => {
    expect(imageRefusal({ wallpaperPath: here })).toBeUndefined();
    expect(imageRefusal({})).toBeUndefined();
  });

  it("refuses before writing when a profile's image is from another computer", () => {
    expect(
      imageRefusal({
        wallpaperPath: "C:\\no-such-bootible-folder\\wallpaper.jpg",
        lockscreenPath: gone,
      }),
    ).toBe(
      "Nothing was written: the wallpaper (wallpaper.jpg) and the lock screen (lockscreen.jpg) are not on this computer. Choose them again on the Personalise step.",
    );
    expect(imageRefusal({ wallpaperPath: here, lockscreenPath: gone })).toBe(
      "Nothing was written: the lock screen (lockscreen.jpg) is not on this computer. Choose it again on the Personalise step.",
    );
  });
});
