/**
 * The window's theme choice: follow the system (the default), or force light or
 * dark from the View menu. The choice is a small JSON file in userData. Parsing
 * is pure (no Electron imports) so it runs under vitest; index.ts and menu.ts
 * hand the result to Electron's nativeTheme, which the renderer's stylesheet
 * follows through prefers-color-scheme.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export type ThemeChoice = "system" | "light" | "dark";

export const THEME_CHOICES: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Match system" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** The renderer's --bg token per theme, so there is no colour jump before first paint. */
export const WINDOW_BACKGROUND = { dark: "#0d0e12", light: "#f2f3f6" } as const;

/** Read a saved choice; anything saveTheme did not write means "system". */
export function parseTheme(raw: string): ThemeChoice {
  try {
    const theme = (JSON.parse(raw) as { theme?: unknown } | null)?.theme;
    return theme === "light" || theme === "dark" ? theme : "system";
  } catch {
    return "system";
  }
}

export function loadTheme(file: string): ThemeChoice {
  try {
    return existsSync(file) ? parseTheme(readFileSync(file, "utf8")) : "system";
  } catch {
    return "system";
  }
}

/** Best effort: a theme that fails to save is still applied for this run. */
export function saveTheme(file: string, theme: ThemeChoice): void {
  try {
    writeFileSync(file, JSON.stringify({ theme }));
  } catch {
    return;
  }
}
