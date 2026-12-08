import type { UsbProgress, UserError } from "@bootible/core";
import { el } from "../lib/dom";
import { icon, withIcon } from "../lib/icons";
import { CompletionPanel } from "./CompletionPanel";
import { ErrorNote } from "./ErrorNote";
import { type AsyncStatus, type StatusLine, statusLine } from "./StatusMessage";
import { Tabs } from "./Tabs";
import { UsbSetupFlow, type UsbSetupOptions } from "./UsbSetupFlow";
import { WriteFlow, type WriteFlowHandle, type WriteFlowOptions } from "./WriteFlow";

/** What the done screen shows after something was saved to this computer. */
export interface MediaReceipt {
  eyebrow: string;
  title: string;
  sub: string;
  /** Read-out rows: what was made and where it went. */
  rows: readonly (readonly [string, string])[];
  /** The file or folder "Open files" opens. */
  artifactPath?: string;
  /** A command to run on the device, shown as a block with a Copy button. */
  command?: MediaCommand;
}

export interface MediaCommand {
  /** What the command is, for a screen reader: "The command to run in Konsole". */
  label: string;
  text: string;
}

/** How a one-step method (export, save a kit, run on this device) ended. */
export type MediaActionResult =
  | { kind: "cancelled" }
  | { kind: "error"; error: UserError }
  /** Saved to this computer: leave for the done screen with a receipt. */
  | { kind: "done"; receipt: MediaReceipt }
  /** Media was produced: the shared completion panel, in place. */
  | { kind: "complete"; title: string; nextSteps: string }
  /** Not finished and not failed: refused ("blocked") or still running
   *  elsewhere ("applying"). Never shown as a success. */
  | {
      kind: "state";
      state: "blocked" | "applying";
      title: string;
      message: string;
      details?: readonly (readonly [string, string])[];
    };

interface MethodBase {
  id: string;
  /** The tab. "Build USB" is the same on every device. */
  label: string;
  /** What this outcome is, in a sentence or two. */
  intro: string;
  /** Extra guidance shown above the steps (a restore guide, say). */
  guide?(): HTMLElement;
}

/** An outcome that writes a drive: source (if any), drive, review, write. */
export interface MediaWriteMethod extends MethodBase {
  kind: "write";
  /** The "choose the image/source" step. `changed` re-checks whether Write is
   *  available after the source changes. */
  source?(changed: () => void): HTMLElement;
  flow: Omit<WriteFlowOptions, "completionExtra" | "onRunningChange">;
}

/** An outcome that is one action: export, save a kit, run on this device. */
export interface MediaActionMethod extends MethodBase {
  kind: "action";
  actionLabel: string;
  /** Why this can't be used here, or "" when it can. Checked each time the
   *  screen opens; the action stays in place, disabled, with the reason. */
  unavailable?(): Promise<string>;
  run(): Promise<MediaActionResult>;
}

/** An outcome applied straight to a device on a USB cable: connect, review the
 *  plan, run, done. No drive is written. */
export interface MediaSetupMethod extends MethodBase {
  kind: "setup";
  flow: Omit<UsbSetupOptions, "onRunningChange">;
}

export type MediaMethod = MediaWriteMethod | MediaActionMethod | MediaSetupMethod;

export interface MediaBuilderOptions {
  methods: readonly MediaMethod[];
  /** The completion panel's extra block: the shared "Find my device". */
  completionExtra?(): HTMLElement;
  /** A method saved something to this computer: show the done screen. */
  onDone(receipt: MediaReceipt): void;
}

export interface MediaBuilderHandle {
  root: HTMLElement;
  /** The screen was entered: reset finished outcomes and re-read the drives. */
  enter(): Promise<void>;
  /** Feed a usb:progress event to whichever write it belongs to. */
  onProgress(event: UsbProgress): void;
  /** A note about work going on beside the build (streaming being set up on
   *  this PC). Null clears it. */
  report(status: AsyncStatus | null): void;
  readonly running: boolean;
}

const LOCKED = "A write is running. Cancel it or wait for it to finish before switching.";
const SETUP_LOCKED = "A setup is running. Cancel it or wait for it to finish before switching.";
const GENERIC_ACTION_ERROR: UserError = {
  message: "That didn't finish. Check the drive or folder is still there, then try again.",
};

/**
 * The one "build media" shell every device uses (ui-ux standard §3). The steps
 * are the same everywhere, in one screen:
 *
 * 1. choose the outcome (shared Tabs; "Build USB" on every device, plus the
 *    device's other methods),
 * 2. choose the source, if the outcome needs one,
 * 3. choose the target drive,
 * 4. review the exact destructive action, naming the drive,
 * 5. confirm the erase,
 * 6. write, with progress and Cancel,
 * 7. the shared completion panel (eject status, next steps, find-my-device).
 *
 * Steps 3 to 7 are the shared WriteFlow. Device differences (a Windows image, a
 * SteamOS image, a reimage, an export) arrive as methods: data plus the calls
 * that do the work. A device set up over a USB cable has no drive to write; its
 * method is the shared UsbSetupFlow, which ends in the same completion panel.
 * Only the selected outcome is on screen, so there is one primary button at a
 * time.
 */
