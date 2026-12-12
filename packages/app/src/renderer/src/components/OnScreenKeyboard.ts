import { isTextBox, TYPE_EVENT } from "../lib/controller";
import { el } from "../lib/dom";
import { icon } from "../lib/icons";
import {
  afterTyping,
  deleteBack,
  type FieldKind,
  insert,
  type Key,
  kindOf,
  layout,
  moveCaret,
  nextShift,
  PAD_LABEL,
  type Page,
  type Shift,
  shown,
  type Text,
  typed,
} from "../lib/keyboard";

/** A box the keyboard types into. */
export type TextBox = HTMLInputElement | HTMLTextAreaElement;

/** The root element's mark while the keyboard is open; the page makes room for it. */
export const KEYBOARD_MARK = "keyboard";
/** The keyboard's height, for the room the page leaves under its content. */
export const KEYBOARD_HEIGHT = "--keyboard-height";
/** The gap kept between the box being typed in and the keyboard's top edge. */
const GAP = 16;

let current: { field: TextBox; close(refocus: boolean): void } | null = null;

/** The Show or Hide button of a password box: it names the box in aria-controls. */
function revealOf(field: TextBox): HTMLButtonElement | null {
  if (!field.id) return null;
  const toggles = field.ownerDocument.querySelectorAll<HTMLButtonElement>(
    "button[aria-controls][aria-pressed]",
  );
  return (
    [...toggles].find((b) => b.getAttribute("aria-controls")?.split(/\s+/).includes(field.id)) ??
    null
  );
}

/** What the box is called, as its label says. */
function nameOf(field: TextBox): string {
  const label = field.labels?.[0]?.textContent?.replace(/\s+/g, " ").trim();
  return label || field.getAttribute("aria-label") || field.placeholder || "Text";
}

/** The region that scrolls the box: the nearest one that can, or the page. */
function scrollerOf(field: TextBox): Element | null {
  const win = field.ownerDocument.defaultView;
  for (let at = field.parentElement; at; at = at.parentElement) {
    const flow = win?.getComputedStyle(at).overflowY;
    if ((flow === "auto" || flow === "scroll") && at.scrollHeight > at.clientHeight) return at;
  }
  return field.ownerDocument.scrollingElement;
}

/**
 * How far to scroll so the box sits above the keyboard: positive is down the
 * page. A box taller than the room left keeps its top edge in view.
 */
export function scrollToShow(
  box: { top: number; bottom: number },
  windowHeight: number,
  keyboardHeight: number,
): number {
  const bottom = windowHeight - keyboardHeight - GAP;
  if (box.bottom > bottom) return Math.min(box.bottom - bottom, box.top - GAP);
  if (box.top < GAP) return box.top - GAP;
  return 0;
}

function keyId(key: Key): string {
  return key.action.kind === "char" ? `char:${key.action.text}` : key.action.kind;
}

/** Close the open keyboard, if there is one. With `refocus`, focus goes back to its box. */
export function closeKeyboard(refocus = true): void {
  current?.close(refocus);
}

/** The box the open keyboard types into, if one is open. */
export function keyboardField(): TextBox | null {
  return current?.field ?? null;
}

/**
 * Open the on-screen keyboard for a text box: a modal panel along the bottom of
 * the window, so the controller's D-pad stays on its keys and the box is
 * scrolled to sit above it. Each key press changes the box's value and sends the
 * same `beforeinput` and `input` events typing would, so the screen's own
 * checks and state follow. B, Escape, Done or a key on a real keyboard closes
 * it, and focus goes back to the box.
 */
