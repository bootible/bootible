import type { UsbProgress } from "@bootible/core";
import { el } from "../lib/dom";

/** What the panel is showing. "idle" is hidden. */
export type ProgressState =
  | "idle"
  | "running"
  | "stalled"
  | "waiting"
  | "cancelling"
  | "failed"
  | "cancelled"
  | "done";

export interface ProgressPanelOptions {
  /** The user pressed Cancel. The panel shows "Stopping…" until an event says
   *  what happened; the caller asks main to stop. Omit for work that can't be
   *  stopped part-way (a short file copy): no Cancel is offered. */
  onCancel?(): void;
  /** The user has read why the password is needed and pressed Continue. */
  onContinue?(): void;
  /** The user pressed "Try again" (or `retryLabel`) after a failure. */
  onRetry(): void;
  /** What that button says, when it does something other than start again. */
  retryLabel?: string;
  /** The user pressed "Reopen bootible", offered beside a link whose change needs
   *  it (see ErrorLink). Resolves to why it didn't reopen, or "" when it will. */
  onReopen?(): Promise<string>;
  /** Accessible name for the bar, e.g. "Writing the USB drive". */
  label?: string;
  /** Where keyboard focus goes when the work ends cancelled while it was in the
   *  panel: the control for starting again. Without one, the closing message. */
  afterCancel?(): HTMLElement | null;
}

export interface ProgressPanelHandle {
  root: HTMLElement;
  /** Show a progress event (see UsbProgress for the statuses). */
  update(event: UsbProgress): void;
  /** Hide the panel and forget what it showed. */
  reset(): void;
  /** Put keyboard focus on the progress bar, for when the control that started
   *  the work can't keep it (a Write button that is disabled while it runs). */
  focus(): void;
  readonly state: ProgressState;
}

const KEEP_OPEN = "Keep bootible open until this finishes.";
/** Said before the system's password window opens: it names a script and "root",
 *  which is alarming with no warning. */
const WHY_PASSWORD =
  "Only an administrator can write to a whole USB drive, so your computer asks for your password in a window of its own. It names a script, write-usb-drive.sh. bootible made that for this write, and the only drive it changes is the one you chose. bootible never sees your password.";

/** Split "Downloading the image: 1.2 of 5.6 GB" into the step and its running
 *  count, so the announced line only changes when the step does (a download
 *  reports every two seconds; reading each one out would be noise). */
export function splitCount(message: string): { step: string; count: string } {
  const m = message.match(/^(.*?)\s*(?:--|—|–|:)?\s*([\d.]+\s*(?:\/|of)\s*[\d.]+\s*GB)\s*$/);
  return m?.[1] && m[2] ? { step: m[1], count: m[2] } : { step: message, count: "" };
}

/**
 * The shared progress panel for a long write (ui-ux standard §2): the current
 * step, a real `<progress>` bar with the percentage, Cancel, and the end states.
 * It owns its DOM and takes events; it does not know which writer it is showing.
 *
 * - running: step + bar + Cancel.
 * - stalled: still running; a warning line says no progress has arrived.
 * - waiting: all is ready; it says why the password is needed, with Continue.
 * - cancelling: Cancel is disabled and the line says when it will stop.
 * - failed: the message (what went wrong and what to do), the raw text behind
 *   "Show details", "Try again", and the error's own link when it has one, with
 *   "Reopen bootible" when what the link changes needs it.
 * - cancelled / done: the closing message.
 *
 * Keyboard focus never falls out of the panel to the page: a Cancel button that
 * is disabled and then hidden would drop it there, and the next Tab would start
 * at the top of the window. Focus goes to the progress bar while the work stops,
 * then to Try again on a failure, or to the caller's next control (afterCancel)
 * once it has stopped. It is never put on the step line or the note: they are
 * live regions, and a focused live region is read twice, once for the focus and
 * once for the change.
 */