export function MediaBuilder(o: MediaBuilderOptions): MediaBuilderHandle {
  const root = el("div", "media-builder");
  const flows: WriteFlowHandle[] = [];
  const entered: (() => Promise<void>)[] = [];
  let active = 0;

  const note = el("div", "media-note");
  const noteLine: StatusLine = statusLine(note);

  const setRunning = (running: boolean, reason = LOCKED): void => {
    active += running ? 1 : -1;
    // With one outcome there is nothing to switch to, so nothing to explain.
    tabs.setDisabledReason(active > 0 && o.methods.length > 1 ? reason : null);
  };

  const head = (method: MediaMethod): HTMLElement[] => {
    const nodes: HTMLElement[] = [el("p", "media-intro", method.intro)];
    const guide = method.guide?.();
    if (guide) nodes.push(guide);
    return nodes;
  };

  const writePanel = (method: MediaWriteMethod): HTMLElement => {
    const panel = el("div", "media-panel");
    const flow = WriteFlow({
      ...method.flow,
      completionExtra: o.completionExtra,
      onRunningChange: setRunning,
    });
    flows.push(flow);
    entered.push(() => flow.enter());
    panel.append(...head(method));
    if (method.source) panel.append(method.source(() => flow.sync()));
    panel.append(flow.root);
    return panel;
  };

  const setupPanel = (method: MediaSetupMethod): HTMLElement => {
    const panel = el("div", "media-panel");
    const flow = UsbSetupFlow({
      ...method.flow,
      onRunningChange: (running) => setRunning(running, SETUP_LOCKED),
    });
    entered.push(() => flow.enter());
    panel.append(...head(method), flow.root);
    return panel;
  };

  const actionPanel = (method: MediaActionMethod): HTMLElement => {
    const panel = el("div", "media-panel");
    const actions = el("div", "media-actions");
    const btn = el("button", "btn-primary", method.actionLabel);
    btn.type = "button";
    actions.append(btn);
    const reason = withIcon(el("p", "media-unavailable"), "info");
    const reasonText = el("span", "media-unavailable-text");
    reason.append(reasonText);
    reason.hidden = true;
    const outcome = el("div", "media-outcome");
    const complete = CompletionPanel();
    let busy = false;
    let unavailable = "";

    const sync = (): void => {
      btn.disabled = busy || unavailable !== "";
      reasonText.textContent = unavailable;
      reason.hidden = unavailable === "";
    };

    const show = (result: MediaActionResult): void => {
      outcome.replaceChildren();
      complete.hide();
      if (result.kind === "error") {
        outcome.append(ErrorNote(result.error));
      } else if (result.kind === "done") {
        o.onDone(result.receipt);
      } else if (result.kind === "complete") {
        complete.show({
          title: result.title,
          nextSteps: result.nextSteps,
          extra: o.completionExtra?.(),
        });
      } else if (result.kind === "state") {
        outcome.append(stateBlock(result));
      }
    };

    btn.addEventListener("click", () => {
      if (busy || unavailable) return;
      busy = true;
      sync();
      outcome.replaceChildren();
      complete.hide();
      void method
        .run()
        .catch((): MediaActionResult => ({ kind: "error", error: GENERIC_ACTION_ERROR }))
        .then((result) => {
          busy = false;
          sync();
          show(result);
        });
    });

    entered.push(async () => {
      if (busy) return;
      outcome.replaceChildren();
      complete.hide();
      if (method.unavailable) {
        try {
          unavailable = await method.unavailable();
        } catch {
          unavailable = "";
        }
      }
      sync();
    });

    panel.append(...head(method), actions, reason, outcome, complete.root);
    sync();
    return panel;
  };

  const tabs = Tabs({
    label: "How to apply your setup",
    tabs: o.methods.map((method) => ({
      id: method.id,
      label: method.label,
      panel:
        method.kind === "write"
          ? writePanel(method)
          : method.kind === "setup"
            ? setupPanel(method)
            : actionPanel(method),
    })),
  });
  // One outcome leaves nothing to choose, and a lone tab reads as a button
  // that does nothing when pressed.
  tabs.tablist.hidden = o.methods.length < 2;
  root.append(tabs.root, note);

  return {
    root,
    get running() {
      return active > 0;
    },
    async enter() {
      await Promise.all(entered.map((enter) => enter()));
    },
    onProgress(event) {
      for (const flow of flows) flow.onProgress(event);
    },
    report(status) {
      noteLine.set(status);
    },
  };
}

/** "Blocked" or "Applying": its own block with its own icon, never the success
 *  panel. Blocked is a warning; applying says the work is going on elsewhere. */
function stateBlock(result: Extract<MediaActionResult, { kind: "state" }>): HTMLElement {
  const block = el("section", "media-state");
  block.dataset.state = result.state;
  block.setAttribute("role", "status");
  const title = el("h2", "media-state-title", result.title);
  title.prepend(icon(result.state === "blocked" ? "warning" : "info"));
  block.append(title, el("p", "media-state-msg", result.message));
  if (result.details?.length) {
    const list = el("dl", "media-state-details");
    for (const [key, value] of result.details) {
      list.append(el("dt", "", key), el("dd", "", value));
    }
    block.append(list);
  }
  return block;
}
