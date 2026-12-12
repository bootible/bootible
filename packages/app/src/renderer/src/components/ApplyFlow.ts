import type { ApplyDeviceResult, ApplyProgress } from "@bootible/core";
import { el } from "../lib/dom";
import { icon, withIcon } from "../lib/icons";
import { CompletionPanel } from "./CompletionPanel";
import { ProgressPanel } from "./ProgressPanel";
import { StepList, type StepRow, stepEventRow } from "./StepList";

/** The calls the flow makes to main. */
export interface ApplyApi {
  /** Start the setup; resolves when it has ended. */
  apply(): Promise<ApplyDeviceResult>;
  /** Follow the setup's progress. Returns the unsubscribe. */
  onProgress(cb: (event: ApplyProgress) => void): () => void;
  /** Open a file (the log) in the system's own viewer. */
  openPath(path: string): Promise<string>;
}

export interface ApplyFlowOptions {
  /** The bridge to main, or undefined outside the app. */
  api(): ApplyApi | undefined;
  /** The primary button: "Apply now". */
  actionLabel: string;
  /** Why this can't run here, or "" when it can. Checked each time the screen
   *  opens; the button stays in place, disabled, with the reason. */
  unavailable?(): Promise<string>;
  /** What the device is called, for the closing words. */
  deviceName(): string;
  /** Said while Windows asks for permission (ui-ux standard §6.15). */
  waitingMessage(): string;
  /** A run started or ended, so a host can lock what must not change. */
  onRunningChange?(running: boolean): void;
}

export interface ApplyFlowHandle {
  root: HTMLElement;
  /** The screen was entered: check again whether this can run here. */
  enter(): Promise<void>;
  readonly running: boolean;
}

const NO_BRIDGE = "Applying only works inside the bootible app.";
const UNEXPECTED =
  "bootible lost track of the setup. It may still be running: show the full log to see how far it got.";
/** How many lines of the log the panel keeps on screen. The file keeps them all. */
const LOG_LINES = 500;
/** How long to wait, after the result, for the run's last events. */
const END_WAIT_MS = 2000;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/**
 * Apply a setup to the device the app is running on, watched from inside the
 * app. The run itself is hidden (no console window); this is what the person
 * sees instead:
 *
 * 1. the primary button, disabled in place with the reason when this isn't a
 *    handheld bootible can set up,
 * 2. the shared progress panel (step n of N), first saying that Windows asks
 *    for permission,
 * 3. the step list: waiting, running, done, skipped with the reason, or failed
 *    with the reason and the raw text behind "Show details",
 * 4. the full log, folded away, with a button that opens the log file,
 * 5. the shared completion panel, which says plainly when some steps failed.
 *
 * A step that couldn't be checked is a skip with a reason, never a failure:
 * that is the script's to report, and the list shows what it reports.
 */