export function openKeyboard(field: TextBox): void {
  closeKeyboard(false);
  const doc = field.ownerDocument;
  const win = doc.defaultView;
  const root = doc.documentElement;
  const reveal = revealOf(field);
  const kind: FieldKind = kindOf({
    tagName: field.tagName,
    type: field.type,
    inputMode: field.inputMode,
    password: field.type === "password" || reveal !== null,
  });
  const start = field.value;
  // Typing carries on from the end of what is there; the cursor keys move back.
  let text: Text = { value: start, caret: start.length };
  let page: Page = "letters";
  let shift: Shift = "off";
  let refocus = true;

  const name = nameOf(field);
  const dialog = el("dialog", "osk");
  dialog.setAttribute("aria-label", `Keyboard for ${name}`);
  dialog.dataset.kind = kind;
  const top = el("div", "osk-top");
  const label = el("p", "osk-label", name);
  label.setAttribute("aria-hidden", "true");
  const preview = el("p", "osk-preview");
  top.append(label, preview);
  const rows = el("div", "osk-rows");
  dialog.append(top, rows);

  const masked = (): boolean => kind === "password" && field.type === "password";

  function paintPreview(): void {
    const chars = [...text.value];
    const before = text.value.slice(0, text.caret);
    const at = [...before].length;
    const cursor = el("span", "osk-caret");
    cursor.setAttribute("aria-hidden", "true");
    preview.replaceChildren(
      shown(before, masked()),
      cursor,
      shown(chars.slice(at).join(""), masked()),
    );
  }

  function placeCaret(): void {
    // An email or number box has no cursor a page can set; the keyboard keeps its own.
    if (typeof field.selectionStart === "number") field.setSelectionRange(text.caret, text.caret);
  }

  function change(next: Text | null, inputType: string, data: string | null): void {
    if (!next) return;
    const init = { bubbles: true, inputType, data };
    if (!field.dispatchEvent(new InputEvent("beforeinput", { ...init, cancelable: true }))) return;
    text = next;
    field.value = next.value;
    placeCaret();
    field.dispatchEvent(new InputEvent("input", init));
    paintPreview();
  }

  function labelKey(button: HTMLButtonElement, key: Key): void {
    const action = key.action;
    let words = key.label ?? "";
    if (action.kind === "char" && !key.label) words = typed(action.text, shift);
    if (action.kind === "shift") {
      words = shift === "lock" ? "Caps" : "Shift";
      button.setAttribute("aria-pressed", String(shift !== "off"));
    }
    if (action.kind === "reveal") {
      const showing = field.type !== "password";
      words = showing ? "Hide" : "Show";
      button.setAttribute("aria-pressed", String(showing));
    }
    const parts: Node[] = [];
    if (action.kind === "left" || action.kind === "right") {
      parts.push(icon(action.kind === "left" ? "arrow-left" : "arrow-right"));
      button.setAttribute("aria-label", words);
    } else {
      parts.push(el("span", "osk-word", words));
    }
    if (key.pad) {
      const badge = el("kbd", "osk-pad", PAD_LABEL[key.pad]);
      badge.setAttribute("aria-hidden", "true");
      parts.push(badge);
    }
    button.replaceChildren(...parts);
  }

  let drawn: { button: HTMLButtonElement; key: Key }[] = [];

  function relabel(): void {
    for (const { button, key } of drawn) labelKey(button, key);
  }

  function press(key: Key): void {
    const action = key.action;
    switch (action.kind) {
      case "char": {
        const chars = typed(action.text, shift);
        change(
          insert(text, chars, field.maxLength),
          chars === "\n" ? "insertLineBreak" : "insertText",
          chars,
        );
        const after = afterTyping(shift);
        if (after !== shift) {
          shift = after;
          relabel();
        }
        return;
      }
      case "delete":
        change(deleteBack(text), "deleteContentBackward", null);
        return;
      case "left":
      case "right":
        text = moveCaret(text, action.kind === "left" ? -1 : 1);
        placeCaret();
        paintPreview();
        return;
      case "shift":
        shift = nextShift(shift);
        relabel();
        return;
      case "symbols":
      case "letters":
        page = action.kind;
        draw(action.kind === "symbols" ? "letters" : "symbols");
        return;
      case "reveal":
        reveal?.click();
        relabel();
        paintPreview();
        return;
      case "done":
        dialog.close();
        return;
    }
  }

  /** Draw the keys for the page, and put focus on the key with this id, or the first letter. */
  function draw(focusId?: string): void {
    drawn = [];
    // Show and Hide work the box's own button; a box without one gets no such key.
    const lines = layout(kind, page).map((line) =>
      line.filter((key) => key.action.kind !== "reveal" || reveal !== null),
    );
    rows.replaceChildren(
      ...lines.map((line) => {
        const row = el("div", "osk-row");
        for (const key of line) {
          const button = el("button", key.action.kind === "done" ? "osk-key osk-done" : "osk-key");
          button.type = "button";
          button.dataset.key = keyId(key);
          if (key.width && key.width !== 1) {
            button.style.setProperty("--key-width", String(key.width));
          }
          if (key.pad) button.dataset.pad = key.pad;
          labelKey(button, key);
          button.addEventListener("click", () => press(key));
          drawn.push({ button, key });
          row.append(button);
        }
        return row;
      }),
    );
    // Letters start on Q, where the hands rest; a number pad on its first key.
    const home = kind === "number" || kind === "tel" ? drawn[0]?.button.dataset.key : "char:q";
    const target =
      drawn.find(({ button }) => button.dataset.key === focusId) ??
      drawn.find(({ button }) => button.dataset.key === home);
    target?.button.focus({ focusVisible: true } as FocusOptions);
  }

  // Tab goes round the keys and stays on them while the keyboard is open.
  // A key typed on a real keyboard means one is there: this one gets out of
  // the way and the key goes to the box.
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Tab") {
      const keys = drawn.map((d) => d.button);
      const at = keys.indexOf(event.target as HTMLButtonElement);
      const next = event.shiftKey
        ? at <= 0
          ? keys[keys.length - 1]
          : undefined
        : at === keys.length - 1
          ? keys[0]
          : undefined;
      if (next) {
        event.preventDefault();
        next.focus();
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.length === 1 || event.key === "Backspace" || event.key === "Delete") {
      dialog.close();
    }
  });

  dialog.addEventListener("close", () => {
    dialog.remove();
    delete root.dataset[KEYBOARD_MARK];
    root.style.removeProperty(KEYBOARD_HEIGHT);
    if (current?.field === field) current = null;
    // Typing then leaving a box sends "change", as it does with a real keyboard.
    if (field.value !== start) field.dispatchEvent(new Event("change", { bubbles: true }));
    if (refocus && field.isConnected) field.focus();
  });

  current = {
    field,
    close(again) {
      refocus = again;
      if (dialog.open) dialog.close();
    },
  };

  doc.body.append(dialog);
  if (typeof dialog.showModal !== "function") {
    dialog.remove();
    current = null;
    return;
  }
  dialog.showModal();
  draw();
  paintPreview();

  // Leave room under the screen for the keyboard, and bring the box up above it.
  const height = dialog.getBoundingClientRect().height;
  root.dataset[KEYBOARD_MARK] = "";
  root.style.setProperty(KEYBOARD_HEIGHT, `${Math.ceil(height)}px`);
  const by = scrollToShow(field.getBoundingClientRect(), win?.innerHeight ?? 0, height);
  if (by !== 0) scrollerOf(field)?.scrollBy?.({ top: by });
}

