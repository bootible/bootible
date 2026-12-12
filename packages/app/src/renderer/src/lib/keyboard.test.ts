import { describe, expect, it } from "vitest";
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
  shown,
  typed,
} from "./keyboard";

// What the keys are and what pressing one does to the text, with no page.

const typedBy = (rows: Key[][]): string[] =>
  rows.flat().flatMap((key) => (key.action.kind === "char" ? [key.action.text] : []));
const kinds = (rows: Key[][]): string[] => rows.flat().map((key) => key.action.kind);

describe("which keys a text box gets", () => {
  it("reads the kind from the box's type", () => {
    expect(kindOf({ tagName: "INPUT", type: "text" })).toBe("text");
    expect(kindOf({ tagName: "INPUT", type: "email" })).toBe("email");
    expect(kindOf({ tagName: "INPUT", type: "password" })).toBe("password");
    expect(kindOf({ tagName: "INPUT", type: "number" })).toBe("number");
    expect(kindOf({ tagName: "INPUT", type: "tel" })).toBe("tel");
    expect(kindOf({ tagName: "INPUT", type: "url" })).toBe("url");
    expect(kindOf({ tagName: "INPUT", type: "search" })).toBe("search");
    expect(kindOf({ tagName: "INPUT", type: "" })).toBe("text");
    expect(kindOf({ tagName: "TEXTAREA" })).toBe("lines");
  });

  it("lets inputmode decide over type, as a phone does", () => {
    expect(kindOf({ tagName: "INPUT", type: "text", inputMode: "numeric" })).toBe("number");
    expect(kindOf({ tagName: "INPUT", type: "text", inputMode: "decimal" })).toBe("number");
    expect(kindOf({ tagName: "INPUT", type: "text", inputMode: "email" })).toBe("email");
  });

  it("keeps a password a password while its Show button has it shown", () => {
    expect(kindOf({ tagName: "INPUT", type: "text", password: true })).toBe("password");
  });

  it("gives an email box @ and .com, and no space", () => {
    const keys = typedBy(layout("email"));
    expect(keys).toContain("@");
    expect(keys).toContain(".com");
    expect(keys).not.toContain(" ");
  });

  it("gives an address box / and .com", () => {
    const keys = typedBy(layout("url"));
    expect(keys).toEqual(expect.arrayContaining(["/", ":", ".com"]));
  });

  it("gives a password the Show key and other text none", () => {
    expect(kinds(layout("password"))).toContain("reveal");
    expect(kinds(layout("password", "symbols"))).toContain("reveal");
    expect(kinds(layout("text"))).not.toContain("reveal");
    expect(kinds(layout("email"))).not.toContain("reveal");
  });

  it("gives a box of lines a key for a new line", () => {
    expect(typedBy(layout("lines"))).toContain("\n");
    expect(typedBy(layout("text"))).not.toContain("\n");
  });

  it("gives a number a pad of digits, with no letters", () => {
    const keys = typedBy(layout("number"));
    expect(keys).toEqual(expect.arrayContaining([..."0123456789", "-", "."]));
    expect(keys.some((k) => /[a-z]/i.test(k))).toBe(false);
    expect(typedBy(layout("tel"))).toEqual(expect.arrayContaining(["+", "#"]));
  });

  it("puts every character a password may hold on one page or the other", () => {
    const all = new Set([
      ...typedBy(layout("password")),
      ...typedBy(layout("password", "symbols")),
    ]);
    const printable = [...Array(95).keys()].map((i) => String.fromCharCode(32 + i));
    const missing = printable.filter((c) => !all.has(c) && !all.has(c.toLowerCase()));
    expect(missing).toEqual([]);
  });

  it("has Delete, Done and both cursor keys on every page of every kind", () => {
    const every: FieldKind[] = ["text", "password", "email", "url", "search", "lines"];
    const pages = [
      ...every.flatMap((kind) => [layout(kind), layout(kind, "symbols")]),
      layout("number"),
      layout("tel"),
    ];
    for (const page of pages) {
      expect(kinds(page)).toEqual(expect.arrayContaining(["delete", "done", "left", "right"]));
    }
  });

  it("has no key twice on a page", () => {
    const every: FieldKind[] = ["text", "password", "email", "url", "search", "lines"];
    const pages = [
      ...every.flatMap((kind) => [layout(kind), layout(kind, "symbols")]),
      layout("number"),
      layout("tel"),
    ];
    for (const page of pages) {
      const ids = page
        .flat()
        .map((key) => (key.action.kind === "char" ? key.action.text : key.action.kind));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("marks the controller's shortcuts on their keys, once each", () => {
    const marked = layout("text")
      .flat()
      .flatMap((key) => (key.pad ? [`${key.pad}:${key.action.kind}`] : []));
    expect(marked.sort()).toEqual(["lb:left", "menu:done", "rb:right", "x:delete", "y:shift"]);
  });

  it("switches between letters and symbols with a key on each page", () => {
    expect(kinds(layout("text"))).toContain("symbols");
    expect(kinds(layout("text", "symbols"))).toContain("letters");
  });
});

describe("Shift", () => {
  it("goes on for one letter, then held, then off", () => {
    expect(nextShift("off")).toBe("once");
    expect(nextShift("once")).toBe("lock");
    expect(nextShift("lock")).toBe("off");
  });

  it("goes off after one letter unless it is held", () => {
    expect(afterTyping("once")).toBe("off");
    expect(afterTyping("lock")).toBe("lock");
    expect(afterTyping("off")).toBe("off");
  });

  it("makes a letter a capital, and leaves .com as it is", () => {
    expect(typed("g", "once")).toBe("G");
    expect(typed("g", "off")).toBe("g");
    expect(typed(".com", "lock")).toBe(".com");
  });
});

describe("changing the text", () => {
  it("types at the cursor and moves the cursor on", () => {
    expect(insert({ value: "gavn", caret: 3 }, "i")).toEqual({ value: "gavin", caret: 4 });
    expect(insert({ value: "you", caret: 3 }, ".com")).toEqual({ value: "you.com", caret: 7 });
  });

  it("types nothing past a box's maxlength", () => {
    expect(insert({ value: "12345", caret: 5 }, "6", 6)).toEqual({ value: "123456", caret: 6 });
    expect(insert({ value: "123456", caret: 6 }, "7", 6)).toBeNull();
  });

  it("takes away the character before the cursor", () => {
    expect(deleteBack({ value: "gavin", caret: 5 })).toEqual({ value: "gavi", caret: 4 });
    expect(deleteBack({ value: "gavin", caret: 2 })).toEqual({ value: "gvin", caret: 1 });
    expect(deleteBack({ value: "gavin", caret: 0 })).toBeNull();
  });

  it("takes away a whole character that is two code units", () => {
    expect(deleteBack({ value: "a\u{1F3AE}", caret: 3 })).toEqual({ value: "a", caret: 1 });
  });

  it("moves the cursor, stopping at either end", () => {
    expect(moveCaret({ value: "ab", caret: 1 }, -1).caret).toBe(0);
    expect(moveCaret({ value: "ab", caret: 0 }, -1).caret).toBe(0);
    expect(moveCaret({ value: "ab", caret: 2 }, 1).caret).toBe(2);
  });

  it("shows a password as dots", () => {
    expect(shown("hunter2", true)).toBe("•".repeat(7));
    expect(shown("hunter2", false)).toBe("hunter2");
  });
});
