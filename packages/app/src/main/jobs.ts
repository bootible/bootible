/**
 * The job registry: every long operation (a USB write, a Deck reimage, an Android
 * apply, a winget install) registers here for as long as it runs. One list answers
 * "is anything running, and what?" for the close guard, the second-write refusal,
 * the sleep blocker, the taskbar progress bar and the finished notification.
 *
 * Pure bookkeeping with no Electron imports, so it runs under vitest. job-shell.ts
 * subscribes and drives the window.
 */

export type JobKind =
  | "usb-write"
  | "deck-provision"
  | "deck-reimage"
  | "usb-format"
  | "android-apply"
  | "device-apply"
  | "host-install";

export type JobOutcome = "done" | "failed" | "cancelled";

/** Kinds that erase or write a USB drive. Only one may run at a time. */
const DISK_KINDS: ReadonlySet<JobKind> = new Set([
  "usb-write",
  "deck-provision",
  "deck-reimage",
  "usb-format",
]);

export interface JobSpec {
  kind: JobKind;
  /** What is running, for people: "Writing the USB drive (SanDisk 32 GB)". */
  label: string;
  /** Ask the job to stop. Absent when it can't be stopped from here. */
  cancel?: () => unknown;
  /** What quitting now does to this job, shown in the close dialog. */
  quitNote?: string;
  /** Show a system notification when it finishes with the window unfocused. */
  notify?: boolean;
}

export interface Job extends JobSpec {
  id: number;
  /** 0–100, or undefined while the job has no measurable progress. */
  pct?: number;
}

export interface JobHandle {
  readonly id: number;
  /** Report progress (0–100). */
  progress(pct: number): void;
  /** The job waits for the person. `message` says what for. */
  attention(message: string): void;
  /** Rename the job once more is known (which drive, which device). */
  relabel(label: string): void;
  /** Finish the job. Safe to call more than once; only the first counts. */
  end(outcome: JobOutcome, summary?: string): void;
  readonly ended: boolean;
}

export type JobEvent =
  | { type: "started"; job: Job }
  | { type: "progress"; job: Job }
  | { type: "attention"; job: Job; message: string }
  | { type: "ended"; job: Job; outcome: JobOutcome; summary?: string };

export type BeginResult = { ok: true; job: JobHandle } | { ok: false; reason: string };

export interface JobRegistry {
  /** Register a job, or refuse it when a disk job is already running. */
  begin(spec: JobSpec): BeginResult;
  active(): Job[];
  /** The running disk job, if any. */
  activeDiskJob(): Job | undefined;
  /** Ask every running job that can be stopped to stop; resolves once each has
   *  been asked (a job still leaves the list only when it ends itself). */
  cancelAll(): Promise<void>;
  subscribe(listener: (event: JobEvent, active: Job[]) => void): () => void;
}

/** Why a second disk job is refused, naming the one already running. */
export function busyReason(running: Pick<Job, "label">): string {
  return `${running.label} is still running. Wait for it to finish, or cancel it, before starting another.`;
}

/** The lines of the "still working" close dialog: what runs, and what quitting does. */
export function describeActiveJobs(jobs: Pick<Job, "label" | "quitNote" | "pct">[]): string {
  return jobs
    .map((j) => {
      const pct = typeof j.pct === "number" ? ` (${Math.round(j.pct)}%)` : "";
      return `• ${j.label}${pct}${j.quitNote ? `\n   ${j.quitNote}` : ""}`;
    })
    .join("\n");
}

/** The taskbar value for the running jobs: the first job with a known percentage
 *  (0–1), "indeterminate" when jobs run but none can say how far along, or null
 *  when nothing runs. */
export function taskbarProgress(jobs: Pick<Job, "pct">[]): number | "indeterminate" | null {
  if (jobs.length === 0) return null;
  const known = jobs.find((j) => typeof j.pct === "number");
  if (!known || typeof known.pct !== "number") return "indeterminate";
  return Math.min(1, Math.max(0, known.pct / 100));
}

/** The system notification for a finished job, or null when none is due (a
 *  cancel is the user's own doing). A failure carries the mapped message; a
 *  success points back to the app, where the next steps are. */
export function notificationText(
  job: Pick<Job, "label">,
  outcome: JobOutcome,
  summary?: string,
): { title: string; body: string } | null {
  if (outcome === "cancelled") return null;
  if (outcome === "failed") {
    return {
      title: "bootible needs you",
      body: `${job.label} failed. ${summary ?? "Open bootible to see what went wrong."}`,
    };
  }
  return {
    title: "bootible has finished",
    body: `${job.label} is done. Open bootible for the next step.`,
  };
}

/** Wait until nothing is running. Resolves true when the list is empty, or false
 *  when `ms` passes first. */
export function waitForIdle(
  registry: Pick<JobRegistry, "active" | "subscribe">,
  ms: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (registry.active().length === 0) {
      resolve(true);
      return;
    }
    let off = (): void => {};
    const timer = setTimeout(() => {
      off();
      resolve(false);
    }, ms);
    off = registry.subscribe((_event, active) => {
      if (active.length > 0) return;
      clearTimeout(timer);
      off();
      resolve(true);
    });
  });
}

export function createJobRegistry(): JobRegistry {
  const jobs = new Map<number, Job>();
  const listeners = new Set<(event: JobEvent, active: Job[]) => void>();
  let nextId = 1;

  const active = (): Job[] => [...jobs.values()].map((j) => ({ ...j }));
  const publish = (event: JobEvent): void => {
    const snapshot = active();
    for (const listener of listeners) listener(event, snapshot);
  };
  const activeDiskJob = (): Job | undefined => active().find((j) => DISK_KINDS.has(j.kind));

  return {
    begin(spec) {
      if (DISK_KINDS.has(spec.kind)) {
        const running = activeDiskJob();
        if (running) return { ok: false, reason: busyReason(running) };
      }
      const job: Job = { ...spec, id: nextId++ };
      jobs.set(job.id, job);
      publish({ type: "started", job: { ...job } });
      let ended = false;
      const handle: JobHandle = {
        id: job.id,
        get ended() {
          return ended;
        },
        progress(pct) {
          if (ended || !Number.isFinite(pct)) return;
          const clamped = Math.min(100, Math.max(0, pct));
          if (job.pct === clamped) return;
          job.pct = clamped;
          publish({ type: "progress", job: { ...job } });
        },
        attention(message) {
          if (!ended) publish({ type: "attention", job: { ...job }, message });
        },
        relabel(label) {
          if (ended || job.label === label) return;
          job.label = label;
          publish({ type: "progress", job: { ...job } });
        },
        end(outcome, summary) {
          if (ended) return;
          ended = true;
          jobs.delete(job.id);
          publish({ type: "ended", job: { ...job }, outcome, summary });
        },
      };
      return { ok: true, job: handle };
    },
    active,
    activeDiskJob,
    async cancelAll() {
      await Promise.allSettled([...jobs.values()].map(async (job) => job.cancel?.()));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The one registry the app uses. */
export const jobs = createJobRegistry();
