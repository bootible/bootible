// Controller navigation: a game controller moves focus around the screen, the
// way a handheld's own menus work. The D-pad or left stick moves to the nearest
// control in that direction, A presses it, B goes back, the bumpers change tab
// and the right stick scrolls. Nothing here knows about any one screen: it
// works on whatever can take focus, so a new screen needs no wiring. A control
// marked data-pad="x" (or y, lb, rb, menu) is pressed by that button from
// anywhere in the scope: the on-screen keyboard's Delete, Shift and Done.

export type Direction = "up" | "down" | "left" | "right";

/** Where a control is on screen. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What a controller is asking for on one frame. */
export interface PadState {
  direction: Direction | null;
  press: boolean;
  back: boolean;
  previousTab: boolean;
  nextTab: boolean;
  /** The Menu (Start) button: go to the screen's main button. */
  main: boolean;
  /** The X and Y buttons: they press a control marked for them, if there is one. */
  x: boolean;
  y: boolean;
  /** Right stick, up to down: -1 to 1, 0 inside the dead zone. */
  scroll: number;
}

/** The parts of a Gamepad this reads. */
export interface PadLike {
  connected?: boolean;
  /** "standard" for a game controller the browser knows the layout of. */
  mapping?: string;
  buttons: readonly { pressed: boolean }[];
  axes: readonly number[];
}

/** How long a held direction waits before it repeats, and how fast it repeats. */
export const REPEAT_AFTER_MS = 400;
export const REPEAT_EVERY_MS = 140;
/** A stick counts as pushed past this much of its travel. */
export const STICK_THRESHOLD = 0.5;
/** Pixels a second at full push of the right stick. */
export const SCROLL_SPEED = 900;

// The standard controller layout (w3c.github.io/gamepad/#remapping).
const BUTTON = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  lb: 4,
  rb: 5,
  menu: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;
const AXIS = { leftX: 0, leftY: 1, rightY: 3 } as const;

const FOCUSABLE = [
  "a[href]",
  "button",
  "input:not([type='hidden'])",
  "select",
  "textarea",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
  "[role='tab']",
  "[role='radio']",
  "[role='option']",
  "[role='switch']",
  "[role='checkbox']",
].join(",");

const TEXT_TYPES = new Set(["", "text", "email", "password", "search", "tel", "url", "number"]);

const pressed = (pad: PadLike, index: number): boolean => pad.buttons[index]?.pressed === true;

/** What the controller is asking for right now. The D-pad wins over the stick. */
export function readPad(pad: PadLike): PadState {
  const x = pad.axes[AXIS.leftX] ?? 0;
  const y = pad.axes[AXIS.leftY] ?? 0;
  let direction: Direction | null = null;
  if (pressed(pad, BUTTON.up)) direction = "up";
  else if (pressed(pad, BUTTON.down)) direction = "down";
  else if (pressed(pad, BUTTON.left)) direction = "left";
  else if (pressed(pad, BUTTON.right)) direction = "right";
  else if (Math.abs(x) >= STICK_THRESHOLD || Math.abs(y) >= STICK_THRESHOLD) {
    // The stronger axis decides, so a slightly off-straight push still goes straight.
    if (Math.abs(x) > Math.abs(y)) direction = x > 0 ? "right" : "left";
    else direction = y > 0 ? "down" : "up";
  }
  const rightY = pad.axes[AXIS.rightY] ?? 0;
  return {
    direction,
    press: pressed(pad, BUTTON.a),
    back: pressed(pad, BUTTON.b),
    previousTab: pressed(pad, BUTTON.lb),
    nextTab: pressed(pad, BUTTON.rb),
    main: pressed(pad, BUTTON.menu),
    x: pressed(pad, BUTTON.x),
    y: pressed(pad, BUTTON.y),
    scroll: Math.abs(rightY) >= STICK_THRESHOLD ? rightY : 0,
  };
}

const boxOf = (el: Element): Box => el.getBoundingClientRect();
const hasArea = (box: Box): boolean => box.right - box.left > 0 && box.bottom - box.top > 0;

/** The part of the page a controller can reach: the open dialog, or everything. */
export function scopeOf(doc: Document): ParentNode {
  const open = doc.querySelectorAll<HTMLDialogElement>("dialog[open]");
  return open[open.length - 1] ?? doc;
}

