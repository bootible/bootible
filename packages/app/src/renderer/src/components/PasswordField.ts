import { el } from "../lib/dom";
import { icon } from "../lib/icons";
import { Field } from "./Field";
import { StatusMessage } from "./StatusMessage";
import { ToggleRow } from "./ToggleRow";

export interface PasswordFieldOptions {
  value: string;
  /** The visible label. Defaults to "Password". */
  label?: string;
  placeholder?: string;
  /** A hint under the input, e.g. "Leave blank for none". */
  help?: string;
  /** The input's id, for callers that sync it with state by id. */
  id?: string;
  /** The warning shown while a password is typed and will be written to the
   *  media in plaintext. Pass `false` where the secret never leaves this PC. */
  plaintextWarning?: string | false;
  /** When true, the password is set on the device during setup rather than saved
   *  here — the input is hidden and nothing is baked onto the USB. */
  deferred?: boolean;
  /** Label for the "set it on the device" toggle. */
  deferLabel?: string;
  onChange(value: string): void;
  /** Offer "set it on the device during setup instead". Omit where the device
   *  has no such step (the option is then not shown). */
  onDeferChange?(deferred: boolean): void;
}

const DEFAULT_WARNING = "Saved in plaintext on the USB. Anyone with the stick can read it.";

/**
 * The one password input: a real label, masked entry with a Show/Hide toggle,
 * a warning while the typed password will be written to the media in plaintext
 * (the provisioning script needs it), and an optional "set it on the device
 * during setup instead" choice. The device wires what "during setup" means (the
 * Deck's provision.sh prompts; the ROG sets it on first run).
 */
export function PasswordField(o: PasswordFieldOptions): HTMLElement {
  const root = el("div", "password-field");
  const deferred = Boolean(o.deferred);

  const input = el("input", "form-control");
  input.type = "password";
  input.dataset.field = "password";
  input.autocomplete = "off";
  input.spellcheck = false;
  if (o.placeholder) input.placeholder = o.placeholder;
  input.value = o.value;
  input.hidden = deferred;

  const reveal = el("button", "password-reveal");
  reveal.type = "button";
  reveal.dataset.action = "reveal";
  const setRevealed = (shown: boolean): void => {
    input.type = shown ? "text" : "password";
    reveal.setAttribute("aria-pressed", String(shown));
    reveal.setAttribute("aria-label", shown ? "Hide password" : "Show password");
    reveal.title = shown ? "Hide password" : "Show password";
    reveal.replaceChildren(icon(shown ? "eye-off" : "eye"));
  };
  setRevealed(false);
  reveal.addEventListener("click", () => setRevealed(input.type === "password"));

  const field = Field({
    label: o.label ?? "Password",
    control: input,
    id: o.id,
    help: o.help,
    adornments: [reveal],
  });
  // Names the box it shows, so the on-screen keyboard can work it too.
  reveal.setAttribute("aria-controls", input.id);
  field.root.hidden = deferred;
  root.append(field.root);

  const warningHost = el("div", "password-warning-host");
  root.append(warningHost);
  const syncWarning = (): void => {
    const show = o.plaintextWarning !== false && !deferred && input.value !== "";
    if (!show) {
      warningHost.replaceChildren();
      return;
    }
    if (warningHost.childElementCount) return;
    const warn = StatusMessage({
      kind: "warning",
      message: o.plaintextWarning || DEFAULT_WARNING,
    });
    warn.classList.add("password-warning");
    warn.dataset.field = "warning";
    warningHost.append(warn);
  };
  syncWarning();
  input.addEventListener("input", () => {
    syncWarning();
    o.onChange(input.value);
  });

  const onDeferChange = o.onDeferChange;
  if (onDeferChange) {
    root.append(
      ToggleRow({
        label: o.deferLabel ?? "Set it on the device during setup instead",
        checked: deferred,
        data: { field: "defer" },
        className: "password-defer",
        onChange: onDeferChange,
      }),
    );
  }

  return root;
}
