// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADJUSTING,
  type Box,
  type ControllerWindow,
  createController,
  nearest,
  type PadLike,
  type PadState,
  REPEAT_AFTER_MS,
  REPEAT_EVERY_MS,
  reachable,
  readPad,
  SCROLL_SPEED,
  startController,
  TYPE_EVENT,
} from "./controller";

// A controller drives the page by moving focus. jsdom lays nothing out, so each
// test says where its controls are and the module is asked to read that.

const boxes = new Map<Element, Box>();
const rectOf = (el: Element): Box => boxes.get(el) ?? { left: 0, top: 0, right: 0, bottom: 0 };

/** Put a control on the page at a place: [left, top, width, height]. */
function place<T extends HTMLElement>(el: T, [left, top, width, height]: number[]): T {
  boxes.set(el, {
    left: left ?? 0,
    top: top ?? 0,
    right: (left ?? 0) + (width ?? 0),
    bottom: (top ?? 0) + (height ?? 0),
  });
  return el;
}

function add<K extends keyof HTMLElementTagNameMap>(
  parent: ParentNode,
  tag: K,
  at: number[],
  text = "",
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return place(el, at);
}

const REST: PadState = {
  direction: null,
  press: false,
  back: false,
  previousTab: false,
  nextTab: false,
  main: false,
  x: false,
  y: false,
  scroll: 0,
};
const pad = (over: Partial<PadState>): PadState => ({ ...REST, ...over });

/** A controller, with a clock the test moves. */
function controller() {
  const made = createController({ rectOf });
  // The first frame only notes what is already held, so every test starts at rest.
  made.update(REST, 0);
  let now = 16;
  return {
    /** Hold this for one frame, then let go. */
    tap(over: Partial<PadState>) {
      made.update(pad(over), now);
      now += 16;
      made.update(REST, now);
      now += 16;
    },
    hold(over: Partial<PadState>, ms: number) {
      const until = now + ms;
      for (; now <= until; now += 16) made.update(pad(over), now);
    },
    rest() {
      made.update(REST, now);
      now += 16;
    },
    release: () => made.release(),
  };
}

let main: HTMLElement;

