/**
 * Closing the app and opening it again, for a change that macOS only applies to
 * a newly opened app (Full Disk Access).
 *
 * On a Mac the new copy is opened the way Finder opens it, with `open`. A copy
 * started straight from the old one could still be judged by the old one's access.
 */
import { posix } from "node:path";
import type { OpResult } from "@bootible/core";
import type { JobRegistry } from "./jobs";

export interface ReopenDeps {
  jobs: Pick<JobRegistry, "active">;
  platform: NodeJS.Platform;
  packaged: boolean;
  /** The running program: /Applications/bootible.app/Contents/MacOS/bootible. */
  exe: string;
  relaunch(options?: { execPath: string; args: string[] }): void;
  quit(): void;
}

export const REOPEN_BUSY =
  "Something is still running. Press Reopen bootible again once it has finished.";

/** Quit and open again, unless a job is running. */
export function reopenApp(d: ReopenDeps): OpResult {
  if (d.jobs.active().length > 0) return { ok: false, error: { message: REOPEN_BUSY } };
  if (d.platform === "darwin" && d.packaged) {
    const bundle = posix.resolve(d.exe, "../../..");
    d.relaunch({ execPath: "/usr/bin/open", args: ["-n", bundle] });
  } else {
    d.relaunch();
  }
  d.quit();
  return { ok: true };
}
