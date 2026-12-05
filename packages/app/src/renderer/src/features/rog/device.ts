import type { DeviceOption, PlatformOption } from "@bootible/core";
import { capabilitiesFor } from "@bootible/core/browser";
import { StatusMessage } from "../../components/StatusMessage";
import { currentAdapter } from "../../lib/device-adapter";
import { el, fill } from "../../lib/dom";
import { icon } from "../../lib/icons";
import { DEVICE_BRAND, DEVICE_LOGOS, logoEl, logoTone, OS_LOGOS } from "../../lib/logos";
import { choosePlatform, session } from "../../lib/session";

// ── device picker (page 1 platform → page 2 device → summary) ───────────────
// A platform/device card, styled like the persona method-cards. Only what can be
// set up today is listed: the picker is not a roadmap, so an entry that isn't
// ready or in preview is left out rather than shown as a dead card.
const SELECTABLE = new Set(["ready", "preview"]);

/** True for a platform or device the user can actually pick. */
export function isSelectable(option: { status: string }): boolean {
  return SELECTABLE.has(option.status);
}

/** The arrow that ends a card the user can move forward with. */
function arrow(): HTMLElement {
  const wrap = el("span", "arrow");
  wrap.append(icon("arrow-right"));
  return wrap;
}

/** The card's badge: a masked brand logo when we have one, else its initial. */
function badge(logoUrl: string | undefined, logoId: string, title: string): HTMLElement {
  const node = logoUrl
    ? logoEl(logoUrl, `method-icon method-icon-img${logoTone(logoId)}`)
    : el("span", "method-icon", title.trim().charAt(0).toUpperCase());
  node.setAttribute("aria-hidden", "true");
  return node;
}

function pickCard(
  kind: "platform" | "device",
  id: string,
  title: string,
  desc: string,
  status: string,
): HTMLElement {
  const card = el("button", "method-card") as HTMLButtonElement;
  card.type = "button";
  card.dataset.pick = kind;
  card.dataset.id = id;
  const logoId = kind === "platform" ? id : (DEVICE_BRAND[id] ?? id);
  const logoUrl = kind === "platform" ? OS_LOGOS[logoId] : DEVICE_LOGOS[logoId];
  const main = el("span", "method-main");
  main.append(el("span", "method-name", title));
  if (desc) main.append(el("span", "method-desc", desc));
  const meta = el("span", "method-meta");
  // "Preview" is real state worth saying; "ready" is the default and says nothing.
  if (status === "preview") meta.append(el("span", "group-tag", "preview"));
  meta.append(arrow());
  card.append(badge(logoUrl, logoId, title), main, meta);
  return card;
}

/** Page 1 — render the platform families. */
export async function hydratePlatforms(): Promise<void> {
  const api = window.bootible;
  const list = document.querySelector<HTMLElement>(".platform-list");
  if (!api?.getPlatforms || !list) return;
  list.replaceChildren(StatusMessage({ kind: "loading", message: "Loading platforms…" }));
  let platforms: PlatformOption[] = [];
  try {
    platforms = await api.getPlatforms();
  } catch {
    list.replaceChildren(
      StatusMessage({
        kind: "error",
        message: "Couldn't load the device list.",
        onRetry: () => void hydratePlatforms(),
      }),
    );
    return;
  }
  list.replaceChildren(
    ...platforms
      .filter(isSelectable)
      .map((p) => pickCard("platform", p.id, p.label, p.blurb, p.status)),
  );
}

/** A platform card was picked: remember it and show its devices. The `devices`
 *  route renders the list, so a reload or Forward shows it again. */
export function selectPlatform(id: string): void {
  choosePlatform(id);
  location.hash = "devices";
}

/** Page 2 — render the devices for the chosen platform (session.platformId). */
export async function hydrateDevices(platformId: string = session.platformId): Promise<void> {
  const api = window.bootible;
  const list = document.querySelector<HTMLElement>(".device-list");
  if (!api?.getDevices || !list) return;
  list.replaceChildren(StatusMessage({ kind: "loading", message: "Loading devices…" }));
  let devices: DeviceOption[] = [];
  try {
    devices = await api.getDevices(platformId);
  } catch {
    list.replaceChildren(
      StatusMessage({
        kind: "error",
        message: "Couldn't load the devices for this platform.",
        onRetry: () => void hydrateDevices(platformId),
      }),
    );
    return;
  }
  const selectable = devices.filter(isSelectable);
  if (selectable.length === 0) {
    list.replaceChildren(
      StatusMessage({
        kind: "empty",
        message: "No devices can be set up on this platform yet. Go back and pick another.",
      }),
    );
    return;
  }
  list.replaceChildren(...selectable.map((d) => pickCard("device", d.id, d.name, "", d.status)));
}

/** Record the picked device and fill the summary screen from its summary. */
export async function selectDeviceAndGo(id: string): Promise<void> {
  const api = window.bootible;
  if (!api?.selectDevice) return;
  const device = await api.selectDevice(id);
  if (!device) return;
  session.deviceId = id;
  session.deviceName = device.name;
  // The OS picks the device adapter; every device then goes through the same
  // wizard, starting at configure.
  session.deviceOs = device.os;
  fill("name", device.name);
  fill("system", device.system);
  fill("device-sub", `${device.system} handheld, selected.`);
  // Only devices with a verifier get "Verify existing device" (capability rule).
  const verifyBtn = document.querySelector<HTMLElement>("[data-verify-existing]");
  if (verifyBtn) verifyBtn.hidden = !capabilitiesFor(id)?.verify;
  // What bootible does for this device, and its real first step.
  const home = currentAdapter()?.home;
  fill("flow", home?.flow ?? "");
  fill("next-step", home?.firstStep ?? "");
  location.hash = "home";
}
