import { browserApps } from "@bootible/core/browser";
import { el } from "../lib/dom";
import { Field } from "./Field";

/**
 * A "Default browser" <select> listing the browsers the user actually selected to
 * install (Chrome / Firefox / Opera) plus "Don't change". Shared by the ROG account
 * screen and the Deck device-setup screen. Returns null when no browser is selected
 * — there's nothing to choose, so the caller skips the whole section.
 */
export function defaultBrowserSelect(
  selectedAppIds: string[],
  current: string | undefined,
  onChange: (id: string | undefined) => void,
): HTMLSelectElement | null {
  const browsers = browserApps().filter((b) => selectedAppIds.includes(b.id));
  if (browsers.length === 0) return null;
  const sel = el("select", "form-control");
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "Don't change";
  sel.append(none);
  for (const b of browsers) {
    const o = document.createElement("option");
    o.value = b.id;
    o.textContent = b.name;
    if (current === b.id) o.selected = true;
    sel.append(o);
  }
  sel.addEventListener("change", () => onChange(sel.value || undefined));
  return sel;
}

/**
 * The same select as a labelled Field, ready to drop into a Section. `help`
 * says how the device applies the choice (it differs per platform). Null when
 * no browser is selected.
 */
export function defaultBrowserField(
  selectedAppIds: string[],
  current: string | undefined,
  onChange: (id: string | undefined) => void,
  help?: string,
): HTMLElement | null {
  const sel = defaultBrowserSelect(selectedAppIds, current, onChange);
  if (!sel) return null;
  return Field({
    label: "Default browser",
    control: sel,
    help,
    className: "span-all field-stack",
  }).root;
}
