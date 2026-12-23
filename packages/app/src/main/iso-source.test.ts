import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ISO_CATALOG, windowsIsoArgs } from "./iso-source";

const option = ISO_CATALOG[0];
if (!option) throw new Error("the ISO catalog is empty");

const LINK = "https://software.download.prss.microsoft.com/dbazure/Win11.iso?t=it's";
const link = async () => LINK;
const noLink = async (): Promise<string> => {
  throw new Error("Microsoft was asked for a link");
};

describe("windowsIsoArgs", () => {
  it("asks the writer to download to where the download is kept", async () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-iso-"));
    const asked: unknown[] = [];
    const args = await windowsIsoArgs(root, option.id, async (choice) => {
      asked.push(choice);
      return LINK;
    });
    const keepAt = join(root, "windows", `${option.id}.iso`);
    // The writer is given the link, quoted, and nothing to run.
    expect(args).toEqual([`-IsoUrl '${LINK.replace(/'/g, "''")}'`, `-IsoSavePath '${keepAt}'`]);
    expect(asked).toEqual([{ rel: "Latest", ed: "Home/Pro", lang: option.lang, arch: "x64" }]);
    // The writer only writes the file; the folder has to be there already.
    expect(existsSync(join(root, "windows"))).toBe(true);
  });

  it("uses a kept download instead of a second one", async () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-iso-"));
    mkdirSync(join(root, "windows"));
    const kept = join(root, "windows", `${option.id}.iso`);
    writeFileSync(kept, "not empty");
    // Microsoft is not asked for a link that will not be used.
    expect(await windowsIsoArgs(root, option.id, noLink)).toEqual([`-IsoPath '${kept}'`]);
  });

  it("does not use an empty file as a kept download", async () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-iso-"));
    mkdirSync(join(root, "windows"));
    writeFileSync(join(root, "windows", `${option.id}.iso`), "");
    const args = await windowsIsoArgs(root, option.id, link);
    expect(args[0]).toMatch(/^-IsoUrl /);
  });

  it("passes on Microsoft's refusal, with no arguments for the writer", async () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-iso-"));
    const refused = async (): Promise<string> => {
      throw new Error("Couldn't get a download link from Microsoft: banned");
    };
    await expect(windowsIsoArgs(root, option.id, refused)).rejects.toThrow(
      /^Couldn't get a download link/,
    );
  });

  it("gives nothing for an image that isn't in the catalog", async () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-iso-"));
    expect(await windowsIsoArgs(root, "win11-latest-../../x", noLink)).toEqual([]);
  });
});