/** Every control a controller can move to, in page order. */
export function reachable(doc: Document, rectOf: (el: Element) => Box = boxOf): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of scopeOf(doc).querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if ((el as HTMLButtonElement).disabled) continue;
    if (el.closest("[hidden], [inert]")) continue;
    // What a closed section holds keeps its place in the layout but is not shown.
    const closed = el.closest("details:not([open])");
    if (closed && !(el.matches("summary") && el.parentElement === closed)) continue;
    if (el.checkVisibility?.({ visibilityProperty: true }) === false) continue;
    if (!hasArea(rectOf(el))) continue;
    out.push(el);
  }
  return out;
}

/** How far `to` is from `from` going `direction`, or null when it is not that way. */
function distance(from: Box, to: Box, direction: Direction): number | null {
  const horizontal = direction === "left" || direction === "right";
  const forward = direction === "right" || direction === "down";
  const [fromStart, fromEnd, toStart, toEnd] = horizontal
    ? [from.left, from.right, to.left, to.right]
    : [from.top, from.bottom, to.top, to.bottom];
  const [fromLow, fromHigh, toLow, toHigh] = horizontal
    ? [from.top, from.bottom, to.top, to.bottom]
    : [from.left, from.right, to.left, to.right];

  const fromMid = (fromStart + fromEnd) / 2;
  const toMid = (toStart + toEnd) / 2;
  const along0 = toMid - fromMid;
  const aside0 = (toLow + toHigh) / 2 - (fromLow + fromHigh) / 2;
  const touching = toStart < fromEnd && toEnd > fromStart && toLow < fromHigh && toHigh > fromLow;
  if (touching) {
    // One control drawn over another (a tick box on a header): it lies whichever
    // way its middle is further from this one's middle, and no other way.
    if (Math.abs(along0) <= Math.abs(aside0) || along0 > 0 !== forward) return null;
  } else if (
    // Otherwise it has to be further along: its middle past this one's middle
    // and its far edge past this one's far edge.
    forward ? toMid <= fromMid || toEnd <= fromEnd : toMid >= fromMid || toStart >= fromStart
  ) {
    return null;
  }
  const along = Math.max(0, forward ? toStart - fromEnd : fromStart - toEnd);
  const aside = Math.max(0, toLow - fromHigh, fromLow - toHigh);
  // A control wholly to one side that starts no further along is beside this
  // one, not ahead of it: a wide field above a row of cards is up from each
  // card, and never left or right of one. Without this it cost nothing to get
  // to and beat the card next door.
  if (!touching && along === 0 && aside > 0) return null;
  // A control straight ahead beats a nearer one off to the side.
  const drift = Math.abs((toLow + toHigh) / 2 - (fromLow + fromHigh) / 2);
  return along + aside * 3 + drift / 100;
}

/** The control nearest to `from` in `direction`, or null when there is none. */
export function nearest(
  from: Box,
  controls: readonly HTMLElement[],
  direction: Direction,
  rectOf: (el: Element) => Box = boxOf,
): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const el of controls) {
    const score = distance(from, rectOf(el), direction);
    if (score !== null && score < bestScore) {
      best = el;
      bestScore = score;
    }
  }
  return best;
}

/** Where the D-pad goes from a control, or null when there is nothing that way. */
export function nextControl(
  from: HTMLElement,
  controls: readonly HTMLElement[],
  direction: Direction,
  rectOf: (el: Element) => Box = boxOf,
): HTMLElement | null {
  const others = controls.filter((el) => el !== from);
  // A bar that stays in view is always close by. Until the page has nothing
  // further that way, it would take focus from the middle of a long list.
  const page = from.closest("[data-pinned]")
    ? []
    : others.filter((el) => !el.closest("[data-pinned]"));
  return (
    nearest(rectOf(from), page, direction, rectOf) ??
    nearest(rectOf(from), others, direction, rectOf)
  );
}

/** Where to start when nothing has focus: the screen's first control, not the title bar's. */
function firstControl(controls: readonly HTMLElement[]): HTMLElement | null {
  return controls.find((el) => el.closest("main, dialog")) ?? controls[0] ?? null;
}

const isSelect = (el: Element): el is HTMLSelectElement => el instanceof HTMLSelectElement;
const isRange = (el: Element): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.type === "range";
const isText = (el: unknown): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type));

/** A box that takes typed text, and is not read-only or switched off. */
export const isTextBox = (el: unknown): el is HTMLInputElement | HTMLTextAreaElement =>
  isText(el) && !el.readOnly && !el.disabled;

/** Sent from a text box when A is pressed on it: the on-screen keyboard opens. */
export const TYPE_EVENT = "bootible:type";

