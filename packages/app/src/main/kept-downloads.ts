/**
 * The Windows ISO and the SteamOS image are several GB each, so a download is
 * kept in the app's own folder and used again instead of fetched a second time.
 * Nothing here downloads: the elevated writers do, straight to the path they are
 * given, and a file only appears at that path once its download is complete.
 *
 * Also here: clearing out what the app and its writers leave in Temp.
 */
import { readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { DISPLAY_LANGUAGES, type KeptDownload, type KeptItem, type KeptRef } from "@bootible/core";

const ISO_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const IMAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.img$/;

/** Where a download is kept under `root`. Null for a name that isn't a plain
 *  file name: these arrive over IPC, so they are never trusted as paths. */
export function keptPath(root: string, ref: KeptRef): string | null {
  if (!ref || typeof ref !== "object") return null;
  if (ref.kind === "windows-iso") {
    if (typeof ref.isoId !== "string" || !ISO_ID.test(ref.isoId)) return null;
    return join(root, "windows", `${ref.isoId}.iso`);
  }
  if (ref.kind === "steamos-image") {
    if (typeof ref.name !== "string") return null;
    const name = ref.name.replace(/\.zip$/i, "");
    if (!IMAGE_NAME.test(name) || name.includes("..")) return null;
    return join(root, "steamos", name);
  }
  return null;
}

/** The kept download, or null when there isn't one. */
export async function findKept(root: string, ref: KeptRef): Promise<KeptDownload | null> {
  const path = keptPath(root, ref);
  if (!path) return null;
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size === 0) return null;
    return { path, sizeBytes: info.size, savedAt: info.mtime.toISOString() };
  } catch {
    return null;
  }
}

/** A kept download's name for people. */
function keptLabel(ref: KeptRef): string {
  if (ref.kind === "steamos-image") return `SteamOS, ${ref.name}`;
  const language = DISPLAY_LANGUAGES.find((l) => ref.isoId === `win11-latest-${l.id}`);
  return `Windows 11, ${language?.label ?? ref.isoId}`;
}

/** Everything kept, whichever device it was downloaded for. */
export async function listKept(root: string): Promise<KeptItem[]> {
  const refs: KeptRef[] = [];
  const names = (dir: string): Promise<string[]> => readdir(join(root, dir)).catch(() => []);
  for (const name of await names("windows")) {
    if (name.endsWith(".iso")) refs.push({ kind: "windows-iso", isoId: name.slice(0, -4) });
  }
  for (const name of await names("steamos")) {
    if (name.endsWith(".img")) refs.push({ kind: "steamos-image", name });
  }
  const items: KeptItem[] = [];
  for (const ref of refs) {
    const kept = await findKept(root, ref);
    if (kept) items.push({ ...kept, ref, label: keptLabel(ref) });
  }
  return items;
}

/** Delete a kept download. False when the name is refused or it can't be deleted. */
export async function removeKept(root: string, ref: KeptRef): Promise<boolean> {
  const path = keptPath(root, ref);
  if (!path) return false;
  try {
    await rm(path, { force: true });
    return true;
  } catch {
    return false;
  }
}

/** Before a new SteamOS image is downloaded: drop the older images and anything a
 *  download that never finished left behind. Only the newest image is ever used. */
export async function pruneDeckImages(keep: string): Promise<void> {
  const dir = dirname(keep);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (name === basename(keep)) continue;
    await rm(join(dir, name), { recursive: true, force: true }).catch(() => {});
  }
}

// What the app and its writer scripts put in Temp, by name. A list, not
// "bootible-*": Temp is shared, and only these are known to be ours. Earlier
// versions also left Win11.iso and Fido.ps1 there; those names are not ours
// alone, so a file called that is left where it is.
const TEMP_NAMES: ReadonlySet<string> = new Set([
  "bootible-usb-bundle",
  "bootible-deck-bundle",
  "bootible-apply",
  "bootible-mt7922",
  "bootible-install-image",
  "bootible-steamos-img",
  "bootible-steamos.img.zip",
  "bootible-Win11.iso",
]);
const TEMP_PATTERNS: readonly RegExp[] = [
  /^bootible-run-[0-9a-f]+\.(ndjson|cancel|go|lock|ps1|job\.json)$/,
  // The Mac and Linux writers' folders. A writer that was stopped part-way leaves
  // its staged files behind, and they can hold a password.
  /^bootible-(writer|write|files|app)-[A-Za-z0-9]{6}$/,
  /^bootible-fido-[0-9a-f]+\.ps1$/,
  /^bootible-eject-[A-Za-z]\.ps1$/,
  /^bootible-verify-[A-Za-z0-9]+$/,
];

/** Remove the app's leftovers from `temp`. Call only when nothing is running:
 *  a write in progress is reading some of these. Returns the names removed. */
export async function sweepTemp(temp: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(temp);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    if (!TEMP_NAMES.has(name) && !TEMP_PATTERNS.some((p) => p.test(name))) continue;
    try {
      await rm(join(temp, name), { recursive: true, force: true });
      removed.push(name);
    } catch {
      // In use or not ours to delete: left for the next launch.
    }
  }
  return removed;
}
