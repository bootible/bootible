import type { UsbProgress, UsbWriterKind, UserError, WriteStartResult } from "@bootible/core";
import { el } from "../lib/dom";
import { reopenApp } from "../lib/host";
import { CompletionPanel } from "./CompletionPanel";
import { DiskPicker, type DiskRow, describeDisk } from "./DiskPicker";
import { ProgressPanel } from "./ProgressPanel";

/** A write with no progress stream (a file copy): it is over when `start`
 *  resolves. `message` replaces the completion panel's next steps. */
export interface WriteFinished {
  started: true;
  finished: true;
  message?: string;
}

export interface WriteFlowOptions {
  /** Which writer this block drives; progress events for other writers are
   *  ignored. Omit for a write that reports no progress (see WriteFinished). */
  writer?: UsbWriterKind;
  /** Whether the target is a drive letter or a whole disk number. */
  mode: "letter" | "number";
  fetchDisks(): Promise<DiskRow[]>;
  /** Anything else that must be chosen first (a Windows image, say). Returns the
   *  reason Write is unavailable, or "" when ready. */
  blocked?(): string;
  /** Whether the write always erases the drive ("required", the default: the
   *  confirmation must be ticked) or only when the user asks ("optional": the
   *  tick box offers it, and `start` is told whether it was ticked). */
  erase?: "required" | "optional";
  /** A last question before starting (the erase dialog, say). False stops here
   *  with nothing changed. */
  confirm?(disk: DiskRow, erase: boolean): Promise<boolean>;
  /** Start the write on the confirmed disk. `erase` is always true when the
   *  erase is required. */
  start(disk: DiskRow, key: string, erase: boolean): Promise<WriteStartResult | WriteFinished>;
  /** Ask the running write to stop. Omit when it can't be stopped part-way. */
  cancel?(): Promise<unknown>;
  /** Let a write that waits for the person go on (UsbProgress "waiting"). */
  proceed?(): Promise<unknown>;
  eject(disk: DiskRow, key: string): Promise<{ ok: boolean; error?: UserError }>;
  /** Shown while waiting for the first sign of life (usually the admin prompt). */
  startMessage: string;
  /** Completion panel: what to do with the finished drive on this device. Read
   *  when the write finishes, so it can name the device chosen at that time. */
  nextSteps: string | (() => string);
  /** Completion panel: extra actions (the shared "Find my device"). */
  completionExtra?(): HTMLElement;
  /** The completion panel's title. Defaults to "USB ready". */
  doneTitle?: string;
  /** A write started or ended, so a host can lock what must not change. */
  onRunningChange?(running: boolean): void;
}

export interface WriteFlowHandle {
  root: HTMLElement;
  /** The view was entered: reset the block (unless a write is running) and
   *  re-read the drives. */
  enter(): Promise<void>;
  refresh(): Promise<void>;
  /** Re-check whether Write is available (something outside the block changed). */
  sync(): void;
  /** Feed a usb:progress event. */
  onProgress(event: UsbProgress): void;
  readonly running: boolean;
}

const GENERIC_START_ERROR = "Couldn't start the write. Press Write again.";

/**
 * One "write a USB drive" block: choose the drive, review and confirm the erase
 * by name, Write, progress with Cancel, then either the failure (with a way to
 * retry) or the shared completion panel (next steps, Eject, find-my-device).
 *
 * Every "Build USB" method in the shared MediaBuilder mounts one of these, so
 * they behave identically on every device. The rules it keeps:
 *
 * - The confirmation names the drive (model, size, letters) and says everything
 *   on it is erased. It is unticked whenever the drive changes or disappears
 *   (DiskPicker does that), and again after every write, so each erase is
 *   confirmed for the drive it is about to hit.
 * - Write is disabled until a drive is chosen and (when the write always erases)
 *   the box is ticked, and says why.
 * - While a write runs the drive list, the box, Write and Eject are locked.
 * - When a write ends (done, failed or cancelled) the controls come back, so the
 *   user can retry or write another drive without restarting the app.
 * - Eject works only with a drive chosen and no write running, and reports in
 *   its own status line.
 */
