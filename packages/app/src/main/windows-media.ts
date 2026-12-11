/**
 * Windows Setup's files on a FAT32 stick, written from a host without DISM: the
 * macOS half of prepare-usb.ps1's Resolve-InstallImage and Copy-WindowsMedia.
 *
 * FAT32 can't hold a file of 4 GB or more, and the install image usually is that
 * big, so it is split into install.swm parts, which Windows Setup reads as one.
 * wimlib (wimlib.net) does the splitting. It can't split a solid (.esd) image, so
 * an install.esd too big to copy is first exported, edition by edition and in
 * order, into a .wim (the answer file picks the edition by its number).
 */
import { copyFileSync, mkdirSync, readdirSync, statfsSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { Runner } from "./plan-table";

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
 *  room first: a .wim is larger than the .esd it came from. */
export function convertEsd(
  image: InstallImage,
  dir: string,
  wimlib: string,
  run: Runner,
  freeBytes: (dir: string) => number = freeBytesAt,
): string {
  const need = 2 * image.size;
  const free = freeBytes(dir);
  if (free < need) {
    const needGb = Math.ceil(need / 1024 ** 3);
    const freeGb = Math.floor(free / 1024 ** 3);
    throw new Error(
      `Not enough free space on this Mac to prepare this ISO: ${needGb} GB needed, ${freeGb} GB free. Free some space and try again.`,
    );
  }
  // "all" keeps the editions in their order; LZX makes the .wim non-solid.
  const wim = join(dir, "install.wim");
  try {
    run(wimlib, ["export", image.path, "all", wim, "--compress=LZX"]);
  } catch (error) {
    throw new Error(`Converting the Windows image failed: ${failure(error)}`);
  }
  return wim;
}

function freeBytesAt(dir: string): number {
  const s = statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
}

/** Every file under `root`, relative to it, with its size. */
function filesUnder(root: string, dir = root): { path: string; size: number }[] {
  const found: { path: string; size: number }[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(root, full));
    else if (entry.isFile()) found.push({ path: relative(root, full), size: statSync(full).size });
  }
  return found;
}

export interface WindowsMediaCopy {
  /** The mounted ISO. */
  iso: string;
  /** The mounted stick. */
  usb: string;
  image: InstallImage;
  /** The .wim to split, for an install.esd that was converted. */
  convertedWim?: string;
  /** The size of each install.swm part, in MB. */
  splitMb: number;
  wimlib: string;
  run: Runner;
  /** Called as files are copied, with bytes done and total. */
  onCopy?: (done: number, total: number) => void;
  /** Called just before the image is split. */
  onSplit?: () => void;
}

/** Copy the ISO's files onto the stick, all but the install image, then split the
 *  image onto it as install.swm parts. */
export function copyWindowsMedia(o: WindowsMediaCopy): void {
  const skip = new Set(["sources/install.wim"]);
  if (o.image.kind === "esd-convert") skip.add("sources/install.esd");
  const files = filesUnder(o.iso).filter(
    (f) => !skip.has(f.path.split(/[\\/]/).join("/").toLowerCase()),
  );
  const total = files.reduce((sum, f) => sum + f.size, 0);
  let done = 0;
  for (const f of files) {
    const dest = join(o.usb, f.path);
    mkdirSync(join(dest, ".."), { recursive: true });
    copyFileSync(join(o.iso, f.path), dest);
    done += f.size;
    o.onCopy?.(done, total);
  }

  const wim = o.image.kind === "wim" ? o.image.path : o.convertedWim;
  if (o.image.kind === "esd-convert" && !wim) {
    throw new Error("The Windows image wasn't converted before the copy.");
  }
  if (wim) {
    o.onSplit?.();
    try {
      o.run(o.wimlib, ["split", wim, join(o.usb, "sources", "install.swm"), String(o.splitMb)]);
    } catch (error) {
      throw new Error(`Splitting the Windows image onto the USB drive failed: ${failure(error)}`);
    }
  }
}

/** What a failed command said: its error output, or its message. */
function failure(error: unknown): string {
  const said = String((error as { stderr?: unknown }).stderr ?? "").trim();
  return (said || (error as Error).message).split(/\r?\n/).filter(Boolean).at(-1) ?? "";
}

/** Copy a folder's files into `into`, keeping the folders under it. */
export function copyFolder(from: string, into: string): void {
  for (const f of filesUnder(from)) {
    const dest = join(into, f.path);
    mkdirSync(join(dest, ".."), { recursive: true });
    copyFileSync(join(from, f.path), dest);
  }
}
