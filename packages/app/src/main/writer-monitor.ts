/**
 * The pure half of the elevated-writer lifecycle: the generated runner script and
 * the state machine that turns "lines in a progress file + the launcher exiting +
 * time passing + the user pressing Cancel" into the events the renderer shows.
 * No Electron or fs here, so every branch runs under vitest; elevated-writer.ts
 * feeds it from the real file, child process and clock.
 */
import {
  type CancelWriteResult,
  type MediaPlan,
  SETUP_STICK_PARTITION,
  type UsbProgress,
  type UsbWriterKind,
} from "@bootible/core";
import {
  type ErrorContext,
  explain,
  type HostOs,
  LINUX_PASSWORD_DECLINED,
  MAC_PASSWORD_DECLINED,
  UAC_DECLINED,
} from "./errors";
import type { JobOutcome } from "./jobs";

/** What a writer script throws when it sees the cancel flag (see resources/*.ps1). */
export const CANCEL_SENTINEL = "BOOTIBLE_CANCELLED";

/** What the Mac and Linux writers throw when a cancel stops the write itself. */
export class WriteCancelled extends Error {
  constructor(readonly erased: boolean) {
    super(CANCEL_SENTINEL);
  }
}
/** How long to wait for the first progress line before nudging about the prompt. */
export const PROMPT_WAIT_MS = 45_000;
/** How long with no progress line before saying the write looks stalled. */
export const STALL_MS = 10 * 60_000;

/** Single-quote a value for embedding in a PowerShell script literal. */
export function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * The script the elevated PowerShell runs. Values are baked in (PowerShell-quoted)
 * because `Start-Process -Verb RunAs -ArgumentList` flattens arguments and drops
 * quoting; the only thing that crosses the elevation boundary is this file's path.
 *
 * It honours the cancel flag before doing anything (so a prompt answered after
 * the user cancelled writes nothing), reports that it started (so the app knows
 * permission was granted), and reports any failure to the progress file.
 */
export function buildRunnerScript(o: {
  /** The writer invocation, already quoted: `'C:\..\prepare-usb.ps1' -DiskNumber 3 …`. */
  call: string;
  progressFile: string;
  cancelFile: string;
  /** Held open for as long as this script lives, so a copy of the app opened
   *  later can tell that the write is still running (see earlier-write.ts). */
  lockFile: string;
}): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$progressFile = ${psQuote(o.progressFile)}`,
    `$cancelFile = ${psQuote(o.cancelFile)}`,
    `$lockFile = ${psQuote(o.lockFile)}`,
    "function Write-RunnerLine([int]$Pct, [string]$Message, [string]$Status) {",
    "  $line = @{ pct = $Pct; message = $Message; status = $Status } | ConvertTo-Json -Compress",
    "  [System.IO.File]::AppendAllText($progressFile, $line + [Environment]::NewLine)",
    "}",
    "if (Test-Path -LiteralPath $cancelFile) {",
    "  Write-RunnerLine 0 'Cancelled before anything was written.' 'cancelled'",
    "  exit 0",
    "}",
    "$lock = $null",
    "try { $lock = [System.IO.File]::Open($lockFile, 'OpenOrCreate', 'ReadWrite', 'None') } catch { }",
    "Write-RunnerLine 1 'Permission granted. Starting' 'running'",
    "try {",
    `  & ${o.call} -CancelFile $cancelFile`,
    "} catch {",
    `  if ($_.Exception.Message -ne ${psQuote(CANCEL_SENTINEL)}) {`,
    "    Write-RunnerLine 0 $_.Exception.Message 'error'",
    "  }",
    "}",
    "if ($lock) { $lock.Dispose() }",
  ].join("\r\n");
}

/** The launcher command: start the runner elevated (one UAC prompt), hidden, and
 *  WAIT for it, so the launcher's own exit tells the app the writer has finished
 *  (or, with a non-zero exit and no progress line, that the prompt was declined). */
export function buildLauncherCommand(runnerPath: string): string {
  // The path sits inside a single-quoted PowerShell string: double any quote in it
  // (a Windows user name can contain one).
  const path = runnerPath.replace(/'/g, "''");
  return `Start-Process -FilePath 'powershell' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File "${path}"'`;
}