export function WriteFlow(o: WriteFlowOptions): WriteFlowHandle {
  const root = el("div", "write-flow");
  const eraseRequired = (o.erase ?? "required") === "required";
  let running = false;
  let ejecting = false;

  // ── choose the drive ──
  const driveSection = el("section", "media-step");

  // ── review, confirm + write ──
  const goSection = el("section", "media-step media-go");
  const confirmLabel = el("label", "media-confirm");
  const confirm = el("input");
  confirm.type = "checkbox";
  const confirmText = el("span", "media-confirm-text");
  confirmLabel.append(confirm, confirmText);
  const why = el("p", "media-blocked");
  const actions = el("div", "media-actions");
  const writeBtn = el("button", "btn-primary", "Write USB");
  writeBtn.type = "button";
  const ejectBtn = el("button", "btn-ghost", "Eject");
  ejectBtn.type = "button";
  actions.append(writeBtn, ejectBtn);
  const ejectStatus = el("p", "media-eject-status");
  ejectStatus.setAttribute("role", "status");
  ejectStatus.setAttribute("aria-live", "polite");
  goSection.append(confirmLabel, why, actions, ejectStatus);

  const picker = DiskPicker({
    fetch: o.fetchDisks,
    mode: o.mode,
    selected: "",
    onSelect: () => {},
    onChange: (disk) => {
      // A newly chosen drive starts with a clean status line. A drive that just
      // left the list keeps it: that is how "Ejected" stays on screen.
      if (disk) ejectStatus.textContent = "";
      sync();
    },
    rearm: confirm,
    // Refresh lives inside the picker; re-check what the new list allows.
    onRefreshed: () => sync(),
  });
  driveSection.append(picker.root);

  // ── progress ──
  const cancelWrite = o.cancel;
  const panel = ProgressPanel({
    label: "Writing the USB drive",
    onCancel: cancelWrite
      ? () => {
          void cancelWrite().catch(() => {
            // The request never reached main: let the user press Cancel again.
            panel.update({
              pct: 0,
              status: "stalled",
              message: "Couldn't ask the write to stop. Press Cancel again.",
            });
          });
        }
      : undefined,
    onContinue: () => void o.proceed?.().catch(() => {}),
    // It only clears the failure: writing again erases again, and each erase is
    // confirmed with the box that gets the focus.
    retryLabel: "Dismiss",
    onRetry: () => {
      panel.reset();
      if (picker.selectedDisk()) confirm.focus();
      else picker.focusRefresh();
    },
    onReopen: reopenApp,
    // A stopped write is started again by ticking the erase box.
    afterCancel: () => (confirm.disabled ? null : confirm),
  });

  // ── completion ──
  const complete = CompletionPanel();

  root.append(driveSection, goSection, panel.root, complete.root);

  const setRunning = (next: boolean): void => {
    if (running === next) return;
    running = next;
    o.onRunningChange?.(next);
  };

  const keyOf = (disk: DiskRow): string =>
    o.mode === "letter"
      ? (disk.letters.match(/[A-Za-z](?=:)/)?.[0] ?? "").toUpperCase()
      : String(disk.number);

  /** Why Write can't be pressed right now, or "" when it can. */
  const reason = (): string => {
    if (running) return "";
    if (!picker.selectedDisk()) return "Choose a USB drive first.";
    const outside = o.blocked?.() ?? "";
    if (outside) return outside;
    if (eraseRequired && !confirm.checked) return "Tick the box to confirm the erase.";
    return "";
  };

  function sync(): void {
    const disk = picker.selectedDisk();
    confirmText.replaceChildren();
    if (disk && eraseRequired) {
      confirmText.append(
        "I understand everything on ",
        el("strong", "", describeDisk(disk)),
        " will be erased. This can't be undone.",
      );
    } else if (disk) {
      confirmText.append(
        "Erase ",
        el("strong", "", describeDisk(disk)),
        " first. Everything on it will be lost; you'll be asked to confirm.",
      );
    } else if (eraseRequired) {
      confirmText.append("Choose a USB drive above. Writing erases everything on it.");
    } else {
      confirmText.append("Choose a USB drive above. Erasing it first is optional.");
    }
    confirm.disabled = running || !disk;
    const blockedBy = reason();
    writeBtn.disabled = running || blockedBy !== "";
    why.textContent = blockedBy;
    why.hidden = blockedBy === "";
    ejectBtn.disabled = running || ejecting || !disk;
  }

  /** Put Eject (and its status line) in the action row, or in the completion panel. */
  const placeEject = (inCompletion: boolean): void => {
    if (inCompletion) {
      complete.actions.append(ejectBtn);
      complete.status.append(ejectStatus);
    } else {
      actions.append(ejectBtn);
      goSection.append(ejectStatus);
    }
  };

  const reset = (): void => {
    panel.reset();
    complete.hide();
    placeEject(false);
    confirm.checked = false;
    ejectStatus.textContent = "";
    sync();
  };

  /** A write ended: give the controls back, unticked, and show the outcome. */
  const settle = (event: UsbProgress, doneMessage?: string): void => {
    setRunning(false);
    picker.setDisabled(false);
    confirm.checked = false;
    // The controls are back before the outcome shows, so a cancelled write can
    // hand keyboard focus to the erase box.
    sync();
    if (event.status === "done") {
      placeEject(true);
      // The title takes focus before the progress it replaces is hidden: hiding
      // the progress first would drop focus to the page on the way.
      complete.show({
        title: o.doneTitle ?? "USB ready",
        nextSteps: doneMessage ?? (typeof o.nextSteps === "function" ? o.nextSteps() : o.nextSteps),
        extra: o.completionExtra?.(),
      });
      panel.reset();
    } else {
      panel.update(event);
    }
    // Drive letters and labels change when a drive is written: show the truth.
    void picker.refresh().then(sync);
  };

  const start = async (): Promise<void> => {
    const disk = picker.selectedDisk();
    if (running || !disk || reason() !== "") return;
    const erase = eraseRequired || confirm.checked;
    if (o.confirm && !(await o.confirm(disk, erase))) {
      // Nothing was changed. An erase has to be asked for again.
      confirm.checked = false;
      sync();
      return;
    }
    // Write is disabled while the write runs, which would drop keyboard focus to
    // the page: the progress bar takes it instead, and the step is read out.
    const fromWrite = document.activeElement === writeBtn;
    setRunning(true);
    picker.setDisabled(true);
    complete.hide();
    placeEject(false);
    ejectStatus.textContent = "";
    panel.reset();
    panel.update({ pct: 0, status: "running", message: o.startMessage });
    sync();
    if (fromWrite) panel.focus();
    let result: WriteStartResult | WriteFinished;
    try {
      result = await o.start(disk, keyOf(disk), erase);
    } catch (error) {
      result = {
        started: false,
        error: {
          message: GENERIC_START_ERROR,
          detail: error instanceof Error ? error.message : String(error),
        },
      };
    }
    if (!running) return;
    if ("finished" in result) {
      settle({ pct: 100, status: "done", message: "" }, result.message);
    } else if (!result.started) {
      // Main's own reason wins; the generic line is only for when it gave none.
      settle({
        pct: 0,
        status: "error",
        message: result.error?.message ?? GENERIC_START_ERROR,
        detail: result.error?.detail,
        link: result.error?.link,
      });
    }
  };

  const eject = async (): Promise<void> => {
    const disk = picker.selectedDisk();
    if (running || ejecting || !disk) return;
    ejecting = true;
    ejectStatus.dataset.state = "busy";
    ejectStatus.textContent = "Ejecting…";
    sync();
    let result: { ok: boolean; error?: UserError };
    try {
      result = await o.eject(disk, keyOf(disk));
    } catch {
      result = { ok: false };
    }
    ejecting = false;
    ejectStatus.dataset.state = result.ok ? "ok" : "failed";
    ejectStatus.textContent = result.ok
      ? "Ejected. It is safe to unplug the drive."
      : (result.error?.message ??
        "Couldn't eject. Close any windows or files open on the drive, then try again.");
    sync();
    if (result.ok) {
      // The drive is gone now; the list (and the Eject button) should say so.
      await picker.refresh();
      sync();
    }
  };

  confirm.addEventListener("change", sync);
  writeBtn.addEventListener("click", () => void start());
  ejectBtn.addEventListener("click", () => void eject());

  sync();

  return {
    root,
    get running() {
      return running;
    },
    sync,
    async refresh() {
      await picker.refresh();
      sync();
    },
    async enter() {
      // A write in flight keeps its progress: leaving the screen doesn't stop it.
      if (running) return;
      reset();
      await picker.refresh();
      sync();
    },
    onProgress(event) {
      if (!o.writer || event.writer !== o.writer || !running) return;
      if (event.status === "done" || event.status === "error" || event.status === "cancelled") {
        settle(event);
      } else {
        panel.update(event);
      }
    },
  };
}
