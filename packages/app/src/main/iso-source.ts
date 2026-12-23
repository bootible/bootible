/**
 * Where the Windows install stick's image comes from, as prepare-usb.ps1's
 * arguments: a download kept from an earlier write, or Microsoft's, which the
 * writer fetches from the link given here straight to where it is kept. Nothing
 * here needs Electron, so
 * CI runs the same choice and the real download headlessly
 * (test/windows-real/kept-download.mts).
 */
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { DISPLAY_LANGUAGES } from "@bootible/core";
import { findKept, keptPath } from "./kept-downloads";
import type { IsoChoice } from "./windows-iso-link";
import { psQuote } from "./writer-monitor";

// The Rufus-style ISO dropdown, derived from the display-language catalog so the
// download language and the answer-file UI language are one and the same choice
// (no mismatch → no Windows Setup language prompt). The app asks Microsoft for
// the real URL from rel/ed/lang/arch just before the write (windows-iso-link.ts);
// "Latest" is the only release Microsoft serves (older versions like 24H2 are
// rejected), so for a specific version the user browses to a local ISO instead.
export const ISO_CATALOG = DISPLAY_LANGUAGES.map((l) => ({
  id: `win11-latest-${l.id}`,
  label: `Windows 11 (latest) — ${l.label} (x64)`,
  rel: "Latest",
  ed: "Home/Pro",
  lang: l.fidoLang,
  arch: "x64",
  uiLanguage: l.uiLanguage,
}));

/**
 * prepare-usb.ps1's arguments for the image in `isoId`, with downloads kept
 * under `root`. A download of this language kept from an earlier write is used
 * again. Otherwise `link` asks Microsoft for the download link, and the writer
 * downloads from it straight to where it is kept: the writer runs as
 * administrator, so it is given an address and never a script to run. Empty for
 * an id that isn't in the catalog. Throws what `link` throws.
 */
export async function windowsIsoArgs(
  root: string,
  isoId: string,
  link: (choice: IsoChoice) => Promise<string>,
): Promise<string[]> {
  const option = ISO_CATALOG.find((c) => c.id === isoId);
  if (!option) return [];
  const ref = { kind: "windows-iso", isoId: option.id } as const;
  const kept = await findKept(root, ref);
  if (kept) return [`-IsoPath ${psQuote(kept.path)}`];
  const url = await link({
    rel: option.rel,
    ed: option.ed,
    lang: option.lang,
    arch: option.arch,
  });
  const args = [`-IsoUrl ${psQuote(url)}`];
  const keepAt = keptPath(root, ref);
  if (keepAt) {
    try {
      await mkdir(dirname(keepAt), { recursive: true });
      args.push(`-IsoSavePath ${psQuote(keepAt)}`);
    } catch {
      // No folder to keep it in: the writer downloads to Temp, as before.
    }
  }
  return args;
}
