/**
 * The progress lines a setup script prints while it applies a setup to the
 * Windows it runs on, and the reader that picks them out of the script's output.
 *
 * A progress line is the prefix and one JSON object on a line of its own:
 *
 *   ##bootible {"type":"started"}
 *   ##bootible {"type":"step","id":"module:power","label":"Power & thermals","status":"running"}
 *   ##bootible {"type":"step","id":"module:ssh","label":"SSH access","status":"skipped","detail":"no SSH public key provided"}
 *   ##bootible {"type":"end","status":"done"}
 *
 * A step carries the same fields as every other setup's step event
 * (SetupStepEvent: id, label, status, detail). Everything else the script prints
 * (its log lines, an installer's output, PowerShell's error text) is passed
 * through as a log line, so one stream holds both and nothing is lost.
 */
import type { SetupStepEvent } from "./app-ipc";
import { psQuote } from "./ps-command";

/** What starts a progress line. */
export const PROGRESS_PREFIX = "##bootible ";

/** The statuses a setup script reports for a step. */
export type ScriptStepStatus = Exclude<SetupStepEvent["status"], "would-run">;

export type ProgressLine =
  /** The script is running (so Windows permission was given). */
  | { type: "started" }
  | { type: "step"; step: SetupStepEvent }
  /** The script reached its end ("done"), or stopped part-way ("failed"). */
  | { type: "end"; status: "done" | "failed"; detail?: string };

/** One thing read from the script's output: a progress line, or a log line. */
export type ProgressRead = { kind: "progress"; line: ProgressLine } | { kind: "log"; text: string };

const STEP_STATUSES: ReadonlySet<string> = new Set<ScriptStepStatus>([
  "running",
  "ok",
  "skipped",
  "failed",
]);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/** A progress line's JSON as a ProgressLine, or null when it isn't one. */
function toLine(json: string): ProgressLine | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o.type === "started") return { type: "started" };
  if (o.type === "end" && (o.status === "done" || o.status === "failed")) {
    const detail = text(o.detail);
    return detail ? { type: "end", status: o.status, detail } : { type: "end", status: o.status };
  }
  if (o.type === "step") {
    const id = text(o.id);
    const label = text(o.label);
    if (!id || !label || typeof o.status !== "string" || !STEP_STATUSES.has(o.status)) {
      return null;
    }
    const step: SetupStepEvent = { id, label, status: o.status as ScriptStepStatus };
    const detail = text(o.detail);
    if (detail) step.detail = detail;
    return { type: "step", step };
  }
  return null;
}

/** Read one whole line (no line break). A progress line that something else
 *  wrote into the middle of (stderr landing on the same line) still counts: the
 *  text before the prefix is kept as a log line. */
export function readLine(line: string): ProgressRead[] {
  const clean = line.replace(/^﻿/, "").replace(/\r$/, "");
  const at = clean.indexOf(PROGRESS_PREFIX);
  if (at < 0) return clean.trim() === "" ? [] : [{ kind: "log", text: clean }];
  const before = clean.slice(0, at);
  const parsed = toLine(clean.slice(at + PROGRESS_PREFIX.length).trim());
  const out: ProgressRead[] = before.trim() === "" ? [] : [{ kind: "log", text: before }];
  // A line that only looks like progress is not dropped: it goes to the log.
  out.push(parsed ? { kind: "progress", line: parsed } : { kind: "log", text: clean.slice(at) });
  return out;
}

export interface ProgressReader {
  /** Read more of the output. A line that has not ended yet is held until it
   *  does, so a progress line split across two reads is read once, whole. */
  feed(chunk: string): ProgressRead[];
  /** The output has ended: read what is held back. */
  flush(): ProgressRead[];
}

export function createProgressReader(): ProgressReader {
  let held = "";
  return {
    feed(chunk) {
      const lines = (held + chunk).split("\n");
      held = lines.pop() ?? "";
      return lines.flatMap(readLine);
    },
    flush() {
      const last = held;
      held = "";
      return readLine(last);
    },
  };
}

