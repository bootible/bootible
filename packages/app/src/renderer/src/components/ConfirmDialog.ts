import { el } from "../lib/dom";
import { uid } from "./Field";

export interface ConfirmDialogOptions {
  /** The question, e.g. "Delete this profile?". */
  title: string;
  /** What will happen. Text, or nodes when part of it needs emphasis. */
  body: string | Node[];
  /** A closing line under the body, e.g. "This can't be undone." */
  warning?: string;
  /** The confirm button, naming the action: "Delete profile". */
  confirmLabel: string;
  cancelLabel?: string;
  /** The action destroys something: the confirm button takes the danger style. */
  danger?: boolean;
}

/**
 * Ask before doing something, in a native modal `<dialog>` (the focus trap,
 * Escape and the inert background come from the browser). Cancel has focus when
 * it opens, so Enter or Escape never confirms. Resolves true only when the
 * confirm button is pressed; false for Cancel, Escape, or when modal dialogs
 * aren't available (an unanswered question is a no).
 */
export function confirmDialog(o: ConfirmDialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = el("dialog", "media-dialog confirm-dialog");
    const title = el("h2", "media-dialog-title", o.title);
    title.id = uid("confirm-title");
    dialog.setAttribute("aria-labelledby", title.id);

    const body = el("p", "media-dialog-body");
    body.id = uid("confirm-body");
    if (typeof o.body === "string") body.textContent = o.body;
    else body.append(...o.body);
    dialog.setAttribute("aria-describedby", body.id);
    dialog.append(title, body);
    if (o.warning) dialog.append(el("p", "media-dialog-warn", o.warning));

    const actions = el("div", "media-dialog-actions");
    const cancel = el("button", "btn-ghost", o.cancelLabel ?? "Cancel");
    cancel.type = "button";
    cancel.dataset.action = "cancel";
    const confirm = el("button", o.danger ? "media-danger-btn" : "btn-primary", o.confirmLabel);
    confirm.type = "button";
    confirm.dataset.action = "confirm";
    actions.append(cancel, confirm);
    dialog.append(actions);

    // Return focus to whatever opened the dialog.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let answer = false;
    const finish = (): void => {
      dialog.remove();
      if (opener?.isConnected) opener.focus();
      resolve(answer);
    };
    cancel.addEventListener("click", () => dialog.close());
    confirm.addEventListener("click", () => {
      answer = true;
      dialog.close();
    });
    // Escape and close() both end here.
    dialog.addEventListener("close", finish);

    document.body.append(dialog);
    if (typeof dialog.showModal !== "function") {
      finish();
      return;
    }
    dialog.showModal();
    cancel.focus();
  });
}