/** The exit code the format launcher uses for "the admin prompt was declined"
 *  (Windows' own ERROR_CANCELLED). */
export const FORMAT_DECLINED_EXIT = 1223;

/** The Windows name for each file system a media plan can name. */
export const FORMAT_VOLUME_FS: Readonly<Record<MediaPlan["partition"]["filesystem"], string>> = {
  fat32: "FAT32",
  exfat: "exFAT",
};

/** A drive this much smaller than its stick is rebuilt, not just reformatted. */
const SHORT_DRIVE_GAP = "1GB";

/**
 * The elevated script that formats drive `d` (one A–Z letter) with the file
 * system and label of a media plan's partition (exFAT, BOOTIBLE for a setup stick).
 *
 * A stick bootible wrote Windows install media to keeps the 32 GB drive that
 * write made (FAT32 cannot be larger), and formatting a drive never changes its
 * size. So when the drive is the only one on a USB stick and is well short of the
 * stick, it is removed and made again at full size. Anything else (a stick with
 * several drives, a disk that is not USB, a stick with no partition table) is
 * formatted where it is, as before.
 *
 * The new drive is formatted before it gets its letter, so Windows never offers
 * to format an empty drive. If the letter cannot be given back, Windows picks one
 * and the script fails, so the app does not go on to copy files to a letter that
 * is no longer this stick.
 *
 * No double quotes: the script travels as one Start-Process argument, which
 * PowerShell does not quote.
 */
export function buildFormatScript(
  d: string,
  partition: MediaPlan["partition"] = SETUP_STICK_PARTITION,
): string {
  const format = `-FileSystem ${FORMAT_VOLUME_FS[partition.filesystem]} -NewFileSystemLabel ${partition.label} -Confirm:$false`;
  return [
    "$ErrorActionPreference = 'Stop';",
    `$p = Get-Partition -DriveLetter ${d} -ErrorAction SilentlyContinue;`,
    "$k = if ($p) { Get-Disk -Number $p.DiskNumber -ErrorAction SilentlyContinue };",
    // @() goes round the whole `if`: assigning from an `if` unwraps a one-item
    // array, and Windows PowerShell 5.1 gives a lone partition no Count.
    "$own = @(if ($k) { Get-Partition -DiskNumber $k.Number | Where-Object { $_.Type -ne 'Reserved' } });",
    `if ($k -and $k.BusType -eq 'USB' -and $own.Count -eq 1 -and ($k.Size - $p.Size) -gt ${SHORT_DRIVE_GAP}) {`,
    "Remove-Partition -DiskNumber $k.Number -PartitionNumber $p.PartitionNumber -Confirm:$false;",
    "$n = New-Partition -DiskNumber $k.Number -UseMaximumSize;",
    `$n | Format-Volume ${format} | Out-Null;`,
    `try { $n | Set-Partition -NewDriveLetter ${d} } catch { $n | Add-PartitionAccessPath -AssignDriveLetter; throw }`,
    `} else { Format-Volume -DriveLetter ${d} ${format} }`,
  ].join(" ");
}

/**
 * The (non-elevated) PowerShell command that quick-formats a drive to exFAT by
 * starting an elevated PowerShell (one UAC prompt) and waiting for it. Returns
 * null unless the input holds a drive letter.
 *
 * It exits FORMAT_DECLINED_EXIT when the prompt is declined, and otherwise passes
 * on the elevated PowerShell's own exit code, so a format that failed is reported
 * as failed instead of looking like a success.
 */
export function buildFormatLauncher(
  driveLetter: string,
  partition: MediaPlan["partition"] = SETUP_STICK_PARTITION,
): string | null {
  // Reduce to a single A–Z letter: stripping only the colon and backslash would
  // let "C; <cmd>" through, and ';' starts a second statement in the elevated command.
  const d = (driveLetter.replace(/[^A-Za-z]/g, "")[0] ?? "").toUpperCase();
  if (!d) return null;
  const inner = buildFormatScript(d, partition);
  return [
    "$ErrorActionPreference = 'Stop';",
    `try { $p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @('-NoProfile','-Command',${psQuote(inner)}) }`,
    `catch { [Console]::Error.WriteLine($_.Exception.Message); exit ${FORMAT_DECLINED_EXIT} };`,
    "if ($p -and $p.ExitCode) { exit $p.ExitCode }",
  ].join(" ");
}

