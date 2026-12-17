/**
 * The note left on disk for a media write while it runs, so that a copy of the app
 * opened later can find a write that outlived the one that started it. The
 * elevated writer cannot be stopped by closing the app: without this note the
 * reopened app knew nothing of it and offered the same drive again.
 *
 * Pure (no Electron, no fs), so it runs under vitest. elevated-writer.ts writes the
 * note and earlier-write.ts reads it.
 */
import type { UsbWriterKind } from "@bootible/core";
import type { ErrorContext } from "./errors";
import type { JobKind } from "./jobs";
import { parseProgressChunk } from "./writer-monitor";

export interface RunRecord {
  writer: UsbWriterKind;
  kind: JobKind;
  context: ErrorContext;
  /** The job's label: "Writing the USB drive (SanDisk Ultra 32 GB)". */
  label: string;
  /** The drive being written, as it was when the write began. */
  disk: { number: number; name: string; sizeGb: number };
  eraseFromPct: number;
  progressFile: string;
  cancelFile: string;
  /** Linux: made when the person says to go on to the password. */
  goFile?: string;
  /** Held open by the elevated runner for as long as it lives. */
  lockFile: string;
  runnerPath: string;
}

const WRITERS: ReadonlySet<string> = new Set([
  "windows-install",
  "strip-kit",
  "deck-provision",
  "deck-reimage",
]);
const KINDS: ReadonlySet<string> = new Set(["usb-write", "deck-provision", "deck-reimage"]);
const CONTEXTS: ReadonlySet<string> = new Set(["usb-write", "deck-write"]);

export function serializeRunRecord(record: RunRecord): string {
  return JSON.stringify(record);
}

const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Read a note back. Null for anything that is not a whole, valid note: the file
 *  is in a folder the user can write to, so nothing in it is trusted. */
export function parseRunRecord(raw: string): RunRecord | null {
  let v: Partial<RunRecord>;
  try {
    v = JSON.parse(raw) as Partial<RunRecord>;
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const disk = v.disk as Partial<RunRecord["disk"]> | undefined;
  if (
    !text(v.writer) ||
    !WRITERS.has(v.writer) ||
    !text(v.kind) ||
    !KINDS.has(v.kind) ||
    !text(v.context) ||
    !CONTEXTS.has(v.context) ||
    !text(v.label) ||
    !disk ||
    !Number.isInteger(disk.number) ||
    !text(disk.name) ||
    typeof disk.sizeGb !== "number" ||
    typeof v.eraseFromPct !== "number" ||
    !text(v.progressFile) ||
    !text(v.cancelFile) ||
    !text(v.lockFile) ||
    !text(v.runnerPath) ||
    (v.goFile !== undefined && !text(v.goFile))
  ) {
    return null;
  }
  return {
    writer: v.writer,
    kind: v.kind,
    context: v.context,
    label: v.label,
    disk: { number: disk.number as number, name: disk.name, sizeGb: disk.sizeGb },
    eraseFromPct: v.eraseFromPct,
    progressFile: v.progressFile,
    cancelFile: v.cancelFile,
    goFile: v.goFile,
    lockFile: v.lockFile,
    runnerPath: v.runnerPath,
  };
}

/** True when the progress file already holds the write's result. */
export function hasResult(progressText: string): boolean {
  const { events } = parseProgressChunk(
    progressText.endsWith("\n") ? progressText : `${progressText}\n`,
  );
  return events.some((e) => e.status !== "running" && e.status !== "waiting");
}

/** True while the process with this id runs. The Mac writer runs as root, so
 *  while it lives the check is answered "not permitted" rather than "no such process". */
export function pidAlive(
  pid: number,
  kill: (pid: number, signal: 0) => unknown = process.kill,
): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
