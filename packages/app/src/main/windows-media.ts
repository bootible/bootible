/**
 * Windows Setup's files on a FAT32 stick, written from a host without DISM: the
 * macOS and Linux half of prepare-usb.ps1's Resolve-InstallImage and Copy-WindowsMedia.
 *
 * FAT32 can't hold a file of 4 GB or more, and the install image usually is that
 * big, so it is split into install.swm parts, which Windows Setup reads as one.
 * wimlib (wimlib.net) does the splitting. It can't split a solid (.esd) image, so
 * an install.esd too big to copy is first exported, edition by edition and in
 * order, into a .wim (the answer file picks the edition by its number).
 */
import { statfsSync, statSync } from "node:fs";
import { join } from "node:path";
import { bytesUnder, type LongRunner } from "./long-command";
import { mergeInto, readFolder, type VolumeDir } from "./volume-files";
import { CANCEL_SENTINEL } from "./writer-monitor";

/** The largest file FAT32 holds (writer-common.ps1's $Fat32MaxFileBytes). */
export const FAT32_MAX_FILE_BYTES = 4 * 1024 ** 3 - 1;

export type InstallImage =
  | { kind: "wim"; path: string; size: number }
  /** An install.esd small enough to copy as it is. */
  | { kind: "esd-copy"; path: string; size: number }
  /** An install.esd that has to become a .wim before it can be split. */
  | { kind: "esd-convert"; path: string; size: number };

/** What the ISO's install image is, and so how it gets onto the stick. */
export function installImageOf(
  sourcesDir: string,
  size: (path: string) => number | undefined = sizeOf,
): InstallImage {
  const wim = join(sourcesDir, "install.wim");
  const esd = join(sourcesDir, "install.esd");
  const wimSize = size(wim);
  if (wimSize !== undefined) return { kind: "wim", path: wim, size: wimSize };
  const esdSize = size(esd);
  if (esdSize !== undefined) {
    return {
      kind: esdSize <= FAT32_MAX_FILE_BYTES ? "esd-copy" : "esd-convert",
      path: esd,
      size: esdSize,
    };
  }
  throw new Error(
    "This file is not a Windows install ISO: it has no sources\\install.wim or sources\\install.esd. Choose a different ISO.",
  );
}

function sizeOf(path: string): number | undefined {
  try {
    return statSync(path).size;
  } catch {
    return undefined;
  }
}

/** Export an install.esd into a .wim in `dir` that wimlib can split. Checks for
 *  room first: a .wim is larger than the .esd it came from. `onPercent` hears
 *  how far it has got. */
export async function convertEsd(
  image: InstallImage,
  dir: string,
  wimlib: string,
  run: LongRunner,
  o: {
    onPercent?: (percent: number) => void;
    freeBytes?: (dir: string) => number;
    computer?: string;
  } = {},
): Promise<string> {
  const need = 2 * image.size;
  const free = (o.freeBytes ?? freeBytesAt)(dir);
  if (free < need) {
    const needGb = Math.ceil(need / 1024 ** 3);
    const freeGb = Math.floor(free / 1024 ** 3);
    throw new Error(
      `Not enough free space on ${o.computer ?? "this Mac"} to prepare this ISO: ${needGb} GB needed, ${freeGb} GB free. Free some space and try again.`,
    );
  }
  // "all" keeps the editions in their order; LZX makes the .wim non-solid.
  const wim = join(dir, "install.wim");
  try {
    await run(wimlib, ["export", image.path, "all", wim, "--compress=LZX"], (output) => {
      // wimlib rewrites one line: "Archiving file data: 1234 MiB of 5678 MiB (21%) done".
      const percent = [...output.matchAll(/\((\d+)%\)/g)].at(-1)?.[1];
      if (percent) o.onPercent?.(Number(percent));
    });
  } catch (error) {
    if (isCancel(error)) throw error;
    throw new Error(`Converting the Windows image failed: ${failure(error)}`);
  }
  return wim;
}

function freeBytesAt(dir: string): number {
  const s = statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
}

export interface WindowsMediaStage {
  /** The mounted ISO. */
  iso: string;
  image: InstallImage;
  /** The .wim to split, for an install.esd that was converted. */
  convertedWim?: string;
  /** The size of each install.swm part, in MB. */
  splitMb: number;
  wimlib: string;
  run: LongRunner;
  /** An empty folder on this computer for the install.swm parts. */
  into: string;
  /** Called as the image is split, with the bytes done and in all. */
  onSplit?: (done: number, total: number) => void;
  freeBytes?: (dir: string) => number;
}

/**
 * Windows Setup's files, ready to write: the ISO's files, all but the install
 * image, read where they are, and the image split into install.swm parts in
 * `into`. Done before the stick is erased, so a split that fails leaves the
 * stick as it was.
 */
export async function stageWindowsMedia(o: WindowsMediaStage): Promise<VolumeDir> {
  const media = readFolder(o.iso);
  const sources = media.entries.find(
    (e): e is VolumeDir => e.kind === "dir" && e.name.toLowerCase() === "sources",
  );
  if (!sources) throw new Error("The Windows ISO has no sources folder.");
  const skip = new Set(["install.wim"]);
  if (o.image.kind === "esd-convert") skip.add("install.esd");
  sources.entries = sources.entries.filter((e) => !skip.has(e.name.toLowerCase()));

  const wim = o.image.kind === "wim" ? o.image.path : o.convertedWim;
  if (o.image.kind === "esd-convert" && !wim) {
    throw new Error("The Windows image wasn't converted before the copy.");
  }
  if (!wim) return media;

  const free = (o.freeBytes ?? freeBytesAt)(o.into);
  const need = o.image.kind === "wim" ? o.image.size : statSync(wim).size;
  if (free < need) {
    throw new Error(
      `Not enough free space on this computer to split the Windows image: ${Math.ceil(need / 1024 ** 3)} GB needed, ${Math.floor(free / 1024 ** 3)} GB free. Free some space and try again.`,
    );
  }
  o.onSplit?.(0, need);
  try {
    // The parts add up to the image they came from.
    await o.run(o.wimlib, ["split", wim, join(o.into, "install.swm"), String(o.splitMb)], () =>
      o.onSplit?.(bytesUnder(o.into), need),
    );
  } catch (error) {
    if (isCancel(error)) throw error;
    throw new Error(`Splitting the Windows image failed: ${failure(error)}`);
  }
  mergeInto(sources, readFolder(o.into));
  return media;
}

const isCancel = (error: unknown): boolean => (error as Error).message === CANCEL_SENTINEL;

/** What a failed command said: its error output, or its message. */
function failure(error: unknown): string {
  const said = String((error as { stderr?: unknown }).stderr ?? "").trim();
  return (said || (error as Error).message).split(/\r?\n/).filter(Boolean).at(-1) ?? "";
}
