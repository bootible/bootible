/**
 * bootible runs on Windows, macOS and Linux. These read the app's own source for
 * the two mistakes that broke it off Windows: starting a Windows program on
 * every system (winget on a Mac), and calling every computer "this PC".
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const src = join(import.meta.dirname, "..");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.ts$/.test(e.name) && !/\.(test|d)\.ts$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));
}

/** The source without its comments, which may say what they like. */
const code = (file: string): string =>
  readFileSync(file, "utf8")
    .replace(/^\s*\/\*[\s\S]*?\*\//gm, "")
    .replace(/(^|\s)\/\/\s.*$/gm, "");

const name = (file: string): string => relative(src, file).replaceAll("\\", "/");

describe("bootible on every system", () => {
  it("starts Windows programs only in the files that check for Windows first", () => {
    // Each of these runs only on Windows, or picks its command per system. Before
    // adding one, make sure a Mac and Linux get their own command or a reason.
    const checked = [
      "main/adb-tools.ts", // per system: tar.exe, ditto, unzip
      "main/apply.ts", // Run on this device: only a Windows handheld matches
      "main/elevated-writer.ts", // per system: PowerShell, osascript, Node
      "main/host.ts", // per system: winget, the makers' releases, Flatpak
      "main/port-owner.ts", // per system: PowerShell, lsof
      "main/system.ts", // reads nothing off Windows
      "main/usb.ts", // per system: PowerShell, diskutil, lsblk
      "main/writer-monitor.ts", // builds the Windows runner for elevated-writer
    ];
    const starts = sources(join(src, "main")).filter((f) =>
      /["'](powershell|pwsh|winget|reg|cmd|explorer|taskkill|wmic)(\.exe)?["']|\.exe["'`]/.test(
        code(f),
      ),
    );
    expect(starts.map(name).filter((f) => !checked.includes(f))).toEqual([]);
  });

  it("names the computer by its system, never always as a PC", () => {
    // Each of these picks the words per system, or is shown only on Windows.
    const perSystem = [
      "main/errors.ts",
      "renderer/src/lib/host.ts",
      "renderer/src/features/rog/media.ts", // Run on this device: Windows only
    ];
    const found = sources(src).filter((f) => /\b[Tt]his PC\b/.test(code(f)));
    expect(found.map(name).filter((f) => !perSystem.includes(f))).toEqual([]);
    const page = readFileSync(join(src, "renderer/index.html"), "utf8");
    expect(page.replace(/<!--[\s\S]*?-->/g, "")).not.toMatch(/\bthis PC\b/i);
  });
});
