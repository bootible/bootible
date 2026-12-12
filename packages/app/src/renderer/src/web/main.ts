// The entry for the page at bootible.dev/setup: the desktop app's wizard, in a
// browser. It has the same screens and the same adapters; what differs is the
// bridge behind them (web/bridge) and the last step, which hands over a script
// to download instead of building media. It has no account of its own: a phone
// signs in and lends the page an hour's read of the account's saved profiles
// (web/saved). Nothing here reaches a device: that belongs to the app.
import "./setup";
import "@fontsource/archivo/latin-400.css";
import "@fontsource/archivo/latin-600.css";
import "@fontsource/archivo/latin-800.css";
import "../styles.css";
import "../styles/components.css";
import "../styles/media.css";
import "../styles/screens.css";
import "../styles/shell.css";
import "./web.css";
import "../features/deck/adapter";
import "../features/rog/adapter";
import appIconSmall from "../assets/app-icon-32.svg";
import { hydrateDevices, hydratePlatforms } from "../features/rog/device";
import { enterAccess, enterApps, enterConfigure } from "../features/wizard/screens";
import { watchInput } from "../lib/input-mode";
import { registerRoute, syncFromHash } from "../lib/router";
import { wireShell } from "../lib/shell-events";
import { enterCode } from "./code";
import { keepChoices, restoreChoices } from "./keep";
import { clearLoadedProfile, enterLastStep, enterSaved } from "./saved";

const markImg = document.querySelector<HTMLImageElement>("#brand-mark");
if (markImg) markImg.src = appIconSmall;
const favicon = document.querySelector<HTMLLinkElement>("#favicon");
if (favicon) favicon.href = appIconSmall;

wireShell((url) => {
  window.open(url, "_blank", "noopener");
});
watchInput();

// The brand is the way back to the device picker from anywhere.
document.querySelector<HTMLButtonElement>("#brand-home")?.addEventListener("click", () => {
  location.hash = "platform";
});

registerRoute("platform", () => void hydratePlatforms());
registerRoute("saved", () => void enterSaved());
registerRoute("code", () => enterCode(clearLoadedProfile));
registerRoute("devices", () => void hydrateDevices());
registerRoute("configure", () => void enterConfigure());
registerRoute("apps", () => void enterApps());
registerRoute("access", () => void enterAccess());
registerRoute("media", () => void enterLastStep());

// A reload returns to the same step with every choice as it was, except the
// passwords, which are never kept (web/keep). The first screen waits for the
// choices, so it is drawn once and drawn right.
window.addEventListener("pagehide", keepChoices);
void restoreChoices().finally(syncFromHash);
