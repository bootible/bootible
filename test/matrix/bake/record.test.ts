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

  it("keeps every other line of the file, including the renovate comment", () => {
    const r = recordBake(yamlText, "steamos-stable", "9.9.9", SHA_A);
    const added = r.text.split("\n").length - yamlText.split("\n").length;
    expect(added).toBe(1); // the new sha256 line
    const withoutSha = r.text.replace(/^ +sha256: .*\n/m, "");
    expect(changedLines(yamlText, withoutSha)).toEqual([
      '      latest: "9.9.9"',
      `      previous: "${latest}"`,
    ]);
    expect(r.text).toContain("# renovate: datasource=custom.steamos depName=stable\n      latest:");
  });

  it("refuses an unknown target or a bad checksum", () => {
    expect(() => recordBake(yamlText, "no-such-os", "1", SHA_A)).toThrow(/no targets\.no-such-os/);
    expect(() => recordBake(yamlText, "steamos-stable", "1", "abc")).toThrow(/not a sha256/);
  });
});