const STATUSES = new Set(["running", "waiting", "done", "error", "cancelled"]);

interface RawLine {
  pct: number;
  message: string;
  status: "running" | "waiting" | "done" | "error" | "cancelled";
}

/** Split a chunk of the NDJSON progress file into complete events, returning the
 *  unfinished tail (a line still being written) to prepend to the next chunk. */
export function parseProgressChunk(text: string): { events: RawLine[]; rest: string } {
  const parts = text.split(/\r?\n/);
  const rest = parts.pop() ?? "";
  const events: RawLine[] = [];
  for (const part of parts) {
    const trimmed = part.replace(/^\uFEFF/, "").trim();
    if (!trimmed) continue;
    try {
      const v = JSON.parse(trimmed) as Partial<RawLine>;
      if (
        typeof v.pct === "number" &&
        typeof v.message === "string" &&
        typeof v.status === "string" &&
        STATUSES.has(v.status)
      ) {
        events.push({ pct: v.pct, message: v.message, status: v.status });
      }
    } catch {
      // Not JSON: skip the line.
    }
  }
  return { events, rest };
}

export interface WriterMonitorOptions {
  writer: UsbWriterKind;
  /** Picks the error copy. */
  context: ErrorContext;
  /** Which system's permission prompt the user is answering. Windows by default. */
  host?: WriterHost;
  /** The percentage at which the writer starts erasing the drive. */
  eraseFromPct: number;
  now(): number;
  emit(event: UsbProgress): void;
  /** Called once, when the write is over. */
  onEnd(outcome: JobOutcome, message: string): void;
  onProgress?(pct: number): void;
  /** Called when the writer waits for the person to go on (see UsbProgress). */
  onWaiting?(): void;
  promptWaitMs?: number;
  stallMs?: number;
}

export interface WriterMonitor {
  /** New text read from the progress file. */
  feed(chunk: string): void;
  /** Time passed; may emit a "stalled" event. */
  tick(): void;
  /** The launcher process exited (after a final feed). Ends the write if the
   *  writer never reported a result. */
  launcherExited(code: number | null, stderr: string): void;
  /** The user asked to cancel. The caller must already have written the flag. */
  requestCancel(): CancelWriteResult;
  /** True once the elevated runner has written at least one line. */
  readonly started: boolean;
  readonly ended: boolean;
}

/** The system the writer runs on: Windows asks with UAC, macOS asks for a password. */
export type WriterHost = HostOs;

/** The words that name the permission prompt, per host. */
const PROMPT_COPY: Record<
  WriterHost,
  { waiting: string; declined: string; noStart: string; stillOpen: string }
> = {
  windows: {
    waiting:
      "Still waiting for Windows permission. Look for a flashing shield on the taskbar and choose Yes.",
    declined: UAC_DECLINED,
    noStart:
      "The USB writer couldn't start, so nothing was written. Press Write again. If it keeps happening, check that your antivirus isn't blocking PowerShell.",
    stillOpen: "If a Windows permission prompt is still open, choose No.",
  },
  mac: {
    waiting: "Still waiting for your Mac's password. Enter it in the macOS prompt and choose OK.",
    declined: MAC_PASSWORD_DECLINED,
    noStart: "The USB writer couldn't start, so nothing was written. Press Write again.",
    stillOpen: "If the macOS password prompt is still open, choose Cancel.",
  },
  // The Linux runner starts at once and asks for the password itself, just before
  // it writes, so these show only if the runner can't start.
  linux: {
    waiting: "Still waiting for the USB writer to start.",
    declined: LINUX_PASSWORD_DECLINED,
    noStart: "The USB writer couldn't start, so nothing was written. Press Write again.",
    stillOpen: "If a password prompt is still open, close it.",
  },
};

/** The Windows writer finishes splitting or unpacking an image before it stops. */
const STOPPING: Record<WriterHost, string> = {
  windows: "Stopping. This can take a few minutes.",
  mac: "Stopping. This can take a minute.",
  linux: "Stopping. This can take a minute.",
};
const STOP_BEFORE_ERASE = "Nothing on the USB drive has been changed yet.";
const STOP_AFTER_ERASE =
  "The USB drive has already been erased, so it won't be usable until you write it again.";

