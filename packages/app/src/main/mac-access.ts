/**
 * Full Disk Access on a Mac. macOS refuses to let a program write to a whole
 * drive (/dev/rdiskN) until the app has Full Disk Access, even when the writer
 * runs as root behind the password prompt. No API asks for it: the person turns
 * it on in System Settings. So bootible checks before it asks for the password,
 * and sends the person to that page instead of failing part-way.
 *
 * The check reads the person's privacy database, which macOS also keeps behind
 * Full Disk Access. It reads nothing from it; opening it is the test.
 */
import { closeSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { UserError } from "@bootible/core";
import { MAC_FULL_DISK_ACCESS } from "./errors";

export type FullDiskAccess = "granted" | "missing" | "unknown";

const PRIVACY_DB = (): string =>
  join(homedir(), "Library", "Application Support", "com.apple.TCC", "TCC.db");

/** Whether this app has Full Disk Access. "unknown" when the test file can't
 *  answer (it isn't there), so a Mac is never stopped on a guess. */
export function fullDiskAccess(
  probe: () => void = () => closeSync(openSync(PRIVACY_DB(), "r")),
): FullDiskAccess {
  try {
    probe();
    return "granted";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "EPERM" || code === "EACCES" ? "missing" : "unknown";
  }
}

export const FULL_DISK_ACCESS_NEEDED =
  "bootible needs Full Disk Access to write USB drives on a Mac, so nothing was written. Save your choices as a profile first, as reopening bootible clears them. Then open Full Disk Access settings, turn on bootible (add it from Applications with + if it isn't listed) and press Reopen bootible.";

/** Why a Mac write can't start yet, or null when it can. */
export function fullDiskAccessRefusal(access: FullDiskAccess = fullDiskAccess()): UserError | null {
  return access === "missing"
    ? { message: FULL_DISK_ACCESS_NEEDED, link: MAC_FULL_DISK_ACCESS }
    : null;
}
