/**
 * The lines of the log kept for a run on an Android device: each step as it
 * happens and how the run ended, for when a setup needs looking into afterwards.
 */
import type { AndroidApplyResult, SetupStepEvent } from "@bootible/core";

/** One step event, as its line. */
export function stepLine(event: SetupStepEvent): string {
  return `${event.status}: ${event.label}${event.detail ? ` (${event.detail})` : ""}`;
}

/** How the run ended, as the log's last line. */
export function resultLine(result: AndroidApplyResult): string {
  if (result.blocked) return `Not started: ${result.blocked}`;
  const counts = `${result.ok} done, ${result.failed} failed, ${result.skipped} skipped`;
  return `${result.cancelled ? "Stopped" : "Finished"}: ${counts}`;
}
