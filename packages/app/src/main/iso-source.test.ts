import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ISO_CATALOG, windowsIsoArgs } from "./iso-source";

const option = ISO_CATALOG[0];
if (!option) throw new Error("the ISO catalog is empty");

describe("windowsIsoArgs", () => {
  it("asks the writer to download to where the download is kept", async () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-iso-"));
    const args = await windowsIsoArgs(root, option.id);
    const keepAt = join(root, "windows", `${option.id}.iso`);
    expect(args).toEqual([
      `-IsoRel 'Latest' -IsoEd 'Home/Pro' -IsoLang '${option.lang.replace(/'/g, "''")}' -IsoArch 'x64'`,
      `-IsoSavePath '${keepAt}'`,
    ]);
    // The writer only writes the file; the folder has to be there already.
    expect(existsSync(join(root, "windows"))).toBe(true);
  });

  it("uses a kept download instead of a second one", async () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-iso-"));
    mkdirSync(join(root, "windows"));
    const kept = join(root, "windows", `${option.id}.iso`);
    writeFileSync(kept, "not empty");
    expect(await windowsIsoArgs(root, option.id)).toEqual([`-IsoPath '${kept}'`]);
  });

  it("does not use an empty file as a kept download", async () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-iso-"));
    mkdirSync(join(root, "windows"));
    writeFileSync(join(root, "windows", `${option.id}.iso`), "");
    const args = await windowsIsoArgs(root, option.id);
    expect(args[0]).toMatch(/^-IsoRel /);
  });

  it("gives nothing for an image that isn't in the catalog", async () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-iso-"));
    expect(await windowsIsoArgs(root, "win11-latest-../../x")).toEqual([]);
  });
});
