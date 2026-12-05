// The entry for the page at bootible.dev/setup: the desktop app's wizard, in a
// browser. It has the same screens and the same adapters; what differs is the
// bridge behind them (web/bridge) and the last step, which hands over a script
// to download instead of building media. No accounts, no profiles, and nothing
// that reaches a device: those belong to the app.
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
import { enterAccess, enterApps, enterConfigure, enterMedia } from "../features/wizard/screens";
import { registerRoute, syncFromHash } from "../lib/router";
import { wireShell } from "../lib/shell-events";

const markImg = document.querySelector<HTMLImageElement>("#brand-mark");
if (markImg) markImg.src = appIconSmall;
const favicon = document.querySelector<HTMLLinkElement>("#favicon");
if (favicon) favicon.href = appIconSmall;

wireShell((url) => {
  window.open(url, "_blank", "noopener");
});

// The brand is the way back to the device picker from anywhere.
document.querySelector<HTMLButtonElement>("#brand-home")?.addEventListener("click", () => {
  location.hash = "platform";
});

registerRoute("platform", () => void hydratePlatforms());
registerRoute("devices", () => void hydrateDevices());
registerRoute("configure", () => void enterConfigure());
registerRoute("apps", () => void enterApps());
registerRoute("access", () => void enterAccess());
registerRoute("media", () => void enterMedia());

syncFromHash();
