import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as browser from "./browser";

const here = dirname(fileURLToPath(import.meta.url));

/** Every `import`/`export … from` in a source file that survives compilation
 *  (a statement that is `import type` / `export type` as a whole is erased). */
function valueImports(source: string): string[] {
  const out: string[] = [];
  const statement = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?[^;]*?from\s+"([^"]+)"/g;
  for (const match of source.matchAll(statement)) {
    if (!match[1] && match[2]) out.push(match[2]);
  }
  for (const match of source.matchAll(/(?:^|\n)\s*import\s+"([^"]+)"/g)) {
    if (match[1]) out.push(match[1]);
  }
  return out;
}

/** The files reachable from `entry` through value imports, with what each pulls in. */
function graph(entry: string): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || seen.has(file)) continue;
    const imports = valueImports(readFileSync(file, "utf8"));
    seen.set(file, imports);
    for (const spec of imports) {
      if (!spec.startsWith(".")) continue;
      const target = resolve(dirname(file), `${spec}.ts`);
      if (existsSync(target)) queue.push(target);
    }
  }
  return seen;
}

describe("@bootible/core/browser", () => {
  const files = graph(join(here, "browser.ts"));

  it("reaches no Node built-in through its imports", () => {
    const offenders = [...files]
      .filter(([, imports]) => imports.some((spec) => spec.startsWith("node:")))
      .map(([file]) => file.slice(here.length + 1));
    expect(offenders).toEqual([]);
  });

  it("exports what the web builder needs to make a script", () => {
    for (const name of [
      "generateStripScript",
      "generateDeckProvision",
      "buildConfig",
      "resolveModules",
      "buildSettings",
      "REMOVAL_CATALOG",
      "BASES",
      "baseById",
      "baseModuleIds",
      "UNIVERSAL_FLOOR",
      "APP_GROUPS",
      "FLATPAK_APPS",
      "PASSWORD_MANAGERS",
      "fetchDeckyPlugins",
      "PLATFORMS",
      "ROADMAP_DEVICES",
      "platformForOs",
      "deviceProfile",
      "deviceSummary",
      "usesDeckCarrier",
      "buildWindowsSetup",
      "buildDeckSetup",
      "planLines",
    ]) {
      expect(browser, name).toHaveProperty(name);
    }
  });
});
