// The renderer entry / app shell: the delegated DOM handlers that span screens,
// the route registry, and the boot sequence. Screens live in features/*: the
// account flow (features/auth), the device pickers (features/rog/device), and
// the shared wizard (features/wizard) that every device goes through. A device
// family plugs into the wizard with an adapter (features/*/adapter), imported
// here so it registers itself.
import "@fontsource/archivo/latin-400.css";
import "@fontsource/archivo/latin-600.css";
import "@fontsource/archivo/latin-800.css";
import "./styles.css";
import "./styles/components.css";
import "./styles/media.css";
import "./styles/screens.css";
import "./styles/shell.css";
import "./features/android/adapter";
import "./features/deck/adapter";
import "./features/rog/adapter";
import appIcon from "./assets/app-icon.svg";
import appIconSmall from "./assets/app-icon-32.svg";
import { afterSignIn, cloud, refreshAccount } from "./features/auth";
import {
  hydrateDevices,
  hydratePlatforms,
  selectDeviceAndGo,
  selectPlatform,
} from "./features/rog/device";
import { startWatching } from "./features/rog/watch";
import { hydrateVerifyExisting } from "./features/verify/existing";
import { enterAccess, enterApps, enterConfigure, enterMedia } from "./features/wizard/screens";
import { artifactPath } from "./lib/done";
import { registerRoute, syncFromHash } from "./lib/router";

// Brand mark in the sysbar + window favicon (Vite resolves the hashed URL).
// The yellow B has its own black edge, so the one file works on both themes.
const markImg = document.querySelector<HTMLImageElement>("#brand-mark");
if (markImg) markImg.src = appIconSmall;
const favicon = document.querySelector<HTMLLinkElement>("#favicon");
if (favicon) favicon.href = appIconSmall;
const welcomeLogo = document.querySelector<HTMLImageElement>("#welcome-logo");
if (welcomeLogo) welcomeLogo.src = appIcon;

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

// The footer shows the real app version (the only place a version appears).
const versionText = document.querySelector<HTMLElement>("#app-version");
if (versionText && window.bootible?.version) {
  versionText.textContent = `v${window.bootible.version}`;
}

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

// External links open in the system browser (not a new Electron window).
document.addEventListener("click", (event) => {
  const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="http"]');
  if (!link) return;
  event.preventDefault();
  void window.bootible?.openPath?.(link.href);
});

// "Open files" opens what the finished flow produced (a file or a folder).
document.addEventListener("click", (event) => {
  if (!(event.target as HTMLElement).closest('[data-action="open-artifact"]')) return;
  const path = artifactPath();
  if (path) void window.bootible?.openPath?.(path);
});

// Route registry: each view's on-enter handler. Views without one are just
// shown; their interactions are wired by global listeners.
registerRoute("platform", () => void hydratePlatforms());
registerRoute("devices", () => void hydrateDevices());
registerRoute("configure", () => void enterConfigure());
registerRoute("apps", () => void enterApps());
registerRoute("access", () => void enterAccess());
registerRoute("media", () => void enterMedia());
registerRoute("verify", () => hydrateVerifyExisting());
registerRoute("watch", () => void startWatching());

// First render. Resolve the session BEFORE painting so a signed-in user doesn't
// flash the welcome screen before being redirected in. Views stay hidden until
// then; if the check is slow, a "Connecting…" panel says so and offers a way to
// carry on without it, so a hung network never leaves a blank window.
const CONNECTING_AFTER_MS = 600;
document.body.classList.add("booting");
void (async () => {
  const wait = document.querySelector<HTMLElement>("#boot-wait");
  const showWait = setTimeout(() => wait?.removeAttribute("hidden"), CONNECTING_AFTER_MS);
  let abandoned = false;
  const continueOffline = new Promise<"offline">((resolve) => {
    document.querySelector<HTMLButtonElement>("#boot-offline")?.addEventListener(
      "click",
      () => {
        abandoned = true;
        resolve("offline");
      },
      { once: true },
    );
  });
  try {
    if (cloud) {
      const account = await Promise.race([refreshAccount(), continueOffline]);
      if (account !== "offline" && account.signedIn && !location.hash) {
        // afterSignIn picks the screen; it stands down if the user gave up waiting.
        const routed = await Promise.race([afterSignIn(() => !abandoned), continueOffline]);
        if (routed !== "offline") return;
      }
    }
    if (abandoned) location.hash = "platform";
    else syncFromHash();
  } finally {
    clearTimeout(showWait);
    wait?.setAttribute("hidden", "");
    document.body.classList.remove("booting");
  }
})();
