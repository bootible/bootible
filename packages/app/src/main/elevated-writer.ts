/**
 * Runs a media writer elevated and watches it to the end: a PowerShell script
 * behind UAC on Windows, mac-writer-runner.js behind the password prompt on a
 * Mac (mac-launcher.ts). The glue between
 * the real world (a launcher process, a progress file, the clock) and the pure
 * state machine in writer-monitor.ts, shared by the Windows-install writer
 * (usb.ts) and the SteamOS reimage writer (deck-usb.ts).
 *
 * How it knows what happened, given the elevated process can't be read or killed
 * from here:
 * - The launcher (`Start-Process -Verb RunAs -Wait`) is a normal child. It exits
 *   non-zero straight away if the admin prompt is declined, and otherwise only
 *   when the elevated runner has finished. So there is no time limit: the write
 *   is tailed until the writer reports a result or the launcher exits.
 * - Cancel is cooperative: a flag file the runner checks before it starts and the
 *   writer script checks at its safe points.
 * - Every run has its own files, so a late-approved prompt from a cancelled run
 *   (its flag file is left in place) or a second copy of the app can't collide.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type CancelWriteResult,
  CHANNELS,
  type UsbProgress,
  type UsbWriterKind,
} from "@bootible/core";
import { app, type WebContents } from "electron";
import type { ErrorContext } from "./errors";
import type { JobHandle, JobKind } from "./jobs";
import { osascriptArgs, runnerCommand } from "./mac-launcher";
import type { MacWriterJob } from "./mac-writer-job";
import { serializeRunRecord } from "./run-record";
import {
  buildLauncherCommand,
  buildRunnerScript,
  createWriterMonitor,
  psQuote,
} from "./writer-monitor";

export interface ElevatedRun {
  cancel(): Promise<CancelWriteResult>;
}

export interface ElevatedWriterOptions {
  sender: WebContents;
  writer: UsbWriterKind;
  context: ErrorContext;
  /** The percentage at which the script starts erasing the drive. */
  eraseFromPct: number;
  /** Windows: the writer invocation, already PowerShell-quoted, without
   *  -ProgressFile or -CancelFile (both are added here). */
  call?: string;
  /** macOS and Linux: what the writer is to write. Given instead of `call`. */
  mac?: Pick<MacWriterJob, "disk" | "diskseq" | "plan" | "image" | "windows">;
  /** Which system runs `mac`: the Mac's runner behind its password prompt, or
   *  the Linux runner, which asks for the password itself. A Mac unless given. */
  unix?: "mac" | "linux";
  job: JobHandle;
  /** For the note that lets a later launch find this write still running. */
  kind: JobKind;
  label: string;
  disk: { number: number; name: string; sizeGb: number };
  /** Files and folders to delete once the write has ended, such as the staged
   *  bundle (it holds the account password and the Wi-Fi key). */
  cleanup?: string[];
}

/** Where the notes of running writes live (see run-record.ts). Not Temp: a
 *  cleanup there must not hide a write that is still running. */
export const runsDir = (): string => join(app.getPath("userData"), "runs");

/** Send one progress event to the renderer, if its window is still there. */
export function sendProgress(sender: WebContents, event: UsbProgress): void {
  if (!sender.isDestroyed()) sender.send(CHANNELS.usbProgress, event);
}

// The running media write's cancel, for the usb:cancel channel. One at a time:
// the job registry refuses a second disk job.
let active: { job: JobHandle; cancel: () => Promise<CancelWriteResult> } | null = null;

/** Make a running write cancellable from the renderer until its job ends. */
export function registerWriteCancel(
  job: JobHandle,
  cancel: () => Promise<CancelWriteResult>,
): void {
  active = { job, cancel };
}

// The file that tells a waiting writer to go on, for the usb:continue channel.
let waitingOn: string | null = null;

/** A writer waits for the person (its go file), or no longer does (null). */
export function setWaitingOn(goFile: string | null): void {
  waitingOn = goFile;
}

/** The person has read why the password is needed: let the writer ask for it. */
export async function continueActiveWrite(): Promise<void> {
  const goFile = waitingOn;
  if (!goFile) return;
  await writeFile(goFile, "");
  // A second press must not leave a file for nobody.
  waitingOn = null;
}

/** Ask the running media write to stop. */
export async function cancelActiveWrite(): Promise<CancelWriteResult> {
  if (!active || active.job.ended) return { ok: false, message: "Nothing is being written." };
  return active.cancel();
}

/** The system notification for a writer that waits for the password. */
export const NEEDS_PASSWORD = "It is ready to write. Open bootible to give your password.";

const POLL_MS = 500;
/** After the launcher exits, give the last progress line time to land on disk. */
const SETTLE_MS = 750;

/** The macOS and Linux writers' scripts, built beside the main process (electron.vite.config.ts). */
const macRunnerScript = (): string => join(__dirname, "mac-writer-runner.js");
const linuxRunnerScript = (): string => join(__dirname, "linux-writer-runner.js");