export function createWriterMonitor(o: WriterMonitorOptions): WriterMonitor {
  const promptWaitMs = o.promptWaitMs ?? PROMPT_WAIT_MS;
  const copy = PROMPT_COPY[o.host ?? "windows"];
  const stallMs = o.stallMs ?? STALL_MS;
  let rest = "";
  let started = false;
  let ended = false;
  let cancelling = false;
  let lastPct = 0;
  let lastActivity = o.now();
  let nagged = false;
  let waiting = false;

  const emit = (event: Omit<UsbProgress, "writer">): void => o.emit({ ...event, writer: o.writer });
  const end = (outcome: JobOutcome, event: Omit<UsbProgress, "writer">): void => {
    if (ended) return;
    ended = true;
    emit(event);
    o.onEnd(outcome, event.message);
  };
  const stopMessage = (): string => {
    const stopping = STOPPING[o.host ?? "windows"];
    if (lastPct >= o.eraseFromPct) return `${stopping} ${STOP_AFTER_ERASE}`;
    // The Linux writer asks for the password part-way, so its prompt can be open now.
    const prompt = o.host === "linux" ? ` ${copy.stillOpen}` : "";
    return `${stopping} ${STOP_BEFORE_ERASE}${prompt}`;
  };

  return {
    get started() {
      return started;
    },
    get ended() {
      return ended;
    },
    feed(chunk) {
      if (ended || !chunk) return;
      const parsed = parseProgressChunk(rest + chunk);
      rest = parsed.rest;
      for (const line of parsed.events) {
        if (ended) return;
        started = true;
        nagged = false;
        lastActivity = o.now();
        waiting = line.status === "waiting";
        if (line.status === "running" || line.status === "waiting") {
          lastPct = Math.max(lastPct, line.pct);
          o.onProgress?.(lastPct);
          emit(
            cancelling
              ? { pct: lastPct, message: stopMessage(), status: "cancelling" }
              : { pct: lastPct, message: line.message, status: line.status },
          );
          if (waiting && !cancelling) o.onWaiting?.();
        } else if (line.status === "done") {
          o.onProgress?.(100);
          end("done", { pct: 100, message: line.message, status: "done" });
        } else if (line.status === "cancelled") {
          end("cancelled", { pct: lastPct, message: line.message, status: "cancelled" });
        } else {
          const raw = line.message.replace(/^Failed: /, "");
          end("failed", {
            pct: lastPct,
            status: "error",
            ...explain(o.context, raw, o.host ?? "windows"),
          });
        }
      }
    },
    tick() {
      // Waiting for the person is not a write that has stalled.
      if (ended || cancelling || nagged || waiting) return;
      const idle = o.now() - lastActivity;
      if (!started && idle >= promptWaitMs) {
        nagged = true;
        emit({
          pct: lastPct,
          status: "stalled",
          message: copy.waiting,
        });
      } else if (started && idle >= stallMs) {
        nagged = true;
        emit({
          pct: lastPct,
          status: "stalled",
          message: `No progress for ${Math.round(idle / 60_000)} minutes. It is still running: copying to a slow USB drive can take a long time. Keep waiting, or cancel.`,
        });
      }
    },
    launcherExited(code, stderr) {
      if (ended) return;
      const detail = stderr.trim() || undefined;
      if (cancelling) {
        end("cancelled", { pct: lastPct, status: "cancelled", message: "Stopped." });
      } else if (!started && code !== 0) {
        end("failed", { pct: 0, status: "error", message: copy.declined, detail });
      } else if (!started) {
        end("failed", {
          pct: 0,
          status: "error",
          message: copy.noStart,
          detail,
        });
      } else {
        end("failed", {
          pct: lastPct,
          status: "error",
          message:
            "The USB writer stopped before it finished. The drive may be half-written: press Write again to redo it.",
          detail,
        });
      }
    },
    requestCancel() {
      if (ended) return { ok: false, message: "Nothing is being written." };
      if (!started) {
        const message = `Cancelled. Nothing was written. ${copy.stillOpen}`;
        end("cancelled", { pct: 0, status: "cancelled", message });
        return { ok: true, message };
      }
      cancelling = true;
      const message = stopMessage();
      emit({ pct: lastPct, status: "cancelling", message });
      return { ok: true, message };
    },
  };
}
