import { el } from "../lib/dom";
import { icon } from "../lib/icons";

export interface CompletionOptions {
  title: string;
  nextSteps: string;
  extra?: HTMLElement;
  /** Read-out rows under the title: what was done, skipped and failed. */
  facts?: readonly (readonly [string, string])[];
  /** "attention" when the work ended but not cleanly (some steps failed, or it
   *  was stopped part-way): the panel says so and is not shown as a success. */
  tone?: "success" | "attention";
}

export interface CompletionPanelHandle {
  root: HTMLElement;
  /** Show the panel: what was made, and what to do with it on this device. */
  show(o: CompletionOptions): void;
  hide(): void;
  /** Where the caller puts its secondary actions (Eject). */
  actions: HTMLElement;
  /** A slot above the extras for the caller's own status line (eject status). */
  status: HTMLElement;
  readonly shown: boolean;
}

/**
 * The shared completion panel (ui-ux standard §4.6): every successful write,
 * copy, save or setup ends here, never in a progress caption. It holds a title,
 * optional read-out rows, the device-specific next steps, the caller's secondary
 * actions (Eject, or putting settings back) and an optional extra block (the
 * shared "Find my device"). The title carries an icon for how it ended, so the
 * outcome never rests on colour, and takes focus when the panel appears, so the
 * result is announced.
 */
export function CompletionPanel(): CompletionPanelHandle {
  const root = el("section", "media-complete");
  root.hidden = true;
  const title = el("h2", "media-complete-title");
  title.tabIndex = -1;
  const facts = el("dl", "media-complete-facts");
  const next = el("p", "media-complete-next");
  const actions = el("div", "media-complete-actions");
  const status = el("div", "media-complete-status");
  const extra = el("div", "media-complete-extra");
  root.append(title, facts, next, actions, status, extra);

  return {
    root,
    actions,
    status,
    get shown() {
      return !root.hidden;
    },
    show(o) {
      const tone = o.tone ?? "success";
      root.dataset.tone = tone;
      title.replaceChildren(
        icon(tone === "success" ? "check" : "warning"),
        el("span", "media-complete-title-text", o.title),
      );
      facts.replaceChildren(
        ...(o.facts ?? []).flatMap(([key, value]) => [el("dt", "", key), el("dd", "", value)]),
      );
      next.textContent = o.nextSteps;
      extra.replaceChildren();
      if (o.extra) extra.append(o.extra);
      root.hidden = false;
      title.focus();
    },
    hide() {
      root.hidden = true;
      extra.replaceChildren();
    },
  };
}