export async function runElevatedWriter(o: ElevatedWriterOptions): Promise<ElevatedRun> {
  const id = randomBytes(6).toString("hex");
  const base = join(app.getPath("temp"), `bootible-run-${id}`);
  const progressFile = `${base}.ndjson`;
  const cancelFile = `${base}.cancel`;
  const lockFile = `${base}.lock`;
  const goFile = o.unix === "linux" ? `${base}.go` : undefined;
  // Windows runs a generated script; a Mac runs the bundled runner on a job file.
  const runnerPath = o.mac ? `${base}.job.json` : `${base}.ps1`;
  const recordPath = join(runsDir(), `${id}.json`);

  await writeFile(progressFile, "");
  let launcher: { cmd: string; args: string[]; env?: NodeJS.ProcessEnv };
  if (o.mac) {
    const job: MacWriterJob = {
      ...o.mac,
      ownerUid: process.getuid?.() ?? 0,
      ownerGid: process.getgid?.() ?? 0,
      progressFile,
      cancelFile,
      goFile,
      lockFile,
      eraseFromPct: o.eraseFromPct,
    };
    // Only this user can read it: the plan holds the account password and the Wi-Fi key.
    await writeFile(runnerPath, JSON.stringify(job), { mode: 0o600 });
    // Linux runs its runner as the person, in Node mode; it asks for the password
    // itself, for the one script that writes the disk (linux-disk-writer.ts).
    launcher =
      o.unix === "linux"
        ? {
            cmd: process.execPath,
            args: [linuxRunnerScript(), runnerPath],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          }
        : {
            cmd: "osascript",
            args: osascriptArgs(runnerCommand(process.execPath, macRunnerScript(), runnerPath)),
          };
  } else {
    if (!o.call) throw new Error("The Windows writer was started without its command.");
    const runner = buildRunnerScript({
      call: `${o.call} -ProgressFile ${psQuote(progressFile)}`,
      progressFile,
      cancelFile,
      lockFile,
    });
    // BOM so Windows PowerShell 5.1 reads the file as UTF-8 (paths can be non-ASCII).
    await writeFile(runnerPath, `\uFEFF${runner}`, "utf8");
    launcher = {
      cmd: "powershell",
      args: ["-NoProfile", "-NonInteractive", "-Command", buildLauncherCommand(runnerPath)],
    };
  }
  // Left in place if the app closes before the write ends; removed when it ends.
  await mkdir(runsDir(), { recursive: true });
  await writeFile(
    recordPath,
    serializeRunRecord({
      writer: o.writer,
      kind: o.kind,
      context: o.context === "deck-write" ? "deck-write" : "usb-write",
      label: o.label,
      disk: o.disk,
      eraseFromPct: o.eraseFromPct,
      progressFile,
      cancelFile,
      goFile,
      lockFile,
      runnerPath,
    }),
  );

  let timer: NodeJS.Timeout | undefined;
  let child: ChildProcess | undefined;

  const monitor = createWriterMonitor({
    writer: o.writer,
    context: o.context,
    host: o.mac ? (o.unix ?? "mac") : "windows",
    eraseFromPct: o.eraseFromPct,
    now: Date.now,
    emit: (event) => sendProgress(o.sender, event),
    onProgress: (pct) => o.job.progress(pct),
    onWaiting: () => {
      setWaitingOn(goFile ?? null);
      o.job.attention(NEEDS_PASSWORD);
    },
    onEnd: (outcome, message) => {
      if (timer) clearInterval(timer);
      setWaitingOn(null);
      // The record goes before the job is reported ended: the window may close and
      // the app quit at once, and the record should not outlive the write.
      try {
        rmSync(recordPath, { force: true });
      } catch {
        // The next launch finds its lock free and removes it.
      }
      o.job.end(outcome, message);
      // Keep the cancel flag of a run that never started: if its admin prompt is
      // still open and gets a Yes later, the runner must find the flag and stop.
      const leftovers = monitor.started
        ? [runnerPath, progressFile, lockFile, cancelFile]
        : [runnerPath, progressFile];
      if (goFile) leftovers.push(goFile);
      for (const file of leftovers) void rm(file, { force: true }).catch(() => {});
      for (const path of o.cleanup ?? []) {
        void rm(path, { recursive: true, force: true }).catch(() => {});
      }
    },
  });

  let offset = 0;
  let reading = false;
  const poll = async (): Promise<void> => {
    if (reading) return;
    reading = true;
    try {
      const content = await readFile(progressFile, "utf8");
      if (content.length > offset) {
        const fresh = content.slice(offset);
        offset = content.length;
        monitor.feed(fresh);
      }
    } catch {
      // The file is briefly locked while the writer appends; read it next time.
    } finally {
      reading = false;
    }
    monitor.tick();
  };

  let stderr = "";
  child = spawn(launcher.cmd, launcher.args, {
    ...(launcher.env ? { env: launcher.env } : {}),
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    if (stderr.length < 8000) stderr += chunk.toString("utf8");
  });
  const finish = (code: number | null, extra = ""): void => {
    setTimeout(() => {
      void poll().then(() => monitor.launcherExited(code, stderr + extra));
    }, SETTLE_MS);
  };
  child.once("error", (error) => finish(1, error.message));
  child.once("exit", (code) => finish(code));

  timer = setInterval(() => void poll(), POLL_MS);

  return {
    async cancel() {
      if (monitor.ended) return monitor.requestCancel();
      // Flag first: whatever happens next, the runner and the script will see it.
      await writeFile(cancelFile, "");
      const wasStarted = monitor.started;
      const result = monitor.requestCancel();
      // Still at the admin prompt: stop waiting on it. (If the prompt is answered
      // Yes afterwards, the runner finds the flag and exits without writing.)
      if (!wasStarted) child?.kill();
      return result;
    },
  };
}
