import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseOsVersions } from "@bootible/core";
import { describe, expect, it } from "vitest";
import { recordBake } from "./record.mts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const yamlText = readFileSync(`${root}test/matrix/os-versions.yaml`, "utf8");
const schema = JSON.parse(readFileSync(`${root}schemas/os-versions.schema.json`, "utf8"));
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function versionsOf(text: string, target: string) {
  return parseOsVersions(text, schema).targets[target]?.versions;
}

/** Lines that differ between two texts of the same length. */
function changedLines(a: string, b: string): string[] {
  const left = a.split("\n");
  return b.split("\n").filter((line, i) => line !== left[i]);
}

/** The file with one target's sha256 line taken out, whether or not a bake has
 *  recorded one yet. */
function withoutSha(text: string, target: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trimEnd() === `  ${target}:`);
  if (start < 0) throw new Error(`no target ${target}`);
  const after = lines.slice(start + 1).findIndex((l) => /^ {2}[a-z0-9-]+:/.test(l));
  const end = after < 0 ? lines.length : start + 1 + after;
  const sha = lines.slice(start, end).findIndex((l) => /^ +sha256: /.test(l));
  if (sha >= 0) lines.splice(start + sha, 1);
  return lines.join("\n");
}

describe("recordBake", () => {
  const latest = versionsOf(yamlText, "steamos-stable")?.latest as string;

  it("moves latest to previous for a new version and keeps minimum", () => {
    const r = recordBake(yamlText, "steamos-stable", "9.9.9", SHA_A);
    expect(r.changed).toBe(true);
    const v = versionsOf(r.text, "steamos-stable");
    expect(v?.latest).toBe("9.9.9");
    expect(v?.previous).toBe(latest);
    expect(v?.minimum).toBe(versionsOf(yamlText, "steamos-stable")?.minimum);
    expect(v?.sha256).toBe(SHA_A);
  });

  it("only records the checksum when the version is unchanged", () => {
    const r = recordBake(yamlText, "steamos-stable", latest, SHA_A);
    const v = versionsOf(r.text, "steamos-stable");
    expect(v?.latest).toBe(latest);
    expect(v?.previous).toBe(versionsOf(yamlText, "steamos-stable")?.previous);
    expect(v?.sha256).toBe(SHA_A);
  });

  it("changes nothing when version and checksum already match", () => {
    const once = recordBake(yamlText, "steamos-stable", latest, SHA_A).text;
    const again = recordBake(once, "steamos-stable", latest, SHA_A);
    expect(again.changed).toBe(false);
    expect(again.text).toBe(once);
    expect(recordBake(once, "steamos-stable", latest, SHA_B).changed).toBe(true);
  });

  it("adds the sha256 line after the versions when there is none, keeping every other line", () => {
    const bare = withoutSha(yamlText, "steamos-stable");
    expect(versionsOf(bare, "steamos-stable")?.sha256).toBeUndefined();
    const r = recordBake(bare, "steamos-stable", "9.9.9", SHA_A);
    const added = r.text.split("\n").length - bare.split("\n").length;
    expect(added).toBe(1); // the new sha256 line
    expect(changedLines(bare, withoutSha(r.text, "steamos-stable"))).toEqual([
      '      latest: "9.9.9"',
      `      previous: "${latest}"`,
    ]);
    expect(r.text).toMatch(/# renovate: datasource=custom\.steamos depName=stable\r?\n {6}latest:/);
  });

  it("replaces an existing sha256 line in place, keeping every other line", () => {
    const withSha = recordBake(withoutSha(yamlText, "steamos-stable"), "steamos-stable", latest, SHA_A).text;
    const r = recordBake(withSha, "steamos-stable", "9.9.9", SHA_B);
    expect(changedLines(withSha, r.text)).toEqual([
      '      latest: "9.9.9"',
      `      previous: "${latest}"`,
      `      sha256: "${SHA_B}"`,
    ]);
  });

  it("on a PR that already moved latest, makes the base branch's latest previous", () => {
    // A Renovate bump: the PR's file already says 9.9.9; the base says `latest`.
    const bumped = recordBake(yamlText, "steamos-stable", "9.9.9", SHA_A).text.replace(
      `previous: "${latest}"`,
      'previous: "0.0.1"',
    );
    const r = recordBake(bumped, "steamos-stable", "9.9.9", SHA_B, latest);
    const v = versionsOf(r.text, "steamos-stable");
    expect(v?.latest).toBe("9.9.9");
    expect(v?.previous).toBe(latest);
    expect(v?.sha256).toBe(SHA_B);
    expect(recordBake(r.text, "steamos-stable", "9.9.9", SHA_B, latest).changed).toBe(false);
  });

  it("fills a null previous from the base branch on a target's first bake", () => {
    const r = recordBake(yamlText, "bazzite-deck", "44.20261012", SHA_A, "44.20261006.1");
    const v = versionsOf(r.text, "bazzite-deck");
    expect(v?.previous).toBe("44.20261006.1");
    expect(v?.minimum).toBe("previous");
  });

  it("refuses an unknown target or a bad checksum", () => {
    expect(() => recordBake(yamlText, "no-such-os", "1", SHA_A)).toThrow(/no targets\.no-such-os/);
    expect(() => recordBake(yamlText, "steamos-stable", "1", "abc")).toThrow(/not a sha256/);
  });
});
