/**
 * Wallpaper and lock-screen images are kept as paths on the computer that
 * picked them. A profile saved on one computer and loaded on another keeps
 * those paths, so they are checked here before anything relies on them.
 */
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";

function isFileHere(path: string): boolean {
  if (!isAbsolute(path)) return false;
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The chosen paths that are not a file on this computer. Empty entries are
 *  not choices and are left out; anything else that is not a string is ignored. */
export function missingImages(paths: readonly unknown[]): string[] {
  return paths.filter((p): p is string => typeof p === "string" && p !== "" && !isFileHere(p));
}

/** The file name of a path from either kind of computer: a profile saved on
 *  Windows carries backslashes that a Mac does not split on. */
export function imageName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** Why a write cannot start with these images, or undefined when every chosen
 *  image is on this computer. Checked before the stick is touched. */
export function imageRefusal(req: {
  wallpaperPath?: string;
  lockscreenPath?: string;
}): string | undefined {
  const gone: string[] = [];
  if (req.wallpaperPath && missingImages([req.wallpaperPath]).length > 0)
    gone.push(`the wallpaper (${imageName(req.wallpaperPath)})`);
  if (req.lockscreenPath && missingImages([req.lockscreenPath]).length > 0)
    gone.push(`the lock screen (${imageName(req.lockscreenPath)})`);
  if (gone.length === 0) return undefined;
  const verb = gone.length > 1 ? "are" : "is";
  return `Nothing was written: ${gone.join(" and ")} ${verb} not on this computer. Choose ${gone.length > 1 ? "them" : "it"} again on the Personalise step.`;
}
