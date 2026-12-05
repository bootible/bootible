import { el } from "../lib/dom";
import { icon } from "../lib/icons";

export type FieldControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export interface FieldOptions<C extends FieldControl = FieldControl> {
  /** The visible label. A field is never named by its placeholder alone. */
  label: string;
  /** The native control. The field gives it an id and wires the label to it. */
  control: C;
  /** A hint shown under the control and read with it. */
  help?: string;
  /** An initial validation error. */
  error?: string;
  /** The control's id. Defaults to the control's own id, or a generated one. */
  id?: string;
  /** Nodes placed beside the control on its row (a reveal button, an Edit link). */
  adornments?: HTMLElement[];
  /** Extra classes on the wrapper, e.g. "span-all" inside a Section grid. */
  className?: string;
}

export interface FieldHandle<C extends FieldControl = FieldControl> {
  root: HTMLElement;
  control: C;
  /** Show a validation error (linked to the control and announced), or clear it
   *  with null. */
  setError(message: string | null): void;
  /** The current error, or null. */
  error(): string | null;
}

let nextId = 0;
/** A document-unique id for wiring labels and descriptions. */
export function uid(prefix: string): string {
  nextId += 1;
  return `${prefix}-${nextId}`;
}

/**
 * A labelled form field: a real `<label for>`, optional help, and a validation
 * message tied to the control with `aria-describedby` and `aria-invalid`. Every
 * input, select and textarea in the app goes through this, so a filled field
 * still says what it is and an error is announced with the field it belongs to.
 */
export function Field<C extends FieldControl>(o: FieldOptions<C>): FieldHandle<C> {
  const control = o.control;
  const id = o.id ?? (control.id || uid("field"));
  control.id = id;

  const root = el("div", `form-field${o.className ? ` ${o.className}` : ""}`);
  const label = el("label", "form-field-label", o.label);
  label.htmlFor = id;

  const row = el("div", "form-field-control");
  row.append(control, ...(o.adornments ?? []));
  root.append(label, row);

  let help: HTMLElement | null = null;
  if (o.help) {
    help = el("p", "form-field-help", o.help);
    help.id = `${id}-help`;
    root.append(help);
  }

  const errorEl = el("p", "form-field-error");
  errorEl.id = `${id}-error`;
  errorEl.hidden = true;
  const errorText = el("span", "form-field-error-text");
  errorEl.append(icon("warning"), errorText);
  root.append(errorEl);

  let current: string | null = null;
  const setError = (message: string | null): void => {
    current = message || null;
    errorText.textContent = current ?? "";
    errorEl.hidden = current === null;
    root.classList.toggle("is-invalid", current !== null);
    if (current === null) control.removeAttribute("aria-invalid");
    else control.setAttribute("aria-invalid", "true");
    const described = [help?.id, current === null ? undefined : errorEl.id].filter(Boolean);
    if (described.length) control.setAttribute("aria-describedby", described.join(" "));
    else control.removeAttribute("aria-describedby");
  };
  setError(o.error ?? null);

  return { root, control, setError, error: () => current };
}

/** A text-like `<input>` in the app's input style, for use as a Field control. */
export function textInput(type = "text"): HTMLInputElement {
  const input = el("input", "form-control");
  input.type = type;
  input.autocomplete = "off";
  input.spellcheck = false;
  return input;
}