export function ApplyFlow(o: ApplyFlowOptions): ApplyFlowHandle {
  const root = el("div", "apply-flow");

  const actions = el("div", "media-actions");
  const btn = el("button", "btn-primary", o.actionLabel);
  btn.type = "button";
  actions.append(btn);
  const reason = withIcon(el("p", "media-unavailable"), "info");
  const reasonText = el("span", "media-unavailable-text");
  reason.append(reasonText);
  reason.hidden = true;

  const outcome = el("div", "media-outcome");
  const panel = ProgressPanel({
    label: "Setting up this device",
    onRetry: () => void start(),
  });
  const steps = StepList("Setup steps");

  // The full log, folded away: on a handheld a console of text is unreadable,
  // but it is there for whoever needs it.
  const log = el("section", "apply-log");
  log.hidden = true;
  const logDetails = el("details", "apply-log-details");
  const logText = el("pre", "media-progress-raw apply-log-text");
  logText.tabIndex = 0;
  logText.setAttribute("aria-label", "The full log");
  logDetails.append(el("summary", "", "Show the full log"), logText);
  const openLog = withIcon(
    el("button", "btn-ghost apply-log-open", "Open the log file"),
    "external-link",
  );
  openLog.type = "button";
  openLog.hidden = true;
  log.append(logDetails, openLog);

  const complete = CompletionPanel();
  root.append(actions, reason, outcome, panel.root, steps.root, log, complete.root);

  let running = false;
  let unavailable = "";
  let logPath = "";
  let lines: string[] = [];

  const sync = (): void => {
    btn.disabled = running || unavailable !== "";
    reasonText.textContent = unavailable;
    reason.hidden = unavailable === "";
  };

  const setRunning = (next: boolean): void => {
    if (running === next) return;
    running = next;
    sync();
    o.onRunningChange?.(next);
  };

  const showLog = (path: string): void => {
    if (path) logPath = path;
    openLog.hidden = logPath === "";
    log.hidden = lines.length === 0 && logPath === "";
  };

  const addLines = (fresh: string[]): void => {
    lines = lines.concat(fresh);
    if (lines.length > LOG_LINES) lines = lines.slice(-LOG_LINES);
    logText.textContent = lines.join("\n");
    showLog("");
  };

  openLog.addEventListener("click", () => {
    if (logPath) void o.api()?.openPath(logPath);
  });

  /** How far through the list the run is, as the progress panel shows it. */
  const settledCount = (): number =>
    steps.count("ok") + steps.count("skipped") + steps.count("failed");

  const onProgress = (event: ApplyProgress): void => {
    switch (event.type) {
      case "plan":
        steps.set(event.steps.map((s): StepRow => ({ id: s.id, label: s.label, status: "todo" })));
        showLog(event.logPath);
        panel.update({ pct: 0, status: "running", message: o.waitingMessage() });
        return;
      case "started":
        panel.update({ pct: 0, status: "running", message: "Starting the setup…" });
        return;
      case "log":
        addLines(event.lines);
        return;
      case "end":
        return;
      case "step": {
        steps.update(stepEventRow(event.step));
        const total = Math.max(steps.size, 1);
        const done = settledCount();
        panel.update({
          pct: (done / total) * 100,
          status: "running",
          message:
            event.step.status === "running"
              ? `Step ${Math.min(done + 1, total)} of ${total}: ${event.step.label}`
              : `Step ${Math.min(done, total)} of ${total} finished`,
        });
        return;
      }
    }
  };

  /** The steps reported running and not settled yet, with their labels. */
  const runningIds = new Set<string>();
  const labels = new Map<string, string>();
  const track = (event: ApplyProgress): void => {
    if (event.type !== "step") return;
    labels.set(event.step.id, event.step.label);
    if (event.step.status === "running") runningIds.add(event.step.id);
    else runningIds.delete(event.step.id);
  };

  /** A run that stopped part-way: the step it was in did not finish, and the
   *  steps it never reached are left as they were (waiting). */
  const stopRunningRows = (): void => {
    for (const id of runningIds) {
      steps.update({
        id,
        label: labels.get(id) ?? id,
        status: "failed",
        reason: "The setup stopped during this step.",
      });
    }
  };

  const finish = (result: ApplyDeviceResult): void => {
    showLog(result.logPath ?? "");
    switch (result.status) {
      case "cancelled":
        panel.reset();
        return;
      case "blocked":
        panel.reset();
        outcome.replaceChildren(blockedBlock());
        return;
      case "busy":
      case "declined":
        panel.update({
          pct: 0,
          status: "error",
          message: result.message ?? NO_BRIDGE,
          detail: result.detail,
        });
        return;
      case "failed":
        stopRunningRows();
        panel.update({
          pct: 0,
          status: "error",
          message: result.message ?? UNEXPECTED,
          detail: result.detail,
        });
        return;
      case "done": {
        panel.reset();
        const failed = steps.count("failed");
        const skipped = steps.count("skipped");
        const ok = steps.count("ok");
        const device = o.deviceName();
        complete.show({
          title: failed
            ? `Setup finished, ${plural(failed, "step")} didn't work`
            : `Your ${device} is set up`,
          nextSteps: failed
            ? "The steps marked Failed didn't go through, and the rest carried on. Open a failed step to see why, or show the full log. Press Apply now to run the setup again."
            : `Restart your ${device} so every change takes effect. Restore points were taken before and after, so you can roll back.`,
          facts: [
            ["done", String(ok)],
            ["skipped", String(skipped)],
            ["failed", String(failed)],
          ],
          tone: failed ? "attention" : "success",
        });
        return;
      }
    }
  };

  async function start(): Promise<void> {
    if (running || unavailable) return;
    const api = o.api();
    outcome.replaceChildren();
    complete.hide();
    panel.reset();
    if (!api) {
      panel.update({ pct: 0, status: "error", message: NO_BRIDGE });
      return;
    }
    setRunning(true);
    steps.set([]);
    lines = [];
    logText.textContent = "";
    logPath = "";
    logDetails.open = false;
    runningIds.clear();
    labels.clear();
    showLog("");
    let ended = (): void => {};
    const end = new Promise<void>((resolve) => {
      ended = resolve;
    });
    const off = api.onProgress((event) => {
      track(event);
      onProgress(event);
      if (event.type === "end") ended();
    });
    let result: ApplyDeviceResult;
    try {
      result = await api.apply();
      // The result can arrive before the last steps: a run with a log sends
      // "end" after them, so wait for it (not forever: a lost event mustn't
      // leave the screen running).
      if (result.logPath) await Promise.race([end, sleep(END_WAIT_MS)]);
    } catch {
      result = { status: "failed", message: UNEXPECTED };
    } finally {
      off();
    }
    setRunning(false);
    finish(result);
  }

  btn.addEventListener("click", () => void start());

  return {
    root,
    get running() {
      return running;
    },
    async enter() {
      if (running) return;
      if (o.unavailable) {
        try {
          unavailable = await o.unavailable();
        } catch {
          unavailable = "";
        }
      }
      sync();
    },
  };
}

/** Refused before anything ran: a warning of its own, never the done screen. */
function blockedBlock(): HTMLElement {
  const block = el("section", "media-state");
  block.dataset.state = "blocked";
  block.setAttribute("role", "status");
  const title = el("h2", "media-state-title", "Not a recognised handheld");
  title.prepend(icon("warning"));
  block.append(
    title,
    el(
      "p",
      "media-state-msg",
      "Nothing was changed. Run on device only works when bootible is running on a supported handheld. From here you can still build a USB or export a config file.",
    ),
  );
  return block;
}
