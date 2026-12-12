/**
 * The pure half of running a setup on this Windows: the runner script that runs
 * the generated setup elevated and keeps everything it prints, and the monitor
 * that turns that output (and the launcher exiting) into what the renderer shows
 * and how the run ended. No Electron or fs here, so every branch runs under
 * vitest; apply.ts feeds it from the real log file and launcher process.
 *
 * Why a log file and not a pipe: the setup runs elevated, behind the Windows
 * permission prompt, and an elevated process can't write to a pipe the app
 * opened. So the runner appends every line the setup prints (its log, an
 * installer's output, PowerShell's error text and the "##bootible" progress
 * lines) to one file, the app reads the file as it grows, and the file stays
 * afterwards as the full log for support.
 */
import {
  type ApplyDeviceResult,
  type ApplyProgress,
  createProgressReader,
  formatProgressLine,
  PROGRESS_PREFIX,
  type ProgressRead,
} from "@bootible/core";
import { psQuote } from "./writer-monitor";

/** Windows permission was refused (the launcher failed before the setup started). */
export const APPLY_DECLINED =
  "Windows permission was declined, so nothing was changed. Press Apply now and choose Yes.";
export const APPLY_NO_START =
  "The setup couldn't start, so nothing was changed. Press Apply now to try again. If it keeps happening, check that your antivirus isn't blocking PowerShell.";
export const APPLY_STOPPED =
  "The setup stopped before it finished. The steps marked Done went through. Press Apply now to run it again, or show the full log to see where it stopped.";

/**
 * The script the elevated PowerShell runs: it says it has started (so the app
 * knows permission was given), runs the setup with every output stream sent to
 * the log file, and reports a setup that stopped with an error. Paths are baked
 * in, PowerShell-quoted, because Start-Process -ArgumentList drops quoting; the
 * only thing that crosses the elevation boundary is this file's path.
 *
 * $BootibleProgress tells the setup to print its progress lines.
 */
export function buildApplyRunner(o: { bootstrapPath: string; logPath: string }): string {
  const started = formatProgressLine({ type: "started" });
  return [
    "$ErrorActionPreference = 'Continue'",
    "$BootibleProgress = $true",
    `$bootibleRunLog = ${psQuote(o.logPath)}`,
    "function Add-BootibleRunLog([string]$Text) {",
    "  [System.IO.File]::AppendAllText($bootibleRunLog, $Text + [Environment]::NewLine)",
    "}",
    `Add-BootibleRunLog ${psQuote(started)}`,
    "try {",
    `  & ${psQuote(o.bootstrapPath)} *>&1 | ForEach-Object { Add-BootibleRunLog ("$_") }`,
    "} catch {",
    "  $end = [ordered]@{ type = 'end'; status = 'failed'; detail = \"$_\" }",
    `  Add-BootibleRunLog (${psQuote(PROGRESS_PREFIX)} + ($end | ConvertTo-Json -Compress))`,
    "}",
  ].join("\r\n");
}

/** How many log lines the renderer is sent at once, at most. */
const LOG_BATCH = 200;

export interface ApplyMonitor {
  /** New text from the log file. */
  feed(text: string): void;
  /** The launcher exited (the elevated setup has ended, or never started).
   *  `code` is null when the launcher couldn't be started at all. */
  finish(code: number | null, stderr: string): ApplyDeviceResult;
  /** True once the runner has written its first line. */
  readonly started: boolean;
}

export function createApplyMonitor(o: {
  emit(event: ApplyProgress): void;
  logPath: string;
}): ApplyMonitor {
  const reader = createProgressReader();
  let started = false;
  let end: { status: "done" | "failed"; detail?: string } | null = null;

  const take = (reads: ProgressRead[]): void => {
    const lines: string[] = [];
    for (const read of reads) {
      if (read.kind === "log") {
        lines.push(read.text);
        continue;
      }
      const line = read.line;
      if (line.type === "started") {
        if (!started) o.emit({ type: "started" });
        started = true;
      } else if (line.type === "step") {
        started = true;
        o.emit({ type: "step", step: line.step });
      } else {
        end = line.detail ? { status: line.status, detail: line.detail } : { status: line.status };
      }
    }
    for (let i = 0; i < lines.length; i += LOG_BATCH) {
      o.emit({ type: "log", lines: lines.slice(i, i + LOG_BATCH) });
    }
  };

  return {
    get started() {
      return started;
    },
    feed(text) {
      take(reader.feed(text));
    },
    finish(code, stderr) {
      take(reader.flush());
      const logPath = o.logPath;
      if (end?.status === "done") return { status: "done", logPath };
      const raw = [end?.detail, stderr.trim()].filter(Boolean).join("\n") || undefined;
      const withDetail = (r: ApplyDeviceResult): ApplyDeviceResult =>
        raw ? { ...r, detail: raw } : r;
      if (end || started) {
        return withDetail({ status: "failed", message: APPLY_STOPPED, logPath });
      }
      // No exit code: the launcher itself couldn't be started.
      if (code !== null && code !== 0)
        return withDetail({ status: "declined", message: APPLY_DECLINED, logPath });
      return withDetail({ status: "failed", message: APPLY_NO_START, logPath });
    },
  };
}