function announceChange(el: HTMLElement): void {
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Move a list's choice one enabled option on, stopping at either end. */
function stepSelect(select: HTMLSelectElement, by: 1 | -1): void {
  for (let i = select.selectedIndex + by; i >= 0 && i < select.options.length; i += by) {
    if (select.options[i]?.disabled) continue;
    select.selectedIndex = i;
    announceChange(select);
    return;
  }
}

function stepRange(range: HTMLInputElement, by: 1 | -1): void {
  const before = range.value;
  if (by > 0) range.stepUp();
  else range.stepDown();
  if (range.value !== before) announceChange(range);
}

const NOTHING: PadState = {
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

/** The buttons that act once per press, however long they are held. */
const buttonsOf = (pad: PadState) => ({
  press: pad.press,
  back: pad.back,
  previousTab: pad.previousTab,
  nextTab: pad.nextTab,
  main: pad.main,
  x: pad.x,
  y: pad.y,
});

export interface ControllerOptions {
  doc?: Document;
  /** Where a control is on screen. Tests lay a page out with this. */
  rectOf?: (el: Element) => Box;
}

export interface Controller {
  /** Act on what the controller is asking for. `now` is in milliseconds. */
  update(pad: PadState, now: number): void;
  /** Forget anything held, as when the controller is unplugged. */
  release(): void;
}

/** The marker on a list or slider whose value the D-pad is changing. */
export const ADJUSTING = "data-adjusting";

export function createController(options: ControllerOptions = {}): Controller {
  const doc = options.doc ?? document;
  const rectOf = options.rectOf ?? boxOf;

  let held: Direction | null = null;
  let nextRepeat = 0;
  let was = buttonsOf(NOTHING);
  let lastTime: number | null = null;
  let adjusting: HTMLSelectElement | HTMLInputElement | null = null;

  function stopAdjusting(): void {
    adjusting?.removeAttribute(ADJUSTING);
    adjusting = null;
  }

  function current(): HTMLElement | null {
    const active = doc.activeElement;
    if (!(active instanceof HTMLElement) || active === doc.body) return null;
    return scopeOf(doc).contains(active) ? active : null;
  }

  function focus(el: HTMLElement): void {
    // focusVisible asks for the ring even though no key was pressed.
    el.focus({ focusVisible: true } as FocusOptions);
    el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  function move(direction: Direction): void {
    const from = current();
    if (adjusting && adjusting === from) {
      const by = direction === "down" || direction === "right" ? 1 : -1;
      if (isSelect(adjusting)) stepSelect(adjusting, by);
      else stepRange(adjusting, direction === "up" || direction === "right" ? 1 : -1);
      return;
    }
    stopAdjusting();
    const controls = reachable(doc, rectOf);
    if (!from || !hasArea(rectOf(from))) {
      const first = firstControl(controls);
      if (first) focus(first);
      return;
    }
    const next = nextControl(from, controls, direction, rectOf);
    if (next) focus(next);
  }

  function press(): void {
    const el = current();
    if (!el) {
      move("down");
      return;
    }
    if (isSelect(el) || isRange(el)) {
      if (adjusting === el) stopAdjusting();
      else {
        stopAdjusting();
        adjusting = el;
        el.setAttribute(ADJUSTING, "");
      }
      return;
    }
    // A text box already has the cursor; pressing it must not submit anything.
    // It asks for the on-screen keyboard instead.
    if (isText(el)) {
      if (isTextBox(el)) el.dispatchEvent(new CustomEvent(TYPE_EVENT, { bubbles: true }));
      return;
    }
    el.click();
  }

  function back(): void {
    if (adjusting) {
      stopAdjusting();
      return;
    }
    const scope = scopeOf(doc);
    if (scope instanceof HTMLDialogElement) {
      // The same thing Escape does: the dialog may refuse while it is busy.
      const cancel = new Event("cancel", { cancelable: true });
      if (scope.dispatchEvent(cancel)) scope.close();
      return;
    }
    const control = reachable(doc, rectOf).find((el) => el.matches("[data-back]"));
    control?.click();
  }

  function changeTab(by: 1 | -1): void {
    stopAdjusting();
    const scope = scopeOf(doc);
    const from = current();
    const lists = [...scope.querySelectorAll<HTMLElement>("[role='tablist']")].filter(
      (list) => !list.closest("[hidden], [inert]") && hasArea(rectOf(list)),
    );
    const list = lists.find((candidate) => from && candidate.contains(from)) ?? lists[0];
    if (!list) return;
    const tabs = [...list.querySelectorAll<HTMLElement>("[role='tab']")].filter(
      (tab) => !(tab as HTMLButtonElement).disabled && !tab.closest("[hidden]"),
    );
    const at = tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
    const next = tabs[at + by];
    if (!next) return;
    next.click();
    focus(next);
  }

  /** Press the control marked for this button, if the scope has one. */
  function shortcut(button: "x" | "y" | "lb" | "rb" | "menu"): boolean {
    const control = reachable(doc, rectOf).find((el) => el.dataset.pad === button);
    control?.click();
    return control !== undefined;
  }

  /** Go to the screen's one main button, wherever it is on a long page. It is not pressed. */
  function toMain(): void {
    stopAdjusting();
    const main = reachable(doc, rectOf).find((el) => el.matches(".btn-primary"));
    if (main) focus(main);
  }

  function scroll(amount: number, elapsedMs: number): void {
    const scope = scopeOf(doc);
    const region = scope instanceof HTMLElement ? scope : doc.querySelector<HTMLElement>(".views");
    region?.scrollBy?.({ top: (amount * SCROLL_SPEED * elapsedMs) / 1000 });
  }

  return {
    update(pad, now) {
      if (lastTime === null) {
        // Whatever is already held when the controller is first seen was not
        // meant for this page: it counts only once it is let go and pressed again.
        lastTime = now;
        held = pad.direction;
        nextRepeat = Number.POSITIVE_INFINITY;
        was = buttonsOf(pad);
        return;
      }
      const elapsed = Math.min(now - lastTime, 100);
      lastTime = now;

      // A control that lost focus some other way is no longer being adjusted.
      if (adjusting && doc.activeElement !== adjusting) stopAdjusting();

      if (pad.direction !== held) {
        held = pad.direction;
        if (held) {
          move(held);
          nextRepeat = now + REPEAT_AFTER_MS;
        }
      } else if (held && now >= nextRepeat) {
        move(held);
        nextRepeat = now + REPEAT_EVERY_MS;
      }

      if (pad.press && !was.press) press();
      if (pad.back && !was.back) back();
      if (pad.previousTab && !was.previousTab && !shortcut("lb")) changeTab(-1);
      if (pad.nextTab && !was.nextTab && !shortcut("rb")) changeTab(1);
      if (pad.main && !was.main && !shortcut("menu")) toMain();
      if (pad.x && !was.x) shortcut("x");
      if (pad.y && !was.y) shortcut("y");
      was = buttonsOf(pad);

      if (pad.scroll !== 0 && elapsed > 0) scroll(pad.scroll, elapsed);
    },
    release() {
      held = null;
      was = buttonsOf(NOTHING);
      lastTime = null;
      stopAdjusting();
    },
  };
}

const idle = (pad: PadState): boolean =>
  !pad.direction &&
  !pad.press &&
  !pad.back &&
  !pad.previousTab &&
  !pad.nextTab &&
  !pad.main &&
  !pad.x &&
  !pad.y &&
  pad.scroll === 0;

/** The parts of a window the controller loop uses. */
export interface ControllerWindow {
  document: Document;
  navigator: { getGamepads?: () => readonly (PadLike | null)[] };
  requestAnimationFrame(callback: (time: number) => void): number;
  cancelAnimationFrame(handle: number): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/**
 * Watch for a controller and let it drive the page. The loop only runs while one
 * is plugged in. `onUse` is told the first time a controller is used after a
 * mouse or finger was, so the page can switch to its controller look.
 * Returns a function that stops everything.
 */
export function startController(
  win: ControllerWindow = window,
  onUse: () => void = () => {},
  options: ControllerOptions = {},
): () => void {
  const controller = createController({ doc: win.document, ...options });
  let frame: number | null = null;

  // Only a controller with the standard layout. A flight stick, a wheel or a
  // button box has no A or D-pad where this looks for them, and often rests
  // with an axis at full travel or a switch held on.
  const pads = (): PadLike[] =>
    [...(win.navigator.getGamepads?.() ?? [])].filter(
      (pad): pad is PadLike =>
        pad !== null && pad.connected !== false && pad.mapping === "standard",
    );

  function tick(time: number): void {
    const connected = pads();
    if (connected.length === 0) {
      frame = null;
      controller.release();
      return;
    }
    // Whichever controller is being used drives; with none in use, nothing is held.
    const states = connected.map(readPad);
    const state = states.find((candidate) => !idle(candidate)) ?? states[0];
    if (state) {
      if (!idle(state)) onUse();
      controller.update(state, time);
    }
    frame = win.requestAnimationFrame(tick);
  }

  function wake(): void {
    if (frame === null && pads().length > 0) frame = win.requestAnimationFrame(tick);
  }

  win.addEventListener("gamepadconnected", wake);
  wake();

  return () => {
    win.removeEventListener("gamepadconnected", wake);
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = null;
    controller.release();
  };
}
