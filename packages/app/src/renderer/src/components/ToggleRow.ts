import { el } from "../lib/dom";
import { uid } from "./Field";

export interface ToggleRowOptions {
  label: string;
  checked: boolean;
  desc?: string;
  /** A "what it changes" line under the description. */
  changes?: string;
  /** Called when the box is ticked or unticked. Without it the checkbox still
   *  carries `data` for a delegated handler (the ROG customise screen). */
  onChange?: (on: boolean) => void;
  /** `data-*` attributes to set on the checkbox (for delegated handlers and tests). */
  data?: Record<string, string>;
  /** The option can't be used on this device. It stays in place, greyed out. */
  disabled?: boolean;
  /** Why it is disabled (or any note that belongs to the control). Shown on its
   *  own line and read with the checkbox. */
  reason?: string;
  /** Extra nodes under the row (a floor warning, an "open picker" button, …).
   *  They sit outside the label, so a button here doesn't tick the box. */
  extra?: HTMLElement[];
  /** Extra classes on the row, e.g. "span-all" to span both Section columns. */
  className?: string;
}

/**
 * The one checkbox row: a `<label>` wrapping the checkbox, its name and its
 * description, so the box has an accessible name and clicking the text ticks
 * it. A disabled row stays in place with its reason on a line of its own.
 * Every toggle in the app (customise rows, Deck config, streaming, remote
 * access, static IP, password deferral) is this component.
 */
export function ToggleRow(o: ToggleRowOptions): HTMLElement {
  const row = el(
    "div",
    `option-row toggle-row${o.checked ? "" : " is-off"}${o.disabled ? " is-disabled" : ""}${
      o.className ? ` ${o.className}` : ""
    }`,
  );
  const label = el("label", "toggle-row-label");
  const cb = el("input", "option-check");
  cb.type = "checkbox";
  cb.checked = o.checked;
  cb.disabled = Boolean(o.disabled);
  if (o.data) for (const [k, v] of Object.entries(o.data)) cb.dataset[k] = v;
  cb.addEventListener("change", () => {
    row.classList.toggle("is-off", !cb.checked);
    o.onChange?.(cb.checked);
  });

  const text = el("span", "option-text");
  text.append(el("span", "option-name", o.label));
  if (o.desc) text.append(el("span", "option-desc", o.desc));
  if (o.changes) text.append(el("span", "option-changes", o.changes));
  label.append(cb, text);
  row.append(label);

  if (o.reason || o.extra?.length) {
    const below = el("div", "toggle-row-extra");
    if (o.reason) {
      const reason = el("p", "toggle-row-reason", o.reason);
      reason.id = uid("toggle-reason");
      cb.setAttribute("aria-describedby", reason.id);
      below.append(reason);
    }
    if (o.extra) below.append(...o.extra);
    row.append(below);
  }
  return row;
}
