/**
 * A media write that was still running when the app was last closed. The elevated
 * writer carries on without the app, so at launch this looks for the note each
 * write leaves (run-record.ts) and, for one whose runner is still alive, puts it
 * back in the job registry: it is shown, it can be stopped, its drive cannot be
 * picked, and no second write can start beside it.
 *
 * "Still alive" is read from a lock file. On Windows the runner holds it open for
 * its whole life (writer-monitor.ts buildRunnerScript), and Windows frees it when
 * the process ends however it ends. macOS has no such lock, so the Mac runner
 * writes its process id into the file (mac-writer-job.ts) and the process is
 * looked for instead.
 */
import { open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CancelWriteResult, EarlierWrite, UsbDisk } from "@bootible/core";
import { NEEDS_PASSWORD, registerWriteCancel, runsDir, setWaitingOn } from "./elevated-writer";
import { hostOs } from "./errors";
import type { JobRegistry } from "./jobs";
import { hasResult, parseRunRecord, pidAlive, type RunRecord } from "./run-record";
import { createWriterMonitor } from "./writer-monitor";

const POLL_MS = 500;
/** After the runner ends, give its last progress line time to land on disk. */
const SETTLE_MS = 750;
const QUIT_NOTE =
  'It was started before bootible was last closed. "Stop and quit" stops it first. If the drive has already been erased, it won\'t be usable until you write it again.';
const BUSY = "A write started earlier is still using this drive.";

const TERMINAL: ReadonlySet<EarlierWrite["status"]> = new Set(["done", "error", "cancelled"]);

let current: { view: EarlierWrite; disk: RunRecord["disk"] } | null = null;

/** The write found at launch, with where it has got to. Null when there is none
 *  (or its result has been dismissed). */
export function earlierWrite(): EarlierWrite | null {
  return current ? { ...current.view } : null;
}

/** Forget a finished earlier write once the user has read its result. */
export function dismissEarlierWrite(): void {
  if (current && TERMINAL.has(current.view.status)) current = null;
}

/** Mark the drive an earlier write is still using, so it cannot be chosen. */
export function markBusy(disks: UsbDisk[]): UsbDisk[] {
  if (!current || TERMINAL.has(current.view.status)) return disks;
  const { number, name, sizeGb } = current.disk;
  return disks.map((d) =>
    d.number === number && d.name === name && d.sizeGb === sizeGb ? { ...d, busy: BUSY } : d,
  );
}

/** True while the writer behind this lock file is still running. */
export async function lockHeld(lockFile: string): Promise<boolean> {
  try {
    const pid = /^pid (\d+)/.exec(await readFile(lockFile, "utf8"))?.[1];
    if (pid) return pidAlive(Number(pid));
    const handle = await open(lockFile, "r+");
    await handle.close();
    return false;
  } catch (error) {
    // No file: the runner never got as far as taking the lock, or has cleaned up.
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

function removeRun(recordPath: string, record: RunRecord | null): void {
  const files = record
    ? [recordPath, record.progressFile, record.cancelFile, record.lockFile, record.runnerPath]
    : [recordPath];
  if (record?.goFile) files.push(record.goFile);
  for (const file of files) void rm(file, { force: true }).catch(() => {});
}

function attach(recordPath: string, record: RunRecord, registry: JobRegistry): void {
  let cancel: () => Promise<CancelWriteResult> = async () => ({ ok: false, message: "" });
  const begun = registry.begin({
    kind: record.kind,
    label: record.label,
    cancel: () => cancel(),
    quitNote: QUIT_NOTE,
    notify: true,
  });
  if (!begun.ok) return;
  const job = begun.job;
  current = {
    disk: record.disk,
    view: { label: record.label, pct: 0, status: "running", message: "Still running." },
  };
  const mine = current;

  let timer: NodeJS.Timeout | undefined;
  const monitor = createWriterMonitor({
    writer: record.writer,
    context: record.context,
    host: hostOs(),
    eraseFromPct: record.eraseFromPct,
    now: Date.now,
    emit: (event) => {
      mine.view = {
        label: record.label,
        pct: event.pct,
        status: event.status,
        message: event.message,
      };
    },
    onProgress: (pct) => job.progress(pct),
    onWaiting: () => {
      setWaitingOn(record.goFile ?? null);
      job.attention(NEEDS_PASSWORD);
    },
    onEnd: (outcome, message) => {
      if (timer) clearInterval(timer);
      setWaitingOn(null);
      job.end(outcome, message);
      removeRun(recordPath, record);
    },
  });

  cancel = async () => {
    if (monitor.ended) return monitor.requestCancel();
    await writeFile(record.cancelFile, "");
    return monitor.requestCancel();
  };
  registerWriteCancel(job, cancel);

  let offset = 0;
  const read = async (): Promise<void> => {
    try {
      const content = await readFile(record.progressFile, "utf8");
      if (content.length > offset) {
        const fresh = content.slice(offset);
        offset = content.length;
        monitor.feed(fresh);
      }
    } catch {
      // Briefly locked while the writer appends; read it next time.
    }
  };
  let busy = false;
  const poll = async (): Promise<void> => {
    if (busy || monitor.ended) return;
    busy = true;
    try {
      await read();
      monitor.tick();
      if (!monitor.ended && !(await lockHeld(record.lockFile))) {
        // The runner has gone. Read what it left, then call it over.
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
        await read();
        monitor.launcherExited(1, "");
      }
    } finally {
      busy = false;
    }
  };
  timer = setInterval(() => void poll(), POLL_MS);
  void poll();
}

/** Look for writes left running by an earlier copy of the app. Call once, before
 *  the first window opens. Never throws: a launch must not fail over this. */
export async function recoverEarlierWrites(registry: JobRegistry): Promise<void> {
  let names: string[];
  try {
    names = (await readdir(runsDir())).filter((n) => n.endsWith(".json"));
  } catch {
    return;
  }
  for (const name of names) {
    const recordPath = join(runsDir(), name);
    try {
      const record = parseRunRecord(await readFile(recordPath, "utf8"));
      if (!record) {
        removeRun(recordPath, null);
        continue;
      }
      const alive = await lockHeld(record.lockFile);
      const progress = await readFile(record.progressFile, "utf8").catch(() => "");
      if (!alive || hasResult(progress) || current) {
        // Over, or (it cannot happen: one disk job at a time) a second live one.
        if (!alive) removeRun(recordPath, record);
        continue;
      }
      attach(recordPath, record, registry);
    } catch {
      // An unreadable note is left for the next launch.
    }
  }
}
