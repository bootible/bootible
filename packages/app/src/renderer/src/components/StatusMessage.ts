import { el } from "../lib/dom";
import { type IconName, icon } from "../lib/icons";

export type AsyncStatus =
  | { kind: "loading"; message?: string }
  | { kind: "empty"; message: string }
  /** What is still to do, in order, and the one action that helps: a warning's
   *  resolves it ("Go to Access"), the others' is the next step. */
  | {
      kind: "info" | "success" | "warning";
      message: string;
      steps?: readonly string[];
      actionLabel?: string;
      onAction?: () => void;
    }
  | { kind: "error"; message: string; retryLabel?: string; onRetry?: () => void };

export type StatusKind = AsyncStatus["kind"];

export interface StatusMessageOptions {
  /** Announce the message to screen readers when it appears: `role="status"`
   *  (polite), or `role="alert"` for an error. Loading and error messages are
   *  live unless this is false; the others only when it is true. */
  live?: boolean;
}

const ICONS: Record<Exclude<StatusKind, "loading">, IconName> = {
  empty: "info",
  info: "info",
  success: "check",
  warning: "warning",
  error: "x",
};

/**
 * The shared message surface: loading / empty / error-with-retry (ui-ux
 * standard §4: every async surface has four states; "populated" is the
 * caller's own content) plus success, warning and info for the outcome of an
 * action. Every kind is an icon and text, never colour alone. A failure is
 * never rendered as an empty success: an error shows its message plus an
 * optional Retry, and info, success and warning can carry what to do next.
 */
export function StatusMessage(
  status: AsyncStatus,
  options: StatusMessageOptions = {},
): HTMLElement {
  const root = el("div", `status-msg status-${status.kind}`);
  const live = options.live ?? (status.kind === "loading" || status.kind === "error");
  if (live) {
    if (status.kind === "error") {
      root.setAttribute("role", "alert");
    } else {
      root.setAttribute("role", "status");
      root.setAttribute("aria-live", "polite");
    }
  }

  if (status.kind === "loading") {
    root.append(
      el("span", "status-spinner", ""),
      el("span", "status-text", status.message ?? "Loading…"),
    );
    return root;
  }

  const mark = el("span", "status-icon");
  mark.append(icon(ICONS[status.kind]));
  const text = el("span", "status-text", status.message);
  root.append(mark, text);

  if (status.kind === "error" && status.onRetry) {
    const btn = el("button", "btn-ghost status-retry", status.retryLabel ?? "Retry");
    btn.type = "button";
    btn.addEventListener("click", () => status.onRetry?.());
    root.append(btn);
  }
  if (status.kind === "info" || status.kind === "success" || status.kind === "warning") {
    if (status.steps?.length) {
      const body = el("div", "status-body");
      const steps = el("ol", "status-steps");
      steps.append(...status.steps.map((step) => el("li", "", step)));
      text.replaceWith(body);
      body.append(text, steps);
    }
    if (status.actionLabel && status.onAction) {
      const btn = el("button", "btn-ghost status-action", status.actionLabel);
      btn.type = "button";
      btn.addEventListener("click", () => status.onAction?.());
      (root.querySelector(".status-body") ?? root).append(btn);
    }
  }

  return root;
}

export interface StatusLine {
  /** Show a message, replacing the last one. Null (or an empty message) clears it. */
  set(status: AsyncStatus | null): void;
  clear(): void;
}

/**
 * Turn an element into an operation's status line: a polite live region that
 * shows one StatusMessage at a time ("Copying…", then "Copied" or what went
 * wrong). Features use this instead of writing text into a bare `<p>`.
 */
export function statusLine(host: HTMLElement): StatusLine {
  host.classList.add("status-line");
  host.setAttribute("role", "status");
  host.setAttribute("aria-live", "polite");
  const set = (status: AsyncStatus | null): void => {
    if (!status || (status.kind !== "loading" && !status.message)) {
      host.replaceChildren();
      delete host.dataset.state;
      return;
    }
    host.dataset.state = status.kind;
    // The line itself is the live region; a nested one would be read twice.
    host.replaceChildren(StatusMessage(status, { live: false }));
  };
  return { set, clear: () => set(null) };
}
