// How the person is driving the app: mouse, finger or controller. The page
// says so on its root element and the stylesheet does the rest:
//   data-targets="large"     a finger or a controller: every control is 44px
//   data-input="controller"  a controller: a heavier focus ring, and the
//                            footer says what the buttons do
import { type ControllerOptions, type ControllerWindow, startController } from "./controller";

/** The footer line that says what the controller's buttons do. */
export const HINTS_ID = "pad-hints";

export type InputWindow = ControllerWindow & {
  matchMedia?: (query: string) => {
    matches: boolean;
    addEventListener?: (type: "change", listener: () => void) => void;
    removeEventListener?: (type: "change", listener: () => void) => void;
  };
};

/**
 * Keep the root element's input marks true, and let a controller drive the
 * page. Returns a function that stops watching.
 */
export function watchInput(win: InputWindow = window, options: ControllerOptions = {}): () => void {
  const doc = win.document;
  const root = doc.documentElement;
  const finger = win.matchMedia?.("(pointer: coarse)");
  let controller = false;

  function mark(): void {
    if (controller) root.dataset.input = "controller";
    else delete root.dataset.input;
    if (controller || finger?.matches) root.dataset.targets = "large";
    else delete root.dataset.targets;
    const hints = doc.getElementById(HINTS_ID);
    if (hints) hints.hidden = !controller;
  }

  // A mouse click hands the page back to the mouse. A finger does not: the
  // controller's owner may tap the screen now and then and still be on the pad.
  function onPointer(event: Event): void {
    if (!controller || (event as PointerEvent).pointerType !== "mouse") return;
    controller = false;
    mark();
  }

  const stopController = startController(
    win,
    () => {
      if (controller) return;
      controller = true;
      mark();
    },
    options,
  );
  win.addEventListener("pointerdown", onPointer);
  finger?.addEventListener?.("change", mark);
  mark();

  return () => {
    stopController();
    win.removeEventListener("pointerdown", onPointer);
    finger?.removeEventListener?.("change", mark);
  };
}
