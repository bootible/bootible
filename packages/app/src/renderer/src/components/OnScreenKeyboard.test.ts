// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TYPE_EVENT } from "../lib/controller";
import {
  closeKeyboard,
  KEYBOARD_MARK,
  keyboardField,
  openKeyboard,
  scrollToShow,
  watchKeyboard,
} from "./OnScreenKeyboard";
import { PasswordField } from "./PasswordField";

// jsdom has the element but not the modal methods; give it the two the
// keyboard uses, with the browser's behaviour (close() fires "close").
const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
let hadShowModal: unknown;
let hadClose: unknown;
let stop: () => void;
beforeEach(() => {
  hadShowModal = proto.showModal;
  hadClose = proto.close;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  proto.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute("open")) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  document.body.innerHTML = '<div class="views"><main></main></div>';
  stop = watchKeyboard(window);
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  proto.showModal = hadShowModal;
  proto.close = hadClose;
  document.body.replaceChildren();
});

function box(html: string): HTMLInputElement {
  const main = document.querySelector("main") as HTMLElement;
  main.insertAdjacentHTML("beforeend", html);
  return main.lastElementChild?.matches("input, textarea")
    ? (main.lastElementChild as HTMLInputElement)
    : (main.querySelector("input, textarea") as HTMLInputElement);
}