/** The parts of a window the keyboard watches. */
export type KeyboardWindow = Pick<Window, "document" | "addEventListener" | "removeEventListener">;

/**
 * Open the keyboard when it is wanted: A on a text box (the controller asks
 * with TYPE_EVENT), or a finger or pen tapping one. A mouse click or a real
 * keyboard never opens it. Changing screen closes it. Returns a function that
 * stops watching.
 */
export function watchKeyboard(win: KeyboardWindow = window): () => void {
  const doc = win.document;
  let pointer = "";
  const onPointer = (event: Event): void => {
    pointer = (event as PointerEvent).pointerType ?? "";
  };
  const onTap = (event: Event): void => {
    if ((pointer === "touch" || pointer === "pen") && isTextBox(event.target)) {
      openKeyboard(event.target);
    }
  };
  const onAsk = (event: Event): void => {
    if (isTextBox(event.target)) openKeyboard(event.target);
  };
  // Changing screen closes it before the router moves focus to the new
  // screen's heading, which cannot take focus while this modal holds the page.
  // The router listens for hashchange from the moment the app loads, so this
  // listens for popstate, which a change of hash fires first. hashchange is
  // the fallback for anything that changes the hash without it.
  const onRoute = (): void => closeKeyboard(false);
  doc.addEventListener("pointerdown", onPointer, true);
  doc.addEventListener("click", onTap);
  doc.addEventListener(TYPE_EVENT, onAsk);
  win.addEventListener("popstate", onRoute);
  win.addEventListener("hashchange", onRoute);
  return () => {
    doc.removeEventListener("pointerdown", onPointer, true);
    doc.removeEventListener("click", onTap);
    doc.removeEventListener(TYPE_EVENT, onAsk);
    win.removeEventListener("popstate", onRoute);
    win.removeEventListener("hashchange", onRoute);
    closeKeyboard(false);
  };
}
