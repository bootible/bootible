// Shared auth primitives used by the welcome / sync-key / two-factor steps: the
// cloud IPC handle, the pending lock, and the message and field-error surfaces.
export const cloud = window.bootible?.cloud;

const CONTROLS = "button, input, select, textarea";

/**
 * Disable every control under `root` while an async action runs, and show a
 * spinner on the button that started it. With the whole form disabled, Enter
 * cannot submit twice and a second button cannot start a competing request.
 * Focus returns to the button afterwards (a disabled control drops it).
 */
export async function withPending<T>(
  root: HTMLElement | null | undefined,
  btn: HTMLButtonElement | null | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const locked: (HTMLButtonElement | HTMLInputElement)[] = [];
  for (const control of root?.querySelectorAll<HTMLButtonElement | HTMLInputElement>(CONTROLS) ??
    []) {
    if (control.disabled) continue;
    control.disabled = true;
    locked.push(control);
  }
  if (btn && !locked.includes(btn) && !btn.disabled) {
    btn.disabled = true;
    locked.push(btn);
  }
  root?.setAttribute("aria-busy", "true");
  btn?.classList.add("busy");
  try {
    return await fn();
  } finally {
    for (const control of locked) control.disabled = false;
    root?.removeAttribute("aria-busy");
    btn?.classList.remove("busy");
    if (btn?.isConnected && (!document.activeElement || document.activeElement === document.body)) {
      btn.focus({ preventScroll: true });
    }
  }
}

/** True while `root` is locked by withPending. */
export function isPending(root: HTMLElement | null | undefined): boolean {
  return root?.getAttribute("aria-busy") === "true";
}

export type MessageKind = "error" | "status";

/**
 * Show a message for a form: `#<scope>-error` (an alert, the danger style) for
 * a failure, `#<scope>-status` (a polite status, the success style) for good or
 * neutral news such as "Reset link sent". Only one shows at a time; null clears.
 */
export function setMessage(scope: string, kind: MessageKind, text: string | null): void {
  for (const k of ["error", "status"] as const) {
    const node = document.getElementById(`${scope}-${k}`);
    if (!node) continue;
    const mine = k === kind && !!text;
    node.textContent = mine ? text : "";
    node.hidden = !mine;
  }
}

export function clearMessage(scope: string): void {
  setMessage(scope, "error", null);
}

/**
 * Show a validation error under one input, linked to it: the input's
 * `aria-describedby` already names `#<id>-error`, and `aria-invalid` is set
 * while there is one. Null clears it.
 */
export function fieldError(inputId: string, text: string | null): void {
  const input = document.getElementById(inputId);
  const node = document.getElementById(`${inputId}-error`);
  if (node) {
    node.textContent = text ?? "";
    node.hidden = !text;
  }
  if (text) input?.setAttribute("aria-invalid", "true");
  else input?.removeAttribute("aria-invalid");
}

/** Copy text to the clipboard, with "Copied" on the button for a moment. A
 *  failure is reported in `scope`: the screen the user is on. */
export async function copyToClipboard(
  text: string,
  btn: HTMLButtonElement,
  scope: string,
): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    const original = btn.dataset.label ?? btn.textContent ?? "";
    btn.dataset.label = original;
    btn.textContent = "Copied";
    setTimeout(() => {
      btn.textContent = original;
    }, 1500);
  } catch {
    setMessage(scope, "error", "Couldn't copy. Select the text and copy it yourself.");
  }
}

/** The key inside an otpauth:// URI, grouped in fours for typing by hand. */
export function secretFromTotpUri(uri: string): string {
  try {
    const secret = new URL(uri).searchParams.get("secret") ?? "";
    return secret.replace(/(.{4})(?=.)/g, "$1 ");
  } catch {
    return "";
  }
}

function isShown(node: HTMLElement): boolean {
  return !node.closest("[hidden]") && !node.hasAttribute("disabled");
}

// Esc on an account screen presses its Cancel (the visible `[data-cancel]`
// button), the same as clicking it. A dialog or the account menu handles its own
// Esc, and those live outside the views.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const view = document.body.dataset.view ?? "";
  const root = document.querySelector<HTMLElement>(`.view[data-view="${view}"]`);
  if (!root) return;
  // Focus elsewhere in the window (the header, a dialog) is not this screen's Esc.
  const target = event.target;
  if (target instanceof Node && target !== document.body && !root.contains(target)) return;
  const cancel = Array.from(root.querySelectorAll<HTMLElement>("[data-cancel]")).find(isShown);
  if (!cancel) return;
  event.preventDefault();
  cancel.click();
});
