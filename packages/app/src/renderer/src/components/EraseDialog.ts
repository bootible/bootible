import { el } from "../lib/dom";
import { confirmDialog } from "./ConfirmDialog";

export interface EraseDialogOptions {
  /** "Erase this drive?" */
  title: string;
  /** The drive, named: model, size and letters. Shown in bold. */
  target: string;
  /** What happens after the erase, e.g. "then your setup files are copied to it". */
  consequence: string;
  /** The danger button, naming the action: "Erase and copy". */
  confirmLabel: string;
}

/**
 * Ask before erasing a drive: the shared ConfirmDialog, worded for an erase. It
 * names the drive and states that everything on it is erased (ui-ux standard
 * §4.5). Cancel has focus when it opens, so Enter or Escape never erases.
 * Resolves true only when the danger button is pressed.
 */
export function confirmErase(o: EraseDialogOptions): Promise<boolean> {
  return confirmDialog({
    title: o.title,
    body: [
      document.createTextNode("Everything on "),
      el("strong", "", o.target),
      document.createTextNode(` will be erased, ${o.consequence}.`),
    ],
    warning: "This can't be undone.",
    confirmLabel: o.confirmLabel,
    danger: true,
  });
}
