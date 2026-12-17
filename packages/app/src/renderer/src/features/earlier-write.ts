// The bar for a write that was still running when the app was last closed. The
// elevated writer carries on without the app, so a reopened app says so on every
// screen, shows how far it has got, and offers to stop it. Once it has ended the
// bar holds the result until it is dismissed.
import type { CancelWriteResult, EarlierWrite } from "@bootible/core";
import { type StatusKind, StatusMessage } from "../components/StatusMessage";
import { el } from "../lib/dom";

export interface EarlierWriteApi {
  earlierWrite(): Promise<EarlierWrite | null>;
  dismissEarlierWrite(): Promise<void>;
  cancelWrite(): Promise<CancelWriteResult>;
  continueWrite(): Promise<void>;
}

export interface EarlierWriteView {
  kind: Extract<StatusKind, "warning" | "success" | "error" | "info">;
  text: string;
  /** The one button the bar offers, if any. */
  action: "stop" | "continue" | "dismiss" | null;
}

/** What the bar says for a write in this state. */
export function earlierWriteView(write: EarlierWrite): EarlierWriteView {
  const pct = `${Math.round(write.pct)}%`;
  switch (write.status) {
    case "done":
      return {
        kind: "success",
        text: `${write.label}: finished after bootible was closed. ${write.message}`,
        action: "dismiss",
      };
    case "error":
      return {
        kind: "error",
        text: `${write.label}: failed after bootible was closed. ${write.message}`,
        action: "dismiss",
      };
    case "cancelled":
      return { kind: "info", text: `${write.label}: ${write.message}`, action: "dismiss" };
    case "waiting":
      return {
        kind: "warning",
        text: `${write.label} is ready to write and needs your password. Your computer asks for it in a window that names write-usb-drive.sh, which bootible made. To stop instead, choose Cancel in that window.`,
        action: "continue",
      };
    case "cancelling":
      return { kind: "warning", text: `${write.label}: ${write.message}`, action: null };
    default:
      return {
        kind: "warning",
        text: `${write.label} was still running when bootible was closed, and it is still running (${pct}). Leave the USB drive plugged in.`,
        action: "stop",
      };
  }
}

const LABELS = { stop: "Stop the write", continue: "Continue", dismiss: "Dismiss" } as const;

const POLL_MS = 2000;

/** Show the bar in `host` for as long as there is an earlier write to show. */
export function watchEarlierWrite(host: HTMLElement, api: EarlierWriteApi): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shown = "";

  const render = (write: EarlierWrite | null): void => {
    if (!write) {
      host.hidden = true;
      host.replaceChildren();
      shown = "";
      return;
    }
    const view = earlierWriteView(write);
    const key = `${view.kind}|${view.text}|${view.action}`;
    if (key === shown) return;
    // Rebuilding the bar moves focus off its button: keep it where it was.
    const hadFocus = host.contains(document.activeElement);
    shown = key;
    // The bar is the live region: a change of state is read out, a percentage
    // ticking up is not (aria-live would read every one).
    const message = StatusMessage({ kind: view.kind, message: view.text }, { live: false });
    host.replaceChildren(message);
    if (view.action) {
      const button = el("button", "btn-ghost earlier-write-action", LABELS[view.action]);
      button.type = "button";
      const action = view.action;
      button.addEventListener("click", () => {
        button.disabled = true;
        const act = {
          stop: api.cancelWrite,
          continue: api.continueWrite,
          dismiss: api.dismissEarlierWrite,
        }[action];
        void Promise.resolve(act())
          .catch(() => {})
          .then(() => check());
      });
      host.append(button);
      if (hadFocus) button.focus();
    }
    host.hidden = false;
  };

  const check = async (): Promise<void> => {
    clearTimeout(timer);
    let write: EarlierWrite | null = null;
    try {
      write = await api.earlierWrite();
    } catch {
      // Can't tell: show nothing rather than something wrong.
    }
    render(write);
    const over = !write || ["done", "error", "cancelled"].includes(write.status);
    if (!over) timer = setTimeout(() => void check(), POLL_MS);
  };

  host.setAttribute("role", "status");
  host.setAttribute("aria-live", "polite");
  void check();
}
