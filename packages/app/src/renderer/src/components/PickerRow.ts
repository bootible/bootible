import { el } from "../lib/dom";
import { withIcon } from "../lib/icons";

export interface PickerRowOptions {
  label: string;
  desc: string;
  count: number;
  /** Open the picker this row stands for. */
  onOpen(): void;
}

export interface PickerRowElement extends HTMLElement {
  /** Update the "(N)" in the button after the selection changed. */
  setCount(count: number): void;
}

/** A full-width "Choose X (N)" row that opens the shared picker screen on one
 *  list. The same row on every device; the count describes that list only. */
export function PickerRow(o: PickerRowOptions): PickerRowElement {
  const row = el("div", "option-row picker-row");
  const text = el("div", "option-text");
  text.append(el("div", "option-name", o.label), el("div", "option-desc", o.desc));
  const pick = el("button", "link-button");
  pick.type = "button";
  pick.dataset.action = "open-picker";
  const caption = el("span", "");
  pick.append(caption);
  withIcon(pick, "arrow-right", "after");
  pick.addEventListener("click", () => o.onOpen());
  const setCount = (count: number): void => {
    caption.textContent = `Choose ${o.label.toLowerCase()} (${count})`;
  };
  setCount(o.count);
  text.append(pick);
  row.append(text);
  return Object.assign(row, { setCount });
}