beforeEach(() => {
  boxes.clear();
  document.body.innerHTML = '<header></header><div class="views"><main></main></div>';
  main = document.querySelector("main") as HTMLElement;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("reading a controller", () => {
  const blank = (): { buttons: { pressed: boolean }[]; axes: number[] } => ({
    buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
    axes: [0, 0, 0, 0],
  });
  const withButton = (index: number): PadLike => {
    const made = blank();
    (made.buttons[index] as { pressed: boolean }).pressed = true;
    return made;
  };
  const withAxes = (...axes: number[]): PadLike => ({ ...blank(), axes });

  it("reads nothing from a controller at rest", () => {
    expect(readPad(blank())).toEqual(REST);
  });

  it("reads the D-pad", () => {
    expect(readPad(withButton(12)).direction).toBe("up");
    expect(readPad(withButton(13)).direction).toBe("down");
    expect(readPad(withButton(14)).direction).toBe("left");
    expect(readPad(withButton(15)).direction).toBe("right");
  });

  it("reads the left stick once it is pushed half way", () => {
    expect(readPad(withAxes(0.49, 0)).direction).toBeNull();
    expect(readPad(withAxes(0.5, 0)).direction).toBe("right");
    expect(readPad(withAxes(-0.9, 0)).direction).toBe("left");
    expect(readPad(withAxes(0, -0.9)).direction).toBe("up");
    expect(readPad(withAxes(0, 0.9)).direction).toBe("down");
  });

  it("takes the stronger axis of a push that is not straight", () => {
    expect(readPad(withAxes(0.6, 0.9)).direction).toBe("down");
    expect(readPad(withAxes(-0.9, 0.6)).direction).toBe("left");
  });

  it("lets the D-pad win over the stick", () => {
    const both = withButton(12);
    expect(readPad({ ...both, axes: [1, 0, 0, 0] }).direction).toBe("up");
  });

  it("reads A, B, the bumpers and the right stick", () => {
    expect(readPad(withButton(0)).press).toBe(true);
    expect(readPad(withButton(1)).back).toBe(true);
    expect(readPad(withButton(4)).previousTab).toBe(true);
    expect(readPad(withButton(5)).nextTab).toBe(true);
    expect(readPad(withButton(9)).main).toBe(true);
    expect(readPad(withButton(2)).x).toBe(true);
    expect(readPad(withButton(3)).y).toBe(true);
    expect(readPad(withAxes(0, 0, 0, 0.8)).scroll).toBe(0.8);
    expect(readPad(withAxes(0, 0, 0, 0.2)).scroll).toBe(0);
  });

  it("reads a controller with fewer buttons and sticks as at rest", () => {
    expect(readPad({ buttons: [], axes: [] })).toEqual(REST);
  });
});

describe("what a controller can reach", () => {
  it("is every control that is shown and can be used", () => {
    const link = add(main, "a", [0, 0, 80, 40]);
    link.href = "#x";
    const button = add(main, "button", [0, 50, 80, 40]);
    const input = add(main, "input", [0, 100, 80, 40]);
    const tab = add(main, "div", [0, 150, 80, 40]);
    tab.setAttribute("role", "tab");
    tab.tabIndex = -1;
    add(main, "p", [0, 200, 80, 40]);
    expect(reachable(document, rectOf)).toEqual([link, button, input, tab]);
  });

  it("leaves out what is disabled, hidden, inert or not laid out", () => {
    add(main, "button", [0, 0, 80, 40]).disabled = true;
    const hidden = add(main, "div", [0, 50, 80, 40]);
    hidden.hidden = true;
    add(hidden, "button", [0, 50, 80, 40]);
    const inert = add(main, "div", [0, 100, 80, 40]);
    inert.setAttribute("inert", "");
    add(inert, "button", [0, 100, 80, 40]);
    add(main, "button", [0, 0, 0, 0]);
    add(main, "input", [0, 150, 80, 40]).type = "hidden";
    expect(reachable(document, rectOf)).toEqual([]);
  });

  it("leaves out what a closed section holds, but not its heading", () => {
    const details = add(main, "details", [0, 0, 300, 44]);
    const summary = add(details, "summary", [0, 0, 300, 44]);
    const inside = add(details, "button", [0, 50, 300, 44]);
    expect(reachable(document, rectOf)).toEqual([summary]);
    details.open = true;
    expect(reachable(document, rectOf)).toEqual([summary, inside]);
  });

  it("leaves out what the browser says is not shown", () => {
    const shown = add(main, "button", [0, 0, 80, 40]);
    const not = add(main, "button", [0, 50, 80, 40]);
    not.checkVisibility = () => false;
    shown.checkVisibility = () => true;
    expect(reachable(document, rectOf)).toEqual([shown]);
  });

  it("keeps a control that is switched off with a reason, so the reason can be read", () => {
    const off = add(main, "button", [0, 0, 80, 40]);
    off.setAttribute("aria-disabled", "true");
    expect(reachable(document, rectOf)).toEqual([off]);
  });

  it("is only the open dialog while one is open", () => {
    add(main, "button", [0, 0, 80, 40]);
    const dialog = add(document.body, "dialog", [100, 100, 300, 200]);
    dialog.setAttribute("open", "");
    const inside = add(dialog, "button", [120, 120, 80, 40]);
    expect(reachable(document, rectOf)).toEqual([inside]);
  });
});

describe("moving with the D-pad", () => {
  it("starts on the screen's first control, not the title bar's", () => {
    const header = document.querySelector("header") as HTMLElement;
    add(header, "button", [700, 0, 40, 24], "Account");
    const first = add(main, "button", [0, 100, 80, 40], "First");
    controller().tap({ direction: "down" });
    expect(document.activeElement).toBe(first);
  });

  it("goes to the nearest control in the direction pressed", () => {
    const a = add(main, "button", [0, 0, 100, 40], "a");
    const b = add(main, "button", [120, 0, 100, 40], "b");
    const c = add(main, "button", [0, 60, 100, 40], "c");
    const d = add(main, "button", [120, 60, 100, 40], "d");
    const pad = controller();
    a.focus();
    pad.tap({ direction: "right" });
    expect(document.activeElement).toBe(b);
    pad.tap({ direction: "down" });
    expect(document.activeElement).toBe(d);
    pad.tap({ direction: "left" });
    expect(document.activeElement).toBe(c);
    pad.tap({ direction: "up" });
    expect(document.activeElement).toBe(a);
  });

  it("prefers a control straight ahead to a nearer one off to the side", () => {
    const from = add(main, "button", [0, 0, 100, 40]);
    add(main, "button", [300, 50, 100, 40], "off to the side");
    const below = add(main, "button", [0, 200, 100, 40], "straight down");
    from.focus();
    controller().tap({ direction: "down" });
    expect(document.activeElement).toBe(below);
  });

  it("reaches a control off to the side when nothing is straight ahead", () => {
    const from = add(main, "button", [0, 0, 100, 40]);
    const aside = add(main, "button", [300, 100, 100, 40]);
    from.focus();
    controller().tap({ direction: "down" });
    expect(document.activeElement).toBe(aside);
  });

  it("stays put at the edge of the screen", () => {
    const only = add(main, "button", [0, 0, 100, 40]);
    add(main, "button", [0, 60, 100, 40]);
    only.focus();
    const pad = controller();
    pad.tap({ direction: "up" });
    pad.tap({ direction: "left" });
    expect(document.activeElement).toBe(only);
  });

  it("goes through the page before a bar that stays in view over it", () => {
    // The bar covers part of the list, so its button is nearer than the next row.
    const row = add(main, "button", [0, 300, 100, 40], "row");
    const last = add(main, "button", [0, 400, 100, 40], "last row");
    const bar = document.createElement("div");
    bar.dataset.pinned = "";
    main.append(bar);
    const done = add(bar, "button", [0, 350, 100, 40], "Done");
    row.focus();
    const pad = controller();
    pad.tap({ direction: "down" });
    expect(document.activeElement).toBe(last);
    // At the end of the page, scrolled so the bar is under the last row.
    place(row, [0, 200, 100, 40]);
    place(last, [0, 300, 100, 40]);
    pad.tap({ direction: "down" });
    expect(document.activeElement).toBe(done);
    pad.tap({ direction: "up" });
    expect(document.activeElement).toBe(last);
  });

  it("the app's own title and notice bars stay in view, and say so", () => {
    // They sit outside the part that scrolls. Unmarked, the title bar took focus
    // from a list whose earlier rows had scrolled out above it.
    const page = new DOMParser().parseFromString(
      readFileSync(join(__dirname, "../../index.html"), "utf8"),
      "text/html",
    );
    const views = page.querySelector(".views");
    for (const bar of [".sysbar", "#earlier-write", "#app-update"]) {
      const el = page.querySelector(bar);
      expect(views?.contains(el), bar).toBe(false);
      expect(el?.hasAttribute("data-pinned"), bar).toBe(true);
    }
    for (const foot of page.querySelectorAll(".wizard-foot")) {
      expect(foot.hasAttribute("data-pinned"), foot.id).toBe(true);
    }
  });

  it("reaches a control drawn over another, the way its middle lies and no other", () => {
    // A header across the page with a tick box over its left end.
    const header = add(main, "button", [74, 302, 719, 56]);
    const box = add(main, "input", [90, 314, 24, 24]);
    box.type = "checkbox";
    const pad = controller();
    header.focus();
    pad.tap({ direction: "right" });
    pad.tap({ direction: "up" });
    pad.tap({ direction: "down" });
    expect(document.activeElement).toBe(header);
    pad.tap({ direction: "left" });
    expect(document.activeElement).toBe(box);
    pad.tap({ direction: "up" });
    pad.tap({ direction: "down" });
    pad.tap({ direction: "left" });
    expect(document.activeElement).toBe(box);
    pad.tap({ direction: "right" });
    expect(document.activeElement).toBe(header);
  });

  it("moves between tabs and custom radios, which the Tab key skips", () => {
    const list = add(main, "div", [0, 0, 300, 40]);
    list.setAttribute("role", "tablist");
    const one = add(list, "button", [0, 0, 100, 40]);
    const two = add(list, "button", [100, 0, 100, 40]);
    for (const tab of [one, two]) tab.setAttribute("role", "tab");
    two.tabIndex = -1;
    one.focus();
    controller().tap({ direction: "right" });
    expect(document.activeElement).toBe(two);
  });

  it("brings the control it lands on into view", () => {
    const from = add(main, "button", [0, 0, 100, 40]);
    const far = add(main, "button", [0, 2000, 100, 40]);
    far.scrollIntoView = vi.fn();
    from.focus();
    controller().tap({ direction: "down" });
    expect(far.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  });

  it("asks for the focus ring, which a click would not show", () => {
    const from = add(main, "button", [0, 0, 100, 40]);
    const next = add(main, "button", [0, 60, 100, 40]);
    const focus = vi.spyOn(next, "focus");
    from.focus();
    controller().tap({ direction: "down" });
    expect(focus).toHaveBeenCalledWith({ focusVisible: true });
  });

  it("starts again from the first control when the one in focus has gone", () => {
    const first = add(main, "button", [0, 0, 100, 40]);
    const gone = add(main, "button", [0, 60, 100, 40]);
    gone.focus();
    boxes.delete(gone);
    controller().tap({ direction: "down" });
    expect(document.activeElement).toBe(first);
  });

  it("stays inside an open dialog", () => {
    const behind = add(main, "button", [0, 0, 100, 40]);
    const dialog = add(document.body, "dialog", [100, 100, 300, 200]);
    dialog.setAttribute("open", "");
    const yes = add(dialog, "button", [120, 220, 80, 40]);
    const no = add(dialog, "button", [220, 220, 80, 40]);
    behind.focus();
    const pad = controller();
    pad.tap({ direction: "down" });
    expect(document.activeElement).toBe(yes);
    pad.tap({ direction: "right" });
    expect(document.activeElement).toBe(no);
    pad.tap({ direction: "up" });
    expect(document.activeElement).toBe(no);
  });
});

describe("holding a direction", () => {
  function column(count: number): HTMLButtonElement[] {
    return Array.from({ length: count }, (_, i) => add(main, "button", [0, i * 50, 100, 40]));
  }

  it("moves once, waits, then keeps moving", () => {
    const buttons = column(10);
    buttons[0]?.focus();
    const pad = controller();
    pad.hold({ direction: "down" }, REPEAT_AFTER_MS - 32);
    expect(document.activeElement).toBe(buttons[1]);
    pad.hold({ direction: "down" }, 48);
    expect(document.activeElement).toBe(buttons[2]);
    pad.hold({ direction: "down" }, REPEAT_EVERY_MS * 2);
    expect(document.activeElement).toBe(buttons[4]);
  });

  it("moves at once when the direction changes without letting go", () => {
    const a = add(main, "button", [0, 0, 100, 40]);
    const b = add(main, "button", [120, 0, 100, 40]);
    const c = add(main, "button", [120, 60, 100, 40]);
    a.focus();
    const pad = controller();
    pad.hold({ direction: "right" }, 32);
    expect(document.activeElement).toBe(b);
    pad.hold({ direction: "down" }, 32);
    expect(document.activeElement).toBe(c);
  });

  it("forgets what was held when the controller is unplugged", () => {
    const buttons = column(4);
    buttons[0]?.focus();
    const pad = controller();
    pad.hold({ direction: "down" }, 32);
    pad.release();
    pad.rest();
    pad.hold({ direction: "down" }, 32);
    expect(document.activeElement).toBe(buttons[2]);
  });

  it("ignores what is already held when the controller is first seen", () => {
    const buttons = column(3);
    const click = vi.fn();
    buttons[0]?.addEventListener("click", click);
    buttons[0]?.focus();
    const made = createController({ rectOf });
    for (let now = 0; now < 2000; now += 16) {
      made.update(pad({ direction: "down", press: true, back: true }), now);
    }
    expect(document.activeElement).toBe(buttons[0]);
    expect(click).not.toHaveBeenCalled();
    made.update(REST, 2000);
    made.update(pad({ direction: "down" }), 2016);
    expect(document.activeElement).toBe(buttons[1]);
  });
});

describe("pressing A", () => {
  it("presses the control in focus, once however long it is held", () => {
    const button = add(main, "button", [0, 0, 100, 40]);
    const click = vi.fn();
    button.addEventListener("click", click);
    button.focus();
    controller().hold({ press: true }, 1000);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("ticks a tick box and opens a section", () => {
    const box = add(main, "input", [0, 0, 44, 44]);
    box.type = "checkbox";
    const details = add(main, "details", [0, 60, 300, 40]);
    const summary = add(details, "summary", [0, 60, 300, 40]);
    const pad = controller();
    box.focus();
    pad.tap({ press: true });
    expect(box.checked).toBe(true);
    const click = vi.fn();
    summary.addEventListener("click", click);
    summary.focus();
    pad.tap({ press: true });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("moves to the first control when nothing has focus", () => {
    const first = add(main, "button", [0, 0, 100, 40]);
    const click = vi.fn();
    first.addEventListener("click", click);
    controller().tap({ press: true });
    expect(document.activeElement).toBe(first);
    expect(click).not.toHaveBeenCalled();
  });

  it("does not press a text box, or the form it is in", () => {
    const form = add(main, "form", [0, 0, 300, 100]);
    const submit = vi.fn((event: Event) => event.preventDefault());
    form.addEventListener("submit", submit);
    const name = add(form, "input", [0, 0, 300, 40]);
    const click = vi.fn();
    name.addEventListener("click", click);
    name.focus();
    controller().tap({ press: true });
    expect(click).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(name);
  });

  it("asks a text box for the on-screen keyboard", () => {
    const name = add(main, "input", [0, 0, 300, 40]);
    const asked = vi.fn();
    document.addEventListener(TYPE_EVENT, asked);
    name.focus();
    controller().tap({ press: true });
    document.removeEventListener(TYPE_EVENT, asked);
    expect(asked).toHaveBeenCalledOnce();
    expect(asked.mock.calls[0]?.[0].target).toBe(name);
  });

  it("asks for no keyboard on a text box that cannot be typed in", () => {
    const shown = add(main, "input", [0, 0, 300, 40]);
    shown.readOnly = true;
    const asked = vi.fn();
    document.addEventListener(TYPE_EVENT, asked);
    shown.focus();
    controller().tap({ press: true });
    document.removeEventListener(TYPE_EVENT, asked);
    expect(asked).not.toHaveBeenCalled();
  });

  it("does nothing behind an open dialog", () => {
    const behind = add(main, "button", [0, 0, 100, 40]);
    const click = vi.fn();
    behind.addEventListener("click", click);
    behind.focus();
    const dialog = add(document.body, "dialog", [100, 100, 300, 200]);
    dialog.setAttribute("open", "");
    const inside = add(dialog, "button", [120, 120, 80, 40]);
    controller().tap({ press: true });
    expect(click).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(inside);
  });
});

describe("changing a list or a slider", () => {
  function list(): HTMLSelectElement {
    const select = add(main, "select", [0, 60, 200, 44]);
    for (const [name, off] of [
      ["Edge", false],
      ["Firefox", false],
      ["Not installed", true],
      ["Brave", false],
    ] as const) {
      const option = document.createElement("option");
      option.textContent = name;
      option.disabled = off;
      select.append(option);
    }
    return select;
  }

  it("A starts changing it, the D-pad changes it, A finishes", () => {
    const above = add(main, "button", [0, 0, 200, 44]);
    const select = list();
    const change = vi.fn();
    const input = vi.fn();
    select.addEventListener("change", change);
    select.addEventListener("input", input);
    select.focus();
    const pad = controller();

    pad.tap({ press: true });
    expect(select.hasAttribute(ADJUSTING)).toBe(true);
    pad.tap({ direction: "down" });
    expect(select.value).toBe("Firefox");
    expect(document.activeElement).toBe(select);
    expect(change).toHaveBeenCalledTimes(1);
    expect(input).toHaveBeenCalledTimes(1);
    pad.tap({ direction: "up" });
    expect(select.value).toBe("Edge");

    pad.tap({ press: true });
    expect(select.hasAttribute(ADJUSTING)).toBe(false);
    pad.tap({ direction: "up" });
    expect(document.activeElement).toBe(above);
    expect(select.value).toBe("Edge");
  });

  it("skips a choice that is switched off, and stops at either end", () => {
    const select = list();
    const change = vi.fn();
    select.addEventListener("change", change);
    select.focus();
    const pad = controller();
    pad.tap({ press: true });
    pad.tap({ direction: "up" });
    expect(select.value).toBe("Edge");
    expect(change).not.toHaveBeenCalled();
    pad.tap({ direction: "down" });
    pad.tap({ direction: "down" });
    expect(select.value).toBe("Brave");
    pad.tap({ direction: "down" });
    expect(select.value).toBe("Brave");
    expect(change).toHaveBeenCalledTimes(2);
  });

  it("B finishes without going back", () => {
    const backButton = add(main, "button", [0, 0, 100, 44]);
    backButton.setAttribute("data-back", "");
    const went = vi.fn();
    backButton.addEventListener("click", went);
    const select = list();
    select.focus();
    const pad = controller();
    pad.tap({ press: true });
    pad.tap({ back: true });
    expect(select.hasAttribute(ADJUSTING)).toBe(false);
    expect(went).not.toHaveBeenCalled();
  });

  it("stops when focus goes somewhere else", () => {
    const other = add(main, "button", [0, 0, 200, 44]);
    const select = list();
    select.focus();
    const pad = controller();
    pad.tap({ press: true });
    other.focus();
    pad.rest();
    expect(select.hasAttribute(ADJUSTING)).toBe(false);
  });

  it("moves a slider with left and right, or up and down", () => {
    const range = add(main, "input", [0, 0, 200, 44]);
    range.type = "range";
    range.min = "0";
    range.max = "10";
    range.value = "5";
    const change = vi.fn();
    range.addEventListener("change", change);
    range.focus();
    const pad = controller();
    pad.tap({ press: true });
    pad.tap({ direction: "right" });
    expect(range.value).toBe("6");
    pad.tap({ direction: "left" });
    pad.tap({ direction: "down" });
    expect(range.value).toBe("4");
    pad.tap({ direction: "up" });
    expect(range.value).toBe("5");
    expect(change).toHaveBeenCalledTimes(4);
  });
});

describe("pressing B", () => {
  it("presses the screen's Back", () => {
    const backButton = add(main, "button", [0, 0, 100, 44], "Back");
    backButton.setAttribute("data-back", "");
    const went = vi.fn();
    backButton.addEventListener("click", went);
    controller().hold({ back: true }, 500);
    expect(went).toHaveBeenCalledTimes(1);
  });

  it("does nothing on a screen with no Back", () => {
    add(main, "button", [0, 0, 100, 44]);
    expect(() => controller().tap({ back: true })).not.toThrow();
  });

  it("does not press a Back that is not on the screen being shown", () => {
    const other = add(main, "section", [0, 0, 0, 0]);
    other.hidden = true;
    const backButton = add(other, "button", [0, 0, 100, 44]);
    backButton.setAttribute("data-back", "");
    const went = vi.fn();
    backButton.addEventListener("click", went);
    controller().tap({ back: true });
    expect(went).not.toHaveBeenCalled();
  });

  it("closes an open dialog the way Escape does", () => {
    const backButton = add(main, "button", [0, 0, 100, 44]);
    backButton.setAttribute("data-back", "");
    const went = vi.fn();
    backButton.addEventListener("click", went);
    const dialog = add(document.body, "dialog", [100, 100, 300, 200]);
    dialog.setAttribute("open", "");
    dialog.close = vi.fn();
    const cancelled = vi.fn();
    dialog.addEventListener("cancel", cancelled);
    controller().tap({ back: true });
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(dialog.close).toHaveBeenCalledTimes(1);
    expect(went).not.toHaveBeenCalled();
  });

  it("leaves open a dialog that refuses to close", () => {
    const dialog = add(document.body, "dialog", [100, 100, 300, 200]);
    dialog.setAttribute("open", "");
    dialog.close = vi.fn();
    dialog.addEventListener("cancel", (event) => event.preventDefault());
    controller().tap({ back: true });
    expect(dialog.close).not.toHaveBeenCalled();
  });
});

describe("the bumpers", () => {
  function tabs(): HTMLButtonElement[] {
    const list = add(main, "div", [0, 0, 300, 44]);
    list.setAttribute("role", "tablist");
    const made = ["Apps", "Plugins", "Emulators"].map((name, i) => {
      const tab = add(list, "button", [i * 100, 0, 100, 44], name);
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(i === 0));
      tab.addEventListener("click", () => {
        for (const other of made) other.setAttribute("aria-selected", String(other === tab));
      });
      return tab;
    });
    return made;
  }

  it("change tab, and stop at the first and last", () => {
    const [apps, plugins, emulators] = tabs();
    const pad = controller();
    pad.tap({ nextTab: true });
    expect(plugins?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(plugins);
    pad.tap({ nextTab: true });
    pad.tap({ nextTab: true });
    expect(emulators?.getAttribute("aria-selected")).toBe("true");
    pad.tap({ previousTab: true });
    pad.tap({ previousTab: true });
    pad.tap({ previousTab: true });
    expect(apps?.getAttribute("aria-selected")).toBe("true");
  });

  it("do nothing on a screen with no tabs", () => {
    const button = add(main, "button", [0, 0, 100, 44]);
    button.focus();
    controller().tap({ nextTab: true });
    expect(document.activeElement).toBe(button);
  });

  it("skip a tab that is switched off", () => {
    const [, plugins, emulators] = tabs();
    if (plugins) plugins.disabled = true;
    controller().tap({ nextTab: true });
    expect(emulators?.getAttribute("aria-selected")).toBe("true");
  });
});

describe("the Menu button", () => {
  it("goes to the screen's main button without pressing it", () => {
    const first = add(main, "button", [0, 0, 100, 44]);
    add(main, "button", [0, 1900, 100, 44], "Back");
    const next = add(main, "button", [120, 1900, 200, 44], "Continue");
    next.className = "btn-primary";
    const click = vi.fn();
    next.addEventListener("click", click);
    next.scrollIntoView = vi.fn();
    first.focus();
    controller().hold({ main: true }, 500);
    expect(document.activeElement).toBe(next);
    expect(next.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(click).not.toHaveBeenCalled();
  });

  it("goes to the open dialog's main button, not the screen's", () => {
    const behind = add(main, "button", [0, 0, 100, 44]);
    behind.className = "btn-primary";
    const dialog = add(document.body, "dialog", [100, 100, 300, 200]);
    dialog.setAttribute("open", "");
    add(dialog, "button", [120, 220, 80, 44], "Cancel");
    const confirm = add(dialog, "button", [220, 220, 80, 44], "Erase");
    confirm.className = "btn-primary";
    controller().tap({ main: true });
    expect(document.activeElement).toBe(confirm);
  });

  it("does nothing on a screen with no main button, or with it switched off", () => {
    const only = add(main, "button", [0, 0, 100, 44]);
    const off = add(main, "button", [0, 60, 100, 44]);
    off.className = "btn-primary";
    off.disabled = true;
    only.focus();
    controller().tap({ main: true });
    expect(document.activeElement).toBe(only);
  });
});

describe("the right stick", () => {
  it("scrolls the screen, further the longer it is held", () => {
    const views = document.querySelector(".views") as HTMLElement;
    views.scrollBy = vi.fn();
    const made = createController({ rectOf });
    made.update(REST, 0);
    made.update(pad({ scroll: 1 }), 20);
    made.update(pad({ scroll: -0.5 }), 40);
    expect(views.scrollBy).toHaveBeenNthCalledWith(1, { top: (SCROLL_SPEED * 20) / 1000 });
    expect(views.scrollBy).toHaveBeenNthCalledWith(2, { top: (-0.5 * SCROLL_SPEED * 20) / 1000 });
  });

  it("scrolls the open dialog, not the screen behind it", () => {
    const views = document.querySelector(".views") as HTMLElement;
    views.scrollBy = vi.fn();
    const dialog = add(document.body, "dialog", [100, 100, 300, 200]);
    dialog.setAttribute("open", "");
    dialog.scrollBy = vi.fn();
    const made = createController({ rectOf });
    made.update(REST, 0);
    made.update(pad({ scroll: 1 }), 16);
    expect(dialog.scrollBy).toHaveBeenCalledTimes(1);
    expect(views.scrollBy).not.toHaveBeenCalled();
  });

  it("does not jump after the page was in the background", () => {
    const views = document.querySelector(".views") as HTMLElement;
    views.scrollBy = vi.fn();
    const made = createController({ rectOf });
    made.update(REST, 0);
    made.update(pad({ scroll: 1 }), 60_000);
    expect(views.scrollBy).toHaveBeenCalledWith({ top: (SCROLL_SPEED * 100) / 1000 });
  });
});

describe("watching for a controller", () => {
  function fakeWindow() {
    const frames: ((time: number) => void)[] = [];
    const listeners = new Map<string, (event: Event) => void>();
    const plugged: (PadLike | null)[] = [];
    const win: ControllerWindow = {
      document,
      navigator: { getGamepads: () => plugged },
      requestAnimationFrame: (callback) => frames.push(callback),
      cancelAnimationFrame: vi.fn(() => {
        frames.length = 0;
      }),
      addEventListener: (type, listener) => void listeners.set(type, listener),
      removeEventListener: (type) => void listeners.delete(type),
    };
    let time = 0;
    return {
      win,
      plugged,
      listeners,
      waiting: () => frames.length,
      /** Run the frame that is waiting. */
      frame() {
        const next = frames.shift();
        time += 16;
        next?.(time);
      },
    };
  }

  const padWith = (...down: number[]): PadLike => ({
    connected: true,
    mapping: "standard",
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) })),
    axes: [0, 0, 0, 0],
  });

  it("does not run while no controller is plugged in", () => {
    const fake = fakeWindow();
    startController(fake.win);
    expect(fake.waiting()).toBe(0);
  });

  it("starts when one is plugged in, and stops when it is unplugged", () => {
    const fake = fakeWindow();
    startController(fake.win);
    fake.plugged.push(padWith());
    fake.listeners.get("gamepadconnected")?.(new Event("gamepadconnected"));
    expect(fake.waiting()).toBe(1);
    fake.frame();
    expect(fake.waiting()).toBe(1);
    fake.plugged.length = 0;
    fake.frame();
    expect(fake.waiting()).toBe(0);
  });

  it("runs straight away for a controller that was already plugged in", () => {
    const fake = fakeWindow();
    fake.plugged.push(padWith());
    startController(fake.win);
    expect(fake.waiting()).toBe(1);
  });

  it("does not start twice for two controllers", () => {
    const fake = fakeWindow();
    startController(fake.win);
    fake.plugged.push(padWith(), padWith());
    fake.listeners.get("gamepadconnected")?.(new Event("gamepadconnected"));
    fake.listeners.get("gamepadconnected")?.(new Event("gamepadconnected"));
    expect(fake.waiting()).toBe(1);
  });

  it("drives the page, and says when the controller is first used", () => {
    const first = add(main, "button", [0, 0, 100, 44]);
    const fake = fakeWindow();
    const used = vi.fn();
    fake.plugged.push(padWith());
    startController(fake.win, used, { rectOf });
    fake.frame();
    expect(used).not.toHaveBeenCalled();
    fake.plugged[0] = padWith(13);
    fake.frame();
    expect(used).toHaveBeenCalled();
    expect(document.activeElement).toBe(first);
  });

  it("listens to whichever controller is being used", () => {
    const first = add(main, "button", [0, 0, 100, 44]);
    const fake = fakeWindow();
    fake.plugged.push(padWith(), null, padWith());
    startController(fake.win, () => {}, { rectOf });
    fake.frame();
    fake.plugged[2] = padWith(13);
    fake.frame();
    expect(document.activeElement).toBe(first);
  });

  it("ignores a flight stick, a wheel or a button box", () => {
    const first = add(main, "button", [0, 0, 100, 44]);
    const click = vi.fn();
    first.addEventListener("click", click);
    first.focus();
    const fake = fakeWindow();
    const used = vi.fn();
    // As seen on a PC with flight-sim gear: no known layout, a switch held on,
    // an axis resting at full travel.
    const stick: PadLike = {
      connected: true,
      mapping: "",
      buttons: Array.from({ length: 32 }, (_, i) => ({ pressed: i === 0 })),
      axes: [0, 0, 0, 0, 0, 0, -1],
    };
    fake.plugged.push(stick);
    startController(fake.win, used, { rectOf });
    fake.listeners.get("gamepadconnected")?.(new Event("gamepadconnected"));
    expect(fake.waiting()).toBe(0);
    expect(used).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it("does not act on a button held while the controller is plugged in", () => {
    const first = add(main, "button", [0, 0, 100, 44]);
    const click = vi.fn();
    first.addEventListener("click", click);
    first.focus();
    const fake = fakeWindow();
    fake.plugged.push(padWith(0));
    startController(fake.win, () => {}, { rectOf });
    fake.frame();
    fake.frame();
    expect(click).not.toHaveBeenCalled();
    fake.plugged[0] = padWith();
    fake.frame();
    fake.plugged[0] = padWith(0);
    fake.frame();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("ignores a controller the browser lists as gone", () => {
    const fake = fakeWindow();
    fake.plugged.push({ ...padWith(13), connected: false });
    startController(fake.win);
    expect(fake.waiting()).toBe(0);
  });

  it("works where the browser has no controller support", () => {
    const fake = fakeWindow();
    fake.win.navigator.getGamepads = undefined;
    expect(() => startController(fake.win)).not.toThrow();
    expect(fake.waiting()).toBe(0);
  });

  it("stops for good when told to", () => {
    const fake = fakeWindow();
    fake.plugged.push(padWith());
    const stop = startController(fake.win);
    stop();
    expect(fake.win.cancelAnimationFrame).toHaveBeenCalled();
    expect(fake.listeners.has("gamepadconnected")).toBe(false);
    expect(fake.waiting()).toBe(0);
  });
});

// Found by the screen walk on the Windows Access screen: a wide field above a
// row of choice cards beat the card next door, so one card was never reached.
describe("a control wholly above or below is never left or right", () => {
  it("goes left to the control in its row, not to a wide field above", () => {
    const field = add(main, "input", [78, 380, 640, 44]);
    const local = add(main, "input", [91, 479, 24, 24]);
    const online = add(main, "input", [485, 479, 24, 24]);
    expect(nearest(rectOf(online), [field, local], "left", rectOf)).toBe(local);
    expect(nearest(rectOf(local), [field, online], "right", rectOf)).toBe(online);
  });

  it("still goes up to that field from each of them", () => {
    const field = add(main, "input", [78, 380, 640, 44]);
    const local = add(main, "input", [91, 479, 24, 24]);
    const online = add(main, "input", [485, 479, 24, 24]);
    expect(nearest(rectOf(local), [field, online], "up", rectOf)).toBe(field);
    expect(nearest(rectOf(online), [field, local], "up", rectOf)).toBe(field);
    expect(nearest(rectOf(field), [local, online], "left", rectOf)).toBeNull();
    expect(nearest(rectOf(field), [local, online], "right", rectOf)).toBeNull();
  });

  it("moves along the row with the controller", () => {
    add(main, "input", [78, 380, 640, 44]);
    const local = add(main, "input", [91, 479, 24, 24]);
    const online = add(main, "input", [485, 479, 24, 24]);
    const pad1 = controller();
    online.focus();
    pad1.tap({ direction: "left" });
    expect(document.activeElement).toBe(local);
  });

  it("keeps a control off to a corner reachable both ways", () => {
    const here = add(main, "button", [0, 0, 100, 44]);
    const corner = add(main, "button", [300, 200, 100, 44]);
    expect(nearest(rectOf(here), [corner], "right", rectOf)).toBe(corner);
    expect(nearest(rectOf(here), [corner], "down", rectOf)).toBe(corner);
  });
});

describe("buttons that press a marked control", () => {
  function marked(button: string, at: number[]): ReturnType<typeof vi.fn> {
    const control = add(main, "button", at);
    control.dataset.pad = button;
    const click = vi.fn();
    control.addEventListener("click", click);
    return click;
  }

  it("presses the control marked for X, Y, LB, RB or Menu without moving focus", () => {
    const here = add(main, "button", [0, 0, 60, 44]);
    const clicks = {
      x: marked("x", [70, 0, 60, 44]),
      y: marked("y", [140, 0, 60, 44]),
      lb: marked("lb", [210, 0, 60, 44]),
      rb: marked("rb", [280, 0, 60, 44]),
      menu: marked("menu", [350, 0, 60, 44]),
    };
    here.focus();
    const made = controller();
    made.tap({ x: true });
    made.tap({ y: true });
    made.tap({ previousTab: true });
    made.tap({ nextTab: true });
    made.tap({ main: true });
    for (const click of Object.values(clicks)) expect(click).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(here);
  });

  it("presses a marked control once however long the button is held", () => {
    const here = add(main, "button", [0, 0, 60, 44]);
    const click = marked("x", [70, 0, 60, 44]);
    here.focus();
    controller().hold({ x: true }, 1000);
    expect(click).toHaveBeenCalledOnce();
  });

  it("does not press a marked control behind an open dialog", () => {
    const click = marked("x", [0, 0, 60, 44]);
    const dialog = add(document.body, "dialog", [100, 100, 300, 200]);
    dialog.setAttribute("open", "");
    add(dialog, "button", [120, 120, 80, 44]).focus();
    controller().tap({ x: true });
    expect(click).not.toHaveBeenCalled();
  });

  it("leaves X and Y doing nothing where nothing is marked for them", () => {
    const here = add(main, "button", [0, 0, 60, 44]);
    const click = vi.fn();
    here.addEventListener("click", click);
    here.focus();
    const made = controller();
    made.tap({ x: true });
    made.tap({ y: true });
    expect(click).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(here);
  });
});
