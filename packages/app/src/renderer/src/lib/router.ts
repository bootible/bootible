// The hash router, decoupled from every feature. It owns the view list, view
// switching, and the device-pick guard; features register a handler per view via
// registerRoute() and reach navigation via syncFromHash() — so the router imports
// no feature, and a feature (auth, ROG, …) can import the router without a cycle.
import { RETIRED_VIEWS, resolveView } from "./nav";
import { accountSkipped, session } from "./session";
import { surface } from "./surface";

export const VIEWS = [
  "welcome",
  "synckey",
  "verifymail",
  "twofa",
  "twofasetup",
  "youraccount",
  "platform",
  "devices",
  "home",
  "configure",
  "apps",
  "access",
  "media",
  "watch",
  "verify",
  "done",
] as const;

/** Screens only the page on bootible.dev has. The app's own markup has none of
 *  them (web/html adds them), so in the desktop app their names stay unknown. */
export const WEB_VIEWS = ["saved", "code"] as const;

export type View = (typeof VIEWS)[number] | (typeof WEB_VIEWS)[number];

const APP_NAME = "bootible";

function viewEl(view: View): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.view[data-view="${view}"]`);
}

/** The window title for a screen: its `data-title`, else its heading. */
function titleFor(view: View): string {
  const root = viewEl(view);
  const name = (root?.dataset.title ?? root?.querySelector("h1")?.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return name ? `${name} — ${APP_NAME}` : APP_NAME;
}

// Headings are often filled in after the screen is shown (the device's name, a
// result), so the window title follows the heading for as long as it is current.
let titleWatch: MutationObserver | null = null;
function followTitle(view: View): void {
  titleWatch?.disconnect();
  titleWatch = null;
  document.title = titleFor(view);
  const heading = viewEl(view)?.querySelector("h1");
  if (!heading || typeof MutationObserver === "undefined") return;
  titleWatch = new MutationObserver(() => {
    document.title = titleFor(view);
  });
  titleWatch.observe(heading, { childList: true, characterData: true, subtree: true });
}

/** Move keyboard and screen-reader focus to the new screen's heading, so the
 *  next Tab starts at the top of the screen, not at a button that is now hidden. */
function focusHeading(view: View): void {
  const heading = viewEl(view)?.querySelector<HTMLElement>("h1");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

let shown: View | null = null;

function show(view: View): void {
  const changed = shown !== view;
  shown = view;
  document.body.dataset.view = view;
  if (!changed) return;
  // Always land at the top of the new screen (Continue used to drop you mid-page).
  requestAnimationFrame(() => {
    document.querySelector(".views")?.scrollTo({ top: 0 });
    viewEl(view)?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  });
}

// view → on-enter handler. A view with no handler is just shown (its interactions
// are wired by global listeners elsewhere).
const routes = new Map<View, () => void>();

/** Register a feature's on-enter handler for a view. */
export function registerRoute(view: View, handler: () => void): void {
  routes.set(view, handler);
}

/** Drive the active view from the URL hash so screens are deep-linkable. */
export function syncFromHash(): void {
  const requested = location.hash.replace(/^#/, "");
  // A device screen reached by deep link or reload has lost its device, and an
  // unknown hash names no screen: resolveView picks where to go instead.
  const view = resolveView(requested, surface.web ? [...VIEWS, ...WEB_VIEWS] : VIEWS, {
    deviceId: session.deviceId,
    platformId: session.platformId,
    // The page on bootible.dev has no accounts, so no welcome screen either.
    pastWelcome: surface.web || session.signedIn || accountSkipped(),
  }) as View;
  // An old picker route says which list it meant; the picker screen reads it.
  const picker = RETIRED_VIEWS[requested]?.picker;
  if (picker) session.pickerKind = picker;
  // Correct the address in place so Back doesn't return to the bad entry.
  if (requested && view !== requested) history.replaceState(null, "", `#${view}`);
  const changed = shown !== view;
  show(view);
  routes.get(view)?.();
  if (changed) {
    followTitle(view);
    focusHeading(view);
  }
}

window.addEventListener("hashchange", syncFromHash);
