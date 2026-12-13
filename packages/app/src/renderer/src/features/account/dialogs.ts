// The account space's dialogs: one that asks for something typed (a password, a
// code) and stays open until the change goes through, and one that shows codes
// once and waits to be told they are saved.
import { uid } from "../../components/Field";
import { PasswordField } from "../../components/PasswordField";
import { statusLine } from "../../components/StatusMessage";
import { el } from "../../lib/dom";
import { AccountError, failureText } from "./port";

export interface AskField {
  key: string;
  label: string;
  /** What the browser and a password manager should offer for it. */
  kind:
    | "current-password"
    | "new-password"
    | "code"
    | "email"
    /** A sync passphrase. Hidden like a password, but it is not the account's. */
    | "passphrase"
    | "recovery-code";
  help?: string;
}

/** A change that did not go through, and the field to go back to. */
export interface AskProblem {
  problem: string;
  field?: string;
}

export interface AskOptions<T> {
  title: string;
  body?: string;
  /** Shown above the fields: the code to scan, say. */
  extra?: HTMLElement[];
  fields: AskField[];
  submitLabel: string;
  cancelLabel?: string;
  /** The change destroys something: the submit button takes the danger style. */
  danger?: boolean;
  /** Said while the change is being made, when it takes a moment. */
  working?: string;
  /** Said when the server turns the change down without saying why. */
  refused: string;
  /** Make the change with what was typed. */
  submit(values: Record<string, string>): Promise<{ done: T } | AskProblem>;
  /** Undo what opening this dialog started, when it is closed without submitting. */
  onCancel?(): Promise<void>;
}

/**
 * Ask for something typed, in a modal dialog. It stays open while the change is
 * made and when it is turned down, so a wrong password is fixed in place.
 * Resolves with what `submit` made, or null when the dialog was closed. A
 * sign-in that has ended rejects with the AccountError, for the section to act on.
 */
export function ask<T>(o: AskOptions<T>): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const dialog = el("dialog", "media-dialog account-dialog");
    const form = el("form", "account-dialog-form");
    form.noValidate = true;
    const title = el("h2", "media-dialog-title", o.title);
    title.id = uid("ask-title");
    dialog.setAttribute("aria-labelledby", title.id);
    form.append(title);
    if (o.body) {
      const body = el("p", "media-dialog-body", o.body);
      body.id = uid("ask-body");
      dialog.setAttribute("aria-describedby", body.id);
      form.append(body);
    }
    if (o.extra) form.append(...o.extra);

    const inputs = new Map<string, HTMLInputElement>();
    for (const f of o.fields) {
      const field = PasswordField({
        value: "",
        label: f.label,
        help: f.help,
        plaintextWarning: false,
        onChange: () => {},
      });
      const input = field.querySelector<HTMLInputElement>("input");
      if (!input) continue;
      input.name = f.key;
      input.required = true;
      if (f.kind === "code" || f.kind === "email") {
        // Neither is a secret from the person typing it.
        input.type = f.kind === "email" ? "email" : "text";
        input.inputMode = f.kind === "email" ? "email" : "numeric";
        input.autocomplete = f.kind === "email" ? "email" : "one-time-code";
        field.querySelector(".password-reveal")?.remove();
      } else if (f.kind === "recovery-code") {
        input.type = "text";
        input.autocomplete = "off";
        input.autocapitalize = "characters";
        input.spellcheck = false;
        field.querySelector(".password-reveal")?.remove();
      } else if (f.kind === "passphrase") {
        // Not the account's password: a password manager should not fill or keep it.
        input.autocomplete = "off";
      } else {
        input.autocomplete = f.kind;
      }
      inputs.set(f.key, input);
      form.append(field);
    }

    const line = el("div", "account-dialog-status");
    const status = statusLine(line);
    const actions = el("div", "media-dialog-actions");
    const cancel = el("button", "btn-ghost", o.cancelLabel ?? "Cancel");
    cancel.type = "button";
    cancel.dataset.action = "cancel";
    const submit = el("button", o.danger ? "media-danger-btn" : "btn-primary", o.submitLabel);
    submit.type = "submit";
    submit.dataset.action = "submit";
    actions.append(cancel, submit);
    form.append(line, actions);
    dialog.append(form);

    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let outcome: { done: T } | { failed: unknown } | null = null;
    let busy = false;
    const setBusy = (on: boolean): void => {
      busy = on;
      submit.disabled = on;
      cancel.disabled = on;
    };
    const complain = (message: string, key?: string): void => {
      for (const input of inputs.values()) input.removeAttribute("aria-invalid");
      status.set({ kind: "error", message });
      const input = (key && inputs.get(key)) || inputs.values().next().value;
      input?.setAttribute("aria-invalid", "true");
      input?.focus();
    };

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (busy) return;
      const values: Record<string, string> = {};
      for (const f of o.fields) {
        const typed = inputs.get(f.key)?.value ?? "";
        const trims = f.kind === "code" || f.kind === "email" || f.kind === "recovery-code";
        values[f.key] = trims ? typed.trim() : typed;
        if (!values[f.key]) {
          complain(`Enter ${f.label.charAt(0).toLowerCase()}${f.label.slice(1)}.`, f.key);
          return;
        }
      }
      status.set({ kind: "loading", message: o.working });
      setBusy(true);
      void o.submit(values).then(
        (result) => {
          setBusy(false);
          if ("done" in result) {
            outcome = result;
            dialog.close();
            return;
          }
          complain(result.problem, result.field);
        },
        (error: unknown) => {
          setBusy(false);
          if (error instanceof AccountError && error.kind === "signed-out") {
            outcome = { failed: error };
            dialog.close();
            return;
          }
          complain(failureText(error, o.refused));
        },
      );
    });
    cancel.addEventListener("click", () => dialog.close());
    // Escape while the change is being made would leave it half told.
    dialog.addEventListener("cancel", (event) => {
      if (busy) event.preventDefault();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (opener?.isConnected) opener.focus();
      if (outcome && "failed" in outcome) {
        reject(outcome.failed);
        return;
      }
      if (outcome) {
        resolve(outcome.done);
        return;
      }
      // Closed without an answer: undo what was started, then say so.
      void (o.onCancel?.() ?? Promise.resolve()).then(
        () => resolve(null),
        () => resolve(null),
      );
    });

    document.body.append(dialog);
    if (typeof dialog.showModal !== "function") {
      dialog.dispatchEvent(new Event("close"));
      return;
    }
    dialog.showModal();
    inputs.values().next().value?.focus();
  });
}

