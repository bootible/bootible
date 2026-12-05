import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadTheme, parseTheme, saveTheme } from "./theme";

describe("theme choice", () => {
  it("reads a saved light or dark choice", () => {
    expect(parseTheme('{"theme":"light"}')).toBe("light");
    expect(parseTheme('{"theme":"dark"}')).toBe("dark");
  });

  it("follows the system for anything else", () => {
    expect(parseTheme('{"theme":"system"}')).toBe("system");
    expect(parseTheme('{"theme":"sepia"}')).toBe("system");
    expect(parseTheme("null")).toBe("system");
    expect(parseTheme("not json")).toBe("system");
  });

  it("round-trips through the file, and a missing file means system", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-theme-"));
    const file = join(dir, "theme.json");
    expect(loadTheme(file)).toBe("system");
    saveTheme(file, "light");
    expect(loadTheme(file)).toBe("light");
    writeFileSync(file, "{");
    expect(loadTheme(file)).toBe("system");
  });
});
