import { selectDeviceAndGo, selectPlatform } from "../features/rog/device";

/**
 * The delegated handlers every surface shares (the desktop app and the page on
 * bootible.dev): moving between screens, picking a platform or device, and the
 * password reveal toggle. `openExternal` is how a link out is opened: the
 * system browser from the app, a new tab from the page.
 */
export function wireShell(openExternal: (url: string) => void): void {
  // Navigation: any [data-go] control sets the hash, which drives the view.
  // A [data-back] control pops real history, so Back always returns to the screen
  // you actually came from regardless of which flow led here.
  document.addEventListener("click", (event) => {
    const back = (event.target as HTMLElement).closest<HTMLElement>("[data-back]");
    if (back) {
      history.back();
      return;
    }
    const trigger = (event.target as HTMLElement).closest<HTMLElement>("[data-go]");
    if (!trigger) return;
    const target = trigger.dataset.go;
    if (target) location.hash = target;
  });

  // Card clicks on the platform and device pickers.
  document.addEventListener("click", (event) => {
    const card = (event.target as HTMLElement).closest<HTMLElement>("[data-pick]");
    if (!card) return;
    const id = card.dataset.id ?? "";
    if (card.dataset.pick === "platform") selectPlatform(id);
    else if (card.dataset.pick === "device") void selectDeviceAndGo(id);
  });

  // Password reveal toggles (eye icon).
  document.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLElement>("[data-reveal]");
    if (!btn?.dataset.reveal) return;
    const input = document.getElementById(btn.dataset.reveal) as HTMLInputElement | null;
    if (!input) return;
    const shown = input.type === "password";
    input.type = shown ? "text" : "password";
    // The icon follows the input's type in CSS; the name and state follow here.
    if (btn.hasAttribute("aria-pressed")) {
      btn.setAttribute("aria-pressed", String(shown));
      const label = btn.getAttribute("aria-label");
      if (label)
        btn.setAttribute("aria-label", label.replace(/^(Show|Hide)/, shown ? "Hide" : "Show"));
    }
  });

  // Links out never replace the wizard: the choices live in this page. A link to
  // a macOS settings pane goes the same way; main opens it only on a Mac.
  document.addEventListener("click", (event) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>(
      'a[href^="http"], a[href^="x-apple.systempreferences:"]',
    );
    if (!link) return;
    event.preventDefault();
    openExternal(link.href);
  });
}