export interface CodesOptions {
  title: string;
  body: string;
  codes: string[];
  /** The buttons' words, when there is one code and not several. */
  copyLabel?: string;
  savedLabel?: string;
}

/**
 * Show codes that are shown only once. Escape does not close it: the person
 * says they have saved them, and only then does it go.
 */
export function showCodes(o: CodesOptions): Promise<void> {
  return new Promise((resolve) => {
    const dialog = el("dialog", "media-dialog account-dialog");
    const title = el("h2", "media-dialog-title", o.title);
    title.id = uid("codes-title");
    dialog.setAttribute("aria-labelledby", title.id);
    const body = el("p", "media-dialog-body", o.body);
    body.id = uid("codes-body");
    dialog.setAttribute("aria-describedby", body.id);

    // One code (the recovery code) is shown whole on one line; a set (backup codes) in two columns.
    const list = el(
      "ul",
      o.codes.length === 1 ? "account-codes account-codes-single" : "account-codes",
    );
    list.append(...o.codes.map((code) => el("li", "account-code", code)));

    const line = el("div", "account-dialog-status");
    const status = statusLine(line);
    const actions = el("div", "media-dialog-actions");
    const copy = el("button", "btn-ghost", o.copyLabel ?? "Copy codes");
    copy.type = "button";
    copy.dataset.action = "copy";
    copy.addEventListener("click", () => {
      void navigator.clipboard.writeText(o.codes.join("\n")).then(
        () => status.set({ kind: "success", message: "Copied." }),
        () =>
          status.set({
            kind: "error",
            message: "Couldn't copy. Select and copy it yourself.",
          }),
      );
    });
    const done = el("button", "btn-primary", o.savedLabel ?? "I've saved them");
    done.type = "button";
    done.dataset.action = "saved";
    done.addEventListener("click", () => dialog.close());
    actions.append(copy, done);
    dialog.append(title, body, list, line, actions);

    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.addEventListener("cancel", (event) => event.preventDefault());
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (opener?.isConnected) opener.focus();
      resolve();
    });
    document.body.append(dialog);
    if (typeof dialog.showModal !== "function") {
      dialog.dispatchEvent(new Event("close"));
      return;
    }
    dialog.showModal();
    copy.focus();
  });
}
