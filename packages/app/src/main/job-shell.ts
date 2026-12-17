/**
 * What the window and the OS do while jobs run (see jobs.ts for the registry):
 * - hold a power-save block so sleep can't kill a long write,
 * - mirror progress to the taskbar button (red on failure until the window is
 *   focused again),
 * - notify when a job finishes while the window isn't focused,
 * - and guard the window's close button: with a job running, closing asks first,
 *   names what is running, and defaults to keeping it running. "Stop and quit"
 *   waits for the jobs to stop; if one has not stopped in time it says so, and
 *   that it carries on, before the window closes.
 */
import { app, type BrowserWindow, dialog, Notification, powerSaveBlocker } from "electron";
import {
  describeActiveJobs,
  type JobEvent,
  type JobRegistry,
  notificationText,
  taskbarProgress,
  waitForIdle,
} from "./jobs";

/** How long to wait for jobs to acknowledge a cancel. */
const CANCEL_WAIT_MS = 3000;
/** How long "Stop and quit" waits for the jobs to have stopped before it asks
 *  whether to quit with one still running. */
const STOP_WAIT_MS = 30_000;

function notify(event: Extract<JobEvent, { type: "ended" }>): void {
  if (!event.job.notify || !Notification.isSupported()) return;
  const text = notificationText(event.job, event.outcome, event.summary);
  if (text) new Notification(text).show();
}

/** Wire the registry to one window. Call once per window, before it is shown. */
export function attachJobShell(win: BrowserWindow, registry: JobRegistry): void {
  let blocker: number | null = null;
  let showingError = false;

  const off = registry.subscribe((event, active) => {
    if (active.length > 0 && blocker === null) {
      blocker = powerSaveBlocker.start("prevent-app-suspension");
    } else if (active.length === 0 && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
    if (win.isDestroyed()) return;

    if (event.type === "attention" && !win.isFocused()) {
      if (event.job.notify && Notification.isSupported()) {
        const body = `${event.job.label}. ${event.message}`;
        new Notification({ title: "bootible needs you", body }).show();
      }
      win.flashFrame(true);
    }
    if (event.type === "ended" && !win.isFocused()) {
      notify(event);
      // A failure while the user is looking elsewhere: leave the taskbar button
      // red until they come back. (When the window is focused the failure is
      // already on screen, so the bar just clears below.)
      if (event.outcome === "failed" && active.length === 0) {
        showingError = true;
        win.setProgressBar(1, { mode: "error" });
        win.flashFrame(true);
        return;
      }
    }
    if (active.length > 0) showingError = false;
    if (showingError) return;
    const value = taskbarProgress(active);
    if (value === null) win.setProgressBar(-1);
    else if (value === "indeterminate") win.setProgressBar(2, { mode: "indeterminate" });
    else win.setProgressBar(value, { mode: "normal" });
  });

  win.on("focus", () => {
    win.flashFrame(false);
    if (showingError) {
      showingError = false;
      win.setProgressBar(-1);
    }
  });

  // Close guard. `allowClose` is set only after the user explicitly confirms.
  let allowClose = false;
  let asking = false;
  win.on("close", (event) => {
    const active = registry.active();
    if (allowClose || active.length === 0) return;
    event.preventDefault();
    if (asking) return;
    asking = true;
    void dialog
      .showMessageBox(win, {
        type: "warning",
        buttons: ["Keep running", "Stop and quit"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: "bootible is still working",
        message:
          active.length === 1
            ? `${active[0]?.label} is still running.`
            : `${active.length} things are still running.`,
        detail: `${describeActiveJobs(active)}\n\nKeep bootible open until it finishes, or stop and quit.`,
      })
      .then(async ({ response }) => {
        if (response !== 1) return;
        await Promise.race([
          registry.cancelAll(),
          new Promise((resolve) => setTimeout(resolve, CANCEL_WAIT_MS)),
        ]);
        // The window stays open, showing each job stopping, until they have.
        while (!(await waitForIdle(registry, STOP_WAIT_MS))) {
          if (win.isDestroyed()) return;
          const left = registry.active();
          const answer = await dialog.showMessageBox(win, {
            type: "warning",
            buttons: ["Keep waiting", "Quit anyway"],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
            title: "bootible is still working",
            message:
              left.length === 1
                ? `${left[0]?.label} has not stopped yet.`
                : `${left.length} things have not stopped yet.`,
            detail:
              "If you quit now it carries on without bootible. Leave the USB drive plugged in. Open bootible again to see how it is going, or to stop it.",
          });
          if (answer.response === 1) break;
        }
        allowClose = true;
        if (!win.isDestroyed()) win.close();
      })
      .finally(() => {
        asking = false;
      });
  });

  win.on("closed", () => {
    off();
    if (blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
  });
}

/** Only one copy of the app may run: a second launch focuses the first window
 *  and exits. Returns false when this process is the second copy. */
export function claimSingleInstance(focus: () => BrowserWindow | undefined): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  app.on("second-instance", () => {
    const win = focus();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  return true;
}
