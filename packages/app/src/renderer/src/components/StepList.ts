import type { SetupStepEvent } from "@bootible/core";
import { el } from "../lib/dom";
import { type IconName, icon } from "../lib/icons";

/** Where one step stands, before, during or after a run. */
export type StepStatus =
  | "todo"
  | "already-done"
  | "running"
  | "ok"
  | "failed"
  | "skipped"
  | "would-run";

export interface StepRow {
  id: string;
  label: string;
  status: StepStatus;
  /** Why it stands where it does, in plain words. */
  reason?: string;
  /** The raw text behind it (a command, a download address, a tool's output),
   *  kept behind "Show details" and never shown as the message. */
  detail?: string;
}

export interface StepListHandle {
  root: HTMLElement;
  /** Show these rows (a new plan, or the start of a run). Rows already on
   *  screen for the same steps are repainted in place, not rebuilt. */
  set(rows: readonly StepRow[]): void;
  /** Change one row in place, or add it at the end when it is new. The other
   *  rows, the scroll position and keyboard focus are left alone. */
  update(row: StepRow): void;
  /** How many rows are in each state right now. */
  count(status: StepStatus): number;
  readonly size: number;
}

// Each state is an icon and a word, never a glyph or colour alone.
const MARKS: Record<StepStatus, { tone: string; icon: IconName; word: string }> = {
  todo: { tone: "pending", icon: "minus", word: "To do" },
  "already-done": { tone: "ok", icon: "check", word: "Already done" },
  running: { tone: "running", icon: "refresh", word: "Running" },
  ok: { tone: "ok", icon: "check", word: "Done" },
  failed: { tone: "failed", icon: "x", word: "Failed" },
  skipped: { tone: "pending", icon: "minus", word: "Skipped" },
  "would-run": { tone: "pending", icon: "arrow-right", word: "Would run" },
};

interface RowView {
  row: StepRow;
  item: HTMLLIElement;
  mark: HTMLElement;
  label: HTMLElement;
  reason: HTMLElement;
  details: HTMLDetailsElement;
  raw: HTMLElement;
}

/**
 * A list of the steps in a plan or a run, shared by every flow that works
 * through steps one at a time. A row's state changes in place as events arrive,
 * so a long run can be watched without the list being rebuilt (which would drop
 * keyboard focus and close any open "Show details").
 */
export function StepList(label: string): StepListHandle {
  const root = el("ul", "step-list");
  root.setAttribute("aria-label", label);
  const views = new Map<string, RowView>();

  const paint = (view: RowView, row: StepRow): void => {
    const mark = MARKS[row.status];
    view.row = row;
    view.item.dataset.status = row.status;
    view.item.dataset.tone = mark.tone;
    if (row.status === "running") view.item.setAttribute("aria-current", "step");
    else view.item.removeAttribute("aria-current");
    view.mark.replaceChildren(icon(mark.icon), el("span", "step-word", mark.word));
    if (view.label.textContent !== row.label) view.label.textContent = row.label;
    const reason = row.reason ?? "";
    if (view.reason.textContent !== reason) view.reason.textContent = reason;
    view.reason.hidden = reason === "";
    const detail = row.detail ?? "";
    if (view.raw.textContent !== detail) view.raw.textContent = detail;
    view.details.hidden = detail === "";
    if (detail === "") view.details.open = false;
  };

  const build = (row: StepRow): RowView => {
    const item = el("li", "step-row");
    item.dataset.step = row.id;
    const mark = el("span", "step-mark");
    const text = el("div", "step-text");
    const name = el("span", "step-label");
    const reason = el("span", "step-reason");
    // A step's own disclosure, not a progress readout: the progress panel is
    // the live region that announces each step.
    const details = el("details", "step-details");
    const summary = el("summary", "", "Show details");
    summary.append(el("span", "visually-hidden", ` for ${row.label}`));
    const raw = el("pre", "step-raw");
    details.append(summary, raw);
    text.append(name, reason, details);
    item.append(mark, text);
    const view: RowView = { row, item, mark, label: name, reason, details, raw };
    paint(view, row);
    return view;
  };

  return {
    root,
    get size() {
      return views.size;
    },
    set(rows) {
      // The same steps in the same order (a run starting from its plan): repaint
      // them where they are, so nothing on screen is torn down.
      const same =
        rows.length === views.size && [...views.keys()].every((id, i) => rows[i]?.id === id);
      if (same) {
        for (const row of rows) {
          const view = views.get(row.id);
          if (view) paint(view, row);
        }
        return;
      }
      views.clear();
      for (const row of rows) views.set(row.id, build(row));
      root.replaceChildren(...[...views.values()].map((v) => v.item));
    },
    update(row) {
      const view = views.get(row.id);
      if (view) {
        paint(view, row);
        return;
      }
      const made = build(row);
      views.set(row.id, made);
      root.append(made.item);
    },
    count(status) {
      let n = 0;
      for (const view of views.values()) if (view.row.status === status) n++;
      return n;
    },
  };
}

/** "no apps selected" → "No apps selected". */
const sentence = (text: string | undefined): string | undefined =>
  text ? text.charAt(0).toUpperCase() + text.slice(1) : text;

/** A step event as a row, for every flow that runs steps (a device over a USB
 *  cable, this device). A failure's raw output is never the message. */
export function stepEventRow(event: SetupStepEvent): StepRow {
  const base = { id: event.id, label: event.label };
  switch (event.status) {
    case "running":
      return { ...base, status: "running" };
    case "ok":
      return { ...base, status: "ok", reason: sentence(event.detail) };
    case "skipped":
      return { ...base, status: "skipped", reason: sentence(event.detail) };
    case "would-run":
      return {
        ...base,
        status: "would-run",
        reason: "Would run in a real setup.",
        detail: event.detail,
      };
    case "failed":
      // A cancel is already in plain words; anything else is the tool's output.
      return event.detail?.startsWith("Cancelled")
        ? { ...base, status: "failed", reason: event.detail }
        : {
            ...base,
            status: "failed",
            reason: "This step failed. The other steps carried on.",
            detail: event.detail,
          };
  }
}
