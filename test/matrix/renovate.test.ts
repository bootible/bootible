import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseOsVersions } from "@bootible/core";
import { describe, expect, it } from "vitest";

// Renovate bumps `versions.latest` in os-versions.yaml through a regex manager
// in renovate.json. If the regex stops matching a `# renovate:` comment, that
// OS silently stops getting bump PRs. These tests run Renovate's own regex.

const root = fileURLToPath(new URL("../../", import.meta.url));
const yamlPath = "test/matrix/os-versions.yaml";
const yamlText = readFileSync(`${root}${yamlPath}`, "utf8");
const renovate = JSON.parse(readFileSync(`${root}renovate.json`, "utf8"));
const schema = JSON.parse(readFileSync(`${root}schemas/os-versions.schema.json`, "utf8"));

/** Renovate writes file patterns as "/regex/"; anything else is a glob. */
function patternMatches(pattern: string, path: string): boolean {
  const m = /^\/(.*)\/$/.exec(pattern);
  return m ? new RegExp(m[1] as string).test(path) : pattern === path;
}

const manager = (renovate.customManagers ?? []).find((cm: { managerFilePatterns: string[] }) =>
  cm.managerFilePatterns.some((p) => patternMatches(p, yamlPath)),
);

/** The target id whose block holds the given offset in the YAML. */
function targetAt(offset: number): string | undefined {
  let id: string | undefined;
  for (const m of yamlText.slice(0, offset).matchAll(/^ {2}([a-z0-9-]+):\s*$/gm)) id = m[1];
  return id;
}

const matches = manager
  ? (manager.matchStrings as string[]).flatMap((s) => [...yamlText.matchAll(new RegExp(s, "g"))])
  : [];

// Datasources Renovate ships with that the YAML uses. A `custom.*` datasource
// must be defined in renovate.json instead.
const BUILT_IN_DATASOURCES = new Set(["docker", "github-releases", "github-tags"]);

describe("renovate.json against os-versions.yaml", () => {
  it("has a regex manager for os-versions.yaml", () => {
    expect(manager?.customType).toBe("regex");
  });

  it("matches every `# renovate:` comment", () => {
    // A real Renovate comment starts its line; the file's header only mentions one.
    const comments = [...yamlText.matchAll(/^[ \t]*#\s*renovate:/gm)].map(
      (m) => m.index + m[0].indexOf("#"),
    );
    expect(comments.length).toBeGreaterThan(0);
    expect(matches.map((m) => m.index)).toEqual(comments);
  });

  it("captures each target's own `latest` value", () => {
    const targets = parseOsVersions(yamlText, schema).targets;
    for (const m of matches) {
      const id = targetAt(m.index);
      expect(id, `match at offset ${m.index}`).toBeDefined();
      expect(m.groups?.currentValue, id).toBe(String(targets[id as string]?.versions.latest));
    }
  });

  it("names a datasource Renovate can resolve, and a package for it", () => {
    const custom = new Set(Object.keys(renovate.customDatasources ?? {}).map((k) => `custom.${k}`));
    for (const m of matches) {
      const datasource = m.groups?.datasource as string;
      expect(BUILT_IN_DATASOURCES.has(datasource) || custom.has(datasource), datasource).toBe(true);
      expect(m.groups?.depName, datasource).toBeTruthy();
    }
  });
});
