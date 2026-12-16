import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripKitMediaPlan, type UsbBuildRequest } from "@bootible/core";
import { describe, expect, it, vi } from "vitest";
import { buildStripKit, writeStripKit } from "./strip-kit";

vi.mock("./registry", () => ({ targetDevice: () => ({ id: "rog-ally" }) }));
vi.mock("./ssh", () => ({ identityForKeys: () => "" }));
vi.mock("./build-state", () => ({ lastBuild: { id: "build1" }, rememberBuild: vi.fn() }));

const folder = mkdtempSync(join(tmpdir(), "bootible-kit-"));
const picture = join(folder, "beach.png");
writeFileSync(picture, "a picture");
const req = {
  baseId: "full-rog",
  modules: [],
  account: { mode: "microsoft" },
  wallpaperPath: picture,
} as unknown as UsbBuildRequest;

describe("the factory-image kit", () => {
  it("saves the three files and the images, with a BOM on the PowerShell script only", () => {
    const dest = join(folder, "bootible-prep");
    writeStripKit(dest, req);
    expect(readdirSync(dest).sort()).toEqual([
      "README-restore.txt",
      "bootible.bat",
      "bootible.ps1",
      "wallpapers",
    ]);
    expect(readFileSync(join(dest, "bootible.ps1"), "utf8").startsWith("\uFEFF")).toBe(true);
    // cmd.exe reads the launcher as plain ASCII.
    expect(readFileSync(join(dest, "bootible.bat")).every((byte) => byte < 128)).toBe(true);
    expect(readFileSync(join(dest, "wallpapers", "background.png"), "utf8")).toBe("a picture");
    expect(existsSync(join(dest, "wallpapers", "lockscreen.png"))).toBe(false);
  });

  it("is the same on a drive written whole", () => {
    const dest = join(folder, "again");
    writeStripKit(join(dest, "bootible-prep"), req);
    const { files } = stripKitMediaPlan(buildStripKit(req));
    expect(files).toHaveLength(4);
    for (const f of files) {
      const saved = readFileSync(join(dest, f.path), "utf8");
      expect(f.copyFrom ? readFileSync(f.copyFrom, "utf8") : f.content).toBe(saved);
    }
  });
});