export function ProgressPanel(o: ProgressPanelOptions): ProgressPanelHandle {
  const root = el("section", "media-progress");
  root.hidden = true;
  root.dataset.state = "idle";

  // The one live region: the step, or the closing message.
  const msg = el("p", "media-progress-msg");
  msg.setAttribute("role", "status");
  msg.setAttribute("aria-live", "polite");
  msg.tabIndex = -1;
  // Turns for as long as work goes on, through steps whose percentage stands still.
  const head = el("div", "media-progress-head");
  const spinner = el("span", "status-spinner");
  spinner.setAttribute("aria-hidden", "true");
  head.append(spinner, msg);

  const barRow = el("div", "media-progress-bar");
  const bar = el("progress", "media-progress-meter");
  bar.max = 100;
  bar.setAttribute("aria-label", o.label ?? "Progress");
  bar.tabIndex = -1;
  const pct = el("span", "media-progress-pct");
  const count = el("span", "media-progress-count");
  barRow.append(bar, pct, count);

  const note = el("p", "media-progress-note");
  note.setAttribute("role", "status");
  note.setAttribute("aria-live", "polite");

  const details = el("details", "media-progress-details");
  const raw = el("pre", "media-progress-raw");
  details.append(el("summary", "", "Show details"), raw);
  details.hidden = true;

  const actions = el("div", "media-progress-actions");
  const cancel = el("button", "btn-ghost media-progress-cancel", "Cancel");
  cancel.type = "button";
  const go = el("button", "btn-primary media-progress-continue", "Continue");
  go.type = "button";
  const retry = el("button", "btn-ghost media-progress-retry", o.retryLabel ?? "Try again");
  retry.type = "button";
  retry.hidden = true;
  // The page a failure sends the user to. A link, so it opens in the browser.
  const link = el("a", "btn-ghost media-progress-link");
  link.target = "_blank";
  link.rel = "noreferrer";
  link.hidden = true;
  const reopen = el("button", "btn-ghost media-progress-reopen", "Reopen bootible");
  reopen.type = "button";
  reopen.hidden = true;
  actions.append(cancel, link, reopen, retry);

  root.append(head, barRow, note, details, actions);

  let state: ProgressState = "idle";
  const setText = (node: HTMLElement, text: string): void => {
    // Only touch a live region when its text really changes.
    if (node.textContent !== text) node.textContent = text;
  };
  const setBar = (value: number): void => {
    const clamped = Math.min(100, Math.max(0, Math.round(value)));
    // No value = an indeterminate bar, for "started, nothing measured yet".
    if (clamped <= 0) bar.removeAttribute("value");
    else bar.value = clamped;
    setText(pct, clamped > 0 ? `${clamped}%` : "");
  };
  const setState = (next: ProgressState): void => {
    state = next;
    root.dataset.state = next;
    root.hidden = next === "idle";
    const working =
      next === "running" || next === "stalled" || next === "waiting" || next === "cancelling";
    spinner.hidden = !working || next === "waiting";
    // Only there when it is the next thing to press: a screen has one primary button.
    if (next === "waiting") actions.prepend(go);
    else go.remove();
    // Not while it waits for Continue: a part-filled bar there reads as work already done.
    barRow.hidden = next === "waiting" || (!working && next !== "done");
    cancel.hidden = !working || !o.onCancel;
    cancel.disabled = next === "cancelling";
    cancel.textContent = next === "cancelling" ? "Stopping…" : "Cancel";
    retry.hidden = next !== "failed";
    if (next !== "failed") {
      details.hidden = true;
      details.open = false;
      link.hidden = true;
      link.removeAttribute("href");
      reopen.hidden = true;
    }
  };

  cancel.addEventListener("click", () => {
    if (!o.onCancel || !["running", "stalled", "waiting"].includes(state)) return;
    const hadFocus = document.activeElement === cancel;
    setState("cancelling");
    setText(note, "Stopping…");
    if (hadFocus) bar.focus();
    o.onCancel();
  });
  go.addEventListener("click", () => {
    if (state !== "waiting") return;
    const hadFocus = document.activeElement === go;
    setState("running");
    setText(note, KEEP_OPEN);
    if (hadFocus) bar.focus();
    o.onContinue?.();
  });
  retry.addEventListener("click", () => o.onRetry());
  reopen.addEventListener("click", () => {
    void o.onReopen?.().then((reason) => setText(note, reason));
  });

  return {
    root,
    get state() {
      return state;
    },
    reset() {
      setState("idle");
      setText(msg, "");
      setText(note, "");
      setText(count, "");
      setText(raw, "");
      setBar(0);
    },
    focus() {
      bar.focus();
    },
    update(event) {
      // On Cancel, or on the bar it handed focus to: both can go away below.
      const hadFocus = [cancel, bar, go].includes(document.activeElement as never);
      switch (event.status) {
        case "running": {
          const { step, count: running } = splitCount(event.message);
          setState("running");
          setText(msg, step);
          setText(count, running);
          setText(note, KEEP_OPEN);
          setBar(event.pct);
          break;
        }
        case "waiting":
          setState("waiting");
          setText(msg, event.message);
          setText(count, "");
          setText(note, WHY_PASSWORD);
          setBar(event.pct);
          if (hadFocus) go.focus();
          break;
        case "stalled":
          setState("stalled");
          setText(note, event.message);
          setBar(event.pct);
          break;
        case "cancelling":
          setState("cancelling");
          setText(note, event.message);
          setBar(event.pct);
          break;
        case "done":
          setState("done");
          setText(msg, event.message);
          setText(count, "");
          setText(note, "");
          setBar(100);
          break;
        case "cancelled":
          setState("cancelled");
          setText(msg, event.message);
          setText(count, "");
          setText(note, "");
          if (hadFocus) (o.afterCancel?.() ?? msg).focus();
          break;
        case "error":
          setState("failed");
          setText(msg, event.message);
          setText(count, "");
          setText(note, "");
          setText(raw, event.detail ?? "");
          details.hidden = !event.detail;
          link.hidden = !event.link;
          reopen.hidden = !event.link?.reopen || !o.onReopen;
          if (event.link) {
            link.href = event.link.url;
            setText(link, event.link.label);
          } else {
            link.removeAttribute("href");
          }
          // Don't strand keyboard focus on the Cancel button that just went away.
          if (hadFocus) (event.link ? link : retry).focus();
          break;
      }
    },
  };
}