const keyboard = () => document.querySelector<HTMLDialogElement>("dialog.osk");
const key = (id: string) => {
  const found = [...(keyboard()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (button) => button.dataset.key === id,
  );
  if (!found) throw new Error(`no key ${id}`);
  return found;
};
const type = (text: string) => {
  for (const c of text) key(`char:${c}`).click();
};
const preview = () => keyboard()?.querySelector(".osk-preview")?.textContent;

/** A press of A on the box, as the controller sends it. */
function pressA(field: HTMLElement): void {
  field.focus();
  field.dispatchEvent(new CustomEvent(TYPE_EVENT, { bubbles: true }));
}

function tap(field: HTMLElement, pointerType: string): void {
  const down = new Event("pointerdown", { bubbles: true });
  Object.assign(down, { pointerType });
  field.dispatchEvent(down);
  field.focus();
  field.click();
}

describe("when the keyboard opens", () => {
  it("opens on A, as a modal named for the box, with focus on Q", () => {
    const field = box('<label for="e">Email</label><input id="e" type="email" />');
    pressA(field);
    const dialog = keyboard();
    expect(dialog?.open).toBe(true);
    expect(dialog?.getAttribute("aria-label")).toBe("Keyboard for Email");
    expect(document.activeElement).toBe(key("char:q"));
    expect(keyboardField()).toBe(field);
    expect(document.documentElement.dataset[KEYBOARD_MARK]).toBe("");
  });

  it("opens on a tap with a finger or a pen", () => {
    const field = box('<input aria-label="Name" />');
    tap(field, "touch");
    expect(keyboard()?.open).toBe(true);
    closeKeyboard();
    tap(field, "pen");
    expect(keyboard()?.open).toBe(true);
  });

  it("does not open for a mouse click or a real keyboard", () => {
    const field = box('<input aria-label="Name" />');
    tap(field, "mouse");
    expect(keyboard()).toBeNull();
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    field.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(keyboard()).toBeNull();
  });

  it("does not open for a box that cannot be typed in", () => {
    const field = box('<input aria-label="Name" readonly />');
    pressA(field);
    tap(field, "touch");
    expect(keyboard()).toBeNull();
  });

  it("does not open for a tick box", () => {
    const tick = box('<input type="checkbox" aria-label="Agree" />');
    tap(tick, "touch");
    expect(keyboard()).toBeNull();
  });

  it("gives an email box its @ and .com keys", () => {
    pressA(box('<input type="email" aria-label="Email" />'));
    expect(key("char:@")).toBeTruthy();
    expect(key("char:.com")).toBeTruthy();
  });

  it("gives a number box a number pad, with focus on its first key", () => {
    pressA(box('<input type="text" inputmode="numeric" aria-label="Code" />'));
    expect(keyboard()?.dataset.kind).toBe("number");
    expect(document.activeElement).toBe(key("char:1"));
    expect(keyboard()?.querySelector('[data-key="char:q"]')).toBeNull();
  });

  it("scrolls the box up to sit above the keyboard", () => {
    expect(scrollToShow({ top: 600, bottom: 640 }, 800, 360)).toBe(640 - (800 - 360 - 16));
    expect(scrollToShow({ top: 100, bottom: 140 }, 800, 360)).toBe(0);
    expect(scrollToShow({ top: -50, bottom: -10 }, 800, 360)).toBe(-66);
    // A box taller than the room keeps its top edge in view.
    expect(scrollToShow({ top: 300, bottom: 900 }, 800, 360)).toBe(284);
  });

  it("asks the box's scrolling region to bring it up above the keyboard", () => {
    const views = document.querySelector(".views") as HTMLElement;
    Object.defineProperty(views, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(views, "clientHeight", { value: 700, configurable: true });
    views.style.overflowY = "auto";
    const scrollBy = vi.fn();
    views.scrollBy = scrollBy as unknown as typeof views.scrollBy;
    const field = box('<input aria-label="Name" />');
    vi.spyOn(field, "getBoundingClientRect").mockReturnValue({
      top: 700,
      bottom: 740,
    } as DOMRect);
    const height = 300;
    vi.spyOn(HTMLDialogElement.prototype, "getBoundingClientRect").mockReturnValue({
      height,
    } as DOMRect);
    pressA(field);
    expect(scrollBy).toHaveBeenCalledWith({ top: 740 - (window.innerHeight - height - 16) });
    expect(document.documentElement.style.getPropertyValue("--keyboard-height")).toBe("300px");
  });
});

describe("typing", () => {
  it("types into the box with real input events, so the screen follows", () => {
    const field = box('<input aria-label="Name" />');
    const seen: string[] = [];
    field.addEventListener("input", (event) => {
      const e = event as InputEvent;
      seen.push(`${e.inputType}:${e.data}:${field.value}`);
    });
    pressA(field);
    type("hi");
    key("delete").click();
    expect(field.value).toBe("h");
    expect(seen).toEqual(["insertText:h:h", "insertText:i:hi", "deleteContentBackward:null:h"]);
    expect(preview()).toBe("h");
  });

  it("types where the cursor is, and the cursor keys move it", () => {
    const field = box('<input aria-label="Name" value="gvin" />');
    pressA(field);
    key("left").click();
    key("left").click();
    key("left").click();
    type("a");
    expect(field.value).toBe("gavin");
    key("right").click();
    key("delete").click();
    expect(field.value).toBe("gain");
  });

  it("types into an email box, which has no cursor a page can set", () => {
    const field = box('<input type="email" aria-label="Email" value="me" />');
    pressA(field);
    key("char:@").click();
    type("x");
    key("char:.com").click();
    expect(field.value).toBe("me@x.com");
  });

  it("takes no more than the box's maxlength", () => {
    const field = box('<input aria-label="Code" inputmode="numeric" maxlength="2" />');
    pressA(field);
    type("123");
    expect(field.value).toBe("12");
  });

  it("types nothing the box refuses in beforeinput", () => {
    const field = box('<input aria-label="Name" />');
    field.addEventListener("beforeinput", (event) => {
      if ((event as InputEvent).data === "x") event.preventDefault();
    });
    pressA(field);
    type("axb");
    expect(field.value).toBe("ab");
  });

  it("types one capital after Shift, and capitals after it is held", () => {
    const field = box('<input aria-label="Name" />');
    pressA(field);
    key("shift").click();
    expect(key("shift").getAttribute("aria-pressed")).toBe("true");
    expect(key("char:g").textContent).toBe("G");
    type("ga");
    expect(field.value).toBe("Ga");
    expect(key("shift").getAttribute("aria-pressed")).toBe("false");
    key("shift").click();
    key("shift").click();
    expect(key("shift").textContent).toContain("Caps");
    type("ab");
    expect(field.value).toBe("GaAB");
  });

  it("switches to symbols and back, keeping focus on the switch", () => {
    const field = box('<input aria-label="Name" />');
    pressA(field);
    key("symbols").click();
    expect(document.activeElement).toBe(key("letters"));
    type("#!");
    key("letters").click();
    expect(document.activeElement).toBe(key("symbols"));
    expect(field.value).toBe("#!");
  });

  it("puts a new line in a box of lines", () => {
    const field = box('<textarea aria-label="Notes"></textarea>');
    pressA(field);
    type("a");
    key("char:\n").click();
    type("b");
    expect(field.value).toBe("a\nb");
  });
});

describe("a password", () => {
  it("shows dots, and its own Show button works from the keyboard", () => {
    const root = PasswordField({ value: "", plaintextWarning: false, onChange: () => {} });
    document.querySelector("main")?.append(root);
    const field = root.querySelector("input") as HTMLInputElement;
    pressA(field);
    type("ab");
    expect(preview()).toBe("••");
    expect(key("reveal").textContent).toBe("Show");
    key("reveal").click();
    expect(field.type).toBe("text");
    expect(preview()).toBe("ab");
    expect(key("reveal").getAttribute("aria-pressed")).toBe("true");
    expect(key("reveal").textContent).toBe("Hide");
  });

  it("opens shown when the box is already shown, and still a password", () => {
    const root = PasswordField({ value: "pw", plaintextWarning: false, onChange: () => {} });
    document.querySelector("main")?.append(root);
    const field = root.querySelector("input") as HTMLInputElement;
    (root.querySelector("[data-action=reveal]") as HTMLButtonElement).click();
    pressA(field);
    expect(keyboard()?.dataset.kind).toBe("password");
    expect(preview()).toBe("pw");
  });

  it("has no Show key when the box has no Show button", () => {
    pressA(box('<input type="password" aria-label="Password" />'));
    expect(keyboard()?.querySelector('[data-key="reveal"]')).toBeNull();
  });
});

describe("closing", () => {
  it("closes on Done, with focus back on the box and a change event", () => {
    const field = box('<input aria-label="Name" />');
    const changed = vi.fn();
    field.addEventListener("change", changed);
    pressA(field);
    type("a");
    key("done").click();
    expect(keyboard()).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(changed).toHaveBeenCalledOnce();
    expect(document.documentElement.dataset[KEYBOARD_MARK]).toBeUndefined();
    expect(keyboardField()).toBeNull();
  });

  it("sends no change event when nothing was typed", () => {
    const field = box('<input aria-label="Name" />');
    const changed = vi.fn();
    field.addEventListener("change", changed);
    pressA(field);
    key("done").click();
    expect(changed).not.toHaveBeenCalled();
  });

  it("closes when a key is typed on a real keyboard, with focus back on the box", () => {
    const field = box('<input aria-label="Name" />');
    pressA(field);
    key("char:q").dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true }));
    expect(keyboard()).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it("stays open for Tab, and Tab goes round the keys", () => {
    pressA(box('<input aria-label="Name" />'));
    const keys = [...(keyboard()?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const last = keys[keys.length - 1] as HTMLButtonElement;
    last.focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    last.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(keys[0]);
    const back = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    keys[0]?.dispatchEvent(back);
    expect(document.activeElement).toBe(last);
    expect(keyboard()?.open).toBe(true);
  });

  it("closes when the screen changes, without taking focus", () => {
    const field = box('<input aria-label="Name" />');
    pressA(field);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(keyboard()).toBeNull();
    expect(document.activeElement).not.toBe(field);
  });

  it("is closed before the router moves focus to the new screen", () => {
    // The router listens from the moment the app loads, before the keyboard does.
    stop();
    const heading = document.createElement("h1");
    heading.tabIndex = -1;
    document.querySelector("main")?.append(heading);
    let openWhenRouted: boolean | undefined;
    const route = (): void => {
      openWhenRouted = keyboard()?.open === true;
      heading.focus();
    };
    window.addEventListener("hashchange", route);
    stop = watchKeyboard(window);
    pressA(box('<input aria-label="Name" />'));
    // A change of hash fires popstate, then hashchange, as Chromium does.
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    window.removeEventListener("hashchange", route);
    expect(openWhenRouted).toBe(false);
    expect(document.activeElement).toBe(heading);
  });

  it("opens afresh for the next box", () => {
    const first = box('<input aria-label="First" />');
    pressA(first);
    const second = box('<input aria-label="Second" />');
    openKeyboard(second);
    expect(document.querySelectorAll("dialog.osk")).toHaveLength(1);
    expect(keyboard()?.getAttribute("aria-label")).toBe("Keyboard for Second");
  });

  it("marks Delete, Shift, the cursor keys and Done for the controller's buttons", () => {
    pressA(box('<input aria-label="Name" />'));
    expect(key("delete").dataset.pad).toBe("x");
    expect(key("shift").dataset.pad).toBe("y");
    expect(key("left").dataset.pad).toBe("lb");
    expect(key("right").dataset.pad).toBe("rb");
    expect(key("done").dataset.pad).toBe("menu");
    expect(key("left").getAttribute("aria-label")).toBe("Move left");
  });
});
