// What the on-screen keyboard holds and does, with no page in sight: which keys
// a text box gets, and what pressing one does to the text. The keyboard itself
// (components/OnScreenKeyboard) draws these and sends the result to the field.

/** What kind of text a box takes, which decides the keys it is given. */
export type FieldKind =
  | "text"
  | "password"
  | "email"
  | "url"
  | "search"
  | "number"
  | "tel"
  | "lines";

/** A controller button that presses a key from anywhere on the keyboard. */
export type PadButton = "x" | "y" | "lb" | "rb" | "menu";

export type KeyAction =
  | { kind: "char"; text: string }
  | { kind: "shift" }
  | { kind: "delete" }
  | { kind: "left" }
  | { kind: "right" }
  | { kind: "symbols" }
  | { kind: "letters" }
  | { kind: "reveal" }
  | { kind: "done" };

export interface Key {
  action: KeyAction;
  /** What the key says. A character key says its character. */
  label?: string;
  /** How many key widths it takes. Defaults to 1. */
  width?: number;
  /** The controller button that presses it from anywhere on the keyboard. */
  pad?: PadButton;
}

export type Page = "letters" | "symbols";
export type Shift = "off" | "once" | "lock";

/**
 * The label on a controller button, as the keys show it. A presses the key
 * with focus and B closes the keyboard, as everywhere in the app; a key with a
 * `pad` button is also pressed by that button from anywhere on the keyboard.
 */
export const PAD_LABEL: Readonly<Record<PadButton, string>> = {
  x: "X",
  y: "Y",
  lb: "LB",
  rb: "RB",
  menu: "Menu",
};

/** The parts of a text box the kind is read from. */
export interface KindSource {
  tagName: string;
  type?: string;
  inputMode?: string;
  /** True when the box is a password, even while its Show button has it shown. */
  password?: boolean;
}

/** Which keys a text box gets. `inputmode` wins over `type`, as on a phone. */
export function kindOf(field: KindSource): FieldKind {
  if (field.tagName.toUpperCase() === "TEXTAREA") return "lines";
  if (field.password) return "password";
  switch (field.inputMode) {
    case "numeric":
    case "decimal":
      return "number";
    case "tel":
      return "tel";
    case "email":
      return "email";
    case "url":
      return "url";
    case "search":
      return "search";
  }
  switch (field.type) {
    case "password":
    case "email":
    case "url":
    case "search":
    case "number":
    case "tel":
      return field.type;
    default:
      return "text";
  }
}

const char = (text: string, width?: number): Key => ({ action: { kind: "char", text }, width });
const chars = (text: string): Key[] => [...text].map((c) => char(c));

const SHIFT: Key = { action: { kind: "shift" }, label: "Shift", width: 1.5, pad: "y" };
const DELETE: Key = { action: { kind: "delete" }, label: "Delete", width: 1.5, pad: "x" };
const LEFT: Key = { action: { kind: "left" }, label: "Move left", pad: "lb" };
const RIGHT: Key = { action: { kind: "right" }, label: "Move right", pad: "rb" };
const DONE: Key = { action: { kind: "done" }, label: "Done", width: 2, pad: "menu" };
const SPACE = (width: number): Key => ({ ...char(" ", width), label: "Space" });

/** The keys at the bottom left that only some kinds of text want. */
function extras(kind: FieldKind): Key[] {
  switch (kind) {
    case "email":
      return [char("_"), char("-"), char("+"), char(".com", 1.5), char(".", 1.5)];
    case "url":
      return [char("/"), char(":"), char("-"), char(".com", 1.5), char(".", 1.5)];
    case "lines":
      return [char(","), SPACE(3), char("."), { ...char("\n"), label: "New line" }];
    default:
      return [char(","), SPACE(4), char(".")];
  }
}

/** The rows of keys for a kind of text, on one page, in the order they are drawn. */
export function layout(kind: FieldKind, page: Page = "letters"): Key[][] {
  if (kind === "number" || kind === "tel") {
    const last =
      kind === "tel" ? [char("+"), char("0"), char("#")] : [char("-"), char("0"), char(".")];
    return [
      chars("123"),
      chars("456"),
      chars("789"),
      last,
      [LEFT, RIGHT, { ...DELETE, width: 1 }],
      [{ ...DONE, width: 3 }],
    ];
  }
  const reveal: Key[] =
    kind === "password" ? [{ action: { kind: "reveal" }, label: "Show", width: 1.5 }] : [];
  const symbolsKey: Key = { action: { kind: "symbols" }, label: "Symbols", width: 1.5 };
  const lettersKey: Key = { action: { kind: "letters" }, label: "Letters", width: 1.5 };
  if (page === "symbols") {
    return [
      chars("1234567890"),
      chars("!@#$%^&*()"),
      chars("-_=+[]{};:"),
      [...chars("'\"<>/?\\|"), { ...DELETE, width: 2 }],
      [lettersKey, ...reveal, char("~"), char("`"), SPACE(3), LEFT, RIGHT, DONE],
    ];
  }
  return [
    chars("1234567890"),
    chars("qwertyuiop"),
    [...chars("asdfghjkl"), char(kind === "email" ? "@" : "'")],
    [SHIFT, ...chars("zxcvbnm"), DELETE],
    [symbolsKey, ...reveal, ...extras(kind), LEFT, RIGHT, DONE],
  ];
}

/** What a character key types with Shift as it is. */
export function typed(text: string, shift: Shift): string {
  return shift === "off" || text.length > 1 ? text : text.toUpperCase();
}

/** Shift goes off, then on for one letter, then held on, then off again. */
export function nextShift(shift: Shift): Shift {
  return shift === "off" ? "once" : shift === "once" ? "lock" : "off";
}

/** Shift after one letter is typed: on for one letter goes off again. */
export function afterTyping(shift: Shift): Shift {
  return shift === "once" ? "off" : shift;
}

/** The text in the box and where the cursor is in it. */
export interface Text {
  value: string;
  caret: number;
}

const clamp = (caret: number, value: string): number => Math.max(0, Math.min(caret, value.length));

/**
 * Put `text` in at the cursor. Null when there is no room: a box with a
 * `maxlength` takes no more than that, the same as when a real keyboard types.
 */
export function insert(at: Text, text: string, maxLength = -1): Text | null {
  const caret = clamp(at.caret, at.value);
  if (maxLength >= 0 && at.value.length + text.length > maxLength) return null;
  return {
    value: at.value.slice(0, caret) + text + at.value.slice(caret),
    caret: caret + text.length,
  };
}

/** Take away the character before the cursor. Null when there is none. */
export function deleteBack(at: Text): Text | null {
  const caret = clamp(at.caret, at.value);
  if (caret === 0) return null;
  // A character outside the basic plane is two code units: take both.
  const before = [...at.value.slice(0, caret)];
  const gone = before.pop() ?? "";
  return { value: before.join("") + at.value.slice(caret), caret: caret - gone.length };
}

/** Move the cursor one character, stopping at either end. */
export function moveCaret(at: Text, by: 1 | -1): Text {
  return { value: at.value, caret: clamp(at.caret + by, at.value) };
}

/** What the box shows on the keyboard: a password is dots unless it is shown. */
export function shown(value: string, masked: boolean): string {
  return masked ? "•".repeat([...value].length) : value;
}