/** One progress line as the script prints it (for tests and stand-ins). */
export function formatProgressLine(line: ProgressLine): string {
  const body =
    line.type === "step"
      ? { type: "step", ...line.step }
      : line.type === "end"
        ? line
        : { type: "started" };
  return `${PROGRESS_PREFIX}${JSON.stringify(body)}`;
}

/**
 * The PowerShell that reports steps. Lines are printed only when the script runs
 * under the app ($BootibleProgress, set by the runner that captures its output);
 * at first sign-in, where the window is on screen, nothing extra is printed.
 *
 * - Write-BootibleStep prints one step line (Write-BootibleLine: the JSON in
 *   ASCII, so no code page on the way can break it).
 * - Write-BootibleProblem logs a command that didn't work and remembers the
 *   first one, with the command before it, for the step it is in.
 * - Complete-BootibleStep ends a step: failed with that problem, else done.
 *
 * Needs Write-Bootible to set $script:BootibleLastLine, so a problem can name
 * the command it came from.
 */
export function generateStepReporting(): string {
  return `$script:BootibleStepProblem = $null
function Write-BootibleLine($o) {
  # ASCII only (\\uXXXX for the rest), so no code page on the way can break the JSON.
  $json = [regex]::Replace(($o | ConvertTo-Json -Compress), '[^\\x00-\\x7F]', { param($c) '\\u{0:x4}' -f [int][char]$c.Value })
  Write-Host (${psQuote(PROGRESS_PREFIX)} + $json)
}
function Write-BootibleStep([string]$Id, [string]$Label, [string]$Status, [string]$Detail) {
  if (-not $BootibleProgress) { return }
  $o = [ordered]@{ type = 'step'; id = $Id; label = $Label; status = $Status }
  if ($Detail) { $o.detail = $Detail }
  Write-BootibleLine $o
}
function Write-BootibleProblem($m) {
  if (-not $script:BootibleStepProblem) { $script:BootibleStepProblem = ("$script:BootibleLastLine" + "\`n" + "$m".Trim()).Trim() }
  Write-Bootible $m
}
function Start-BootibleStep([string]$Id, [string]$Label) {
  $script:BootibleStepProblem = $null
  Write-BootibleStep $Id $Label 'running'
}
function Complete-BootibleStep([string]$Id, [string]$Label, [string]$Note) {
  if ($script:BootibleStepProblem) { Write-BootibleStep $Id $Label 'failed' $script:BootibleStepProblem }
  else { Write-BootibleStep $Id $Label 'ok' $Note }
  $script:BootibleStepProblem = $null
}
function Write-BootibleEnd([string]$Status, [string]$Detail) {
  if (-not $BootibleProgress) { return }
  $o = [ordered]@{ type = 'end'; status = $Status }
  if ($Detail) { $o.detail = $Detail }
  Write-BootibleLine $o
}`;
}

/** One step of a generated script, as PowerShell: report it running, run its
 *  body, then report how it went. */
export function psStepBlock(id: string, label: string, body: string, note = ""): string {
  const end = note
    ? `Complete-BootibleStep ${psQuote(id)} ${psQuote(label)} ${note}`
    : `Complete-BootibleStep ${psQuote(id)} ${psQuote(label)}`;
  return `Start-BootibleStep ${psQuote(id)} ${psQuote(label)}\n${body}\n${end}`;
}

/** A step settled before the script runs (skipped, or failed while it was
 *  being built), as PowerShell. */
export function psSettledStep(
  id: string,
  label: string,
  status: "skipped" | "failed",
  detail?: string,
): string {
  return `Write-BootibleStep ${psQuote(id)} ${psQuote(label)} '${status}'${detail ? ` ${psQuote(detail)}` : ""}`;
}
