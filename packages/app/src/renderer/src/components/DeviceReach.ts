import type { DeviceVerifyResult } from "@bootible/core";
import { el } from "../lib/dom";
import { withIcon } from "../lib/icons";
import { Field, textInput } from "./Field";
import { statusLine } from "./StatusMessage";
import { VerifyReport } from "./VerifyReport";

/** Something the user can type that the account name can be worked out from
 *  (Windows: the Microsoft account email). */
export interface UserSource {
  label: string;
  help: string;
  placeholder?: string;
  /** What was typed last time, filled in. */
  value: string;
  set(value: string): void;
  /** The account name for what is typed so far, or null when there is none. */
  suggest(typed: string): string | null;
}

export interface DeviceReachOptions {
  /** Navigate to the Watch (find-my-device) screen. Omit for a device set up a
   *  while ago: its beacon only runs for ~10 minutes after setup, so the
   *  address is the only way to reach it. */
  onFindDevice?: () => void;
  /** SSH-verify the device at an address (device-appropriate command). */
  onVerify: (ip: string, user: string) => Promise<DeviceVerifyResult>;
  /** Account-name field placeholder (Windows: OOBE name · Deck: usually "deck"). */
  userPlaceholder?: string;
  /** The account the app already knows the device signs in as, filled in. */
  user?: string;
  /** The address or name the app already knows for the device, filled in. */
  address?: string;
  /** For a device whose account name the app does not know: a field the
   *  name is suggested from. */
  userSource?: UserSource;
}

/**
 * The shared "after you write the USB" end state: find-my-device (beacon) + reach
 * it directly by address (IP / hostname / Tailscale / NordVPN Meshnet) with an SSH
 * verify. Used by BOTH build screens (ROG + Deck) so the two present the identical
 * end state. The address check is a real form (labelled fields, Enter submits)
 * with a live status line. Self-contained (its own listeners, generated ids) so
 * two instances — one per build screen — coexist without id collisions.
 */
export function DeviceReach(opts: DeviceReachOptions): HTMLElement {
  const root = el("div", "device-reach");

  const onFindDevice = opts.onFindDevice;
  if (onFindDevice) {
    const heading = el("p", "device-reach-title", "Find your device ");
    heading.append(el("span", "device-reach-when", "(once it has booted and finished)"));
    const sub = el(
      "p",
      "device-reach-text",
      "When setup finishes, the device beacons on your network for ~10 minutes — open Find my device and it'll appear, no IP needed.",
    );
    const findWrap = el("div", "device-reach-actions");
    // Secondary: this block sits in a completion panel whose screen already has
    // its one primary action (Write).
    const findBtn = el("button", "btn-ghost", "Find my device");
    findBtn.type = "button";
    findBtn.addEventListener("click", () => onFindDevice());
    findWrap.append(findBtn);
    const orLine = el(
      "p",
      "device-reach-text",
      "…or reach it directly by address (handy over Tailscale or NordVPN Meshnet):",
    );
    root.append(heading, sub, findWrap, orLine);
  } else {
    root.append(
      el(
        "p",
        "device-reach-text",
        "Its address on your network — an IP, hostname, Tailscale IP or NordVPN Meshnet IP — and the account it signs in as.",
      ),
    );
  }

  const form = el("form", "device-reach-form");
  form.noValidate = true;
  const userIn = textInput();
  userIn.dataset.field = "user";
  userIn.placeholder = opts.userPlaceholder ?? "account from OOBE";
  userIn.value = opts.user ?? "";
  const ipIn = textInput();
  ipIn.dataset.field = "address";
  ipIn.placeholder = "192.168.1.50 or my-handheld";
  ipIn.value = opts.address ?? "";
  const source = opts.userSource;
  const userField = Field({
    label: "Account name",
    control: userIn,
    help: source
      ? "A suggestion. Windows can use a different name, so change it if this one is refused."
      : undefined,
    className: "device-reach-user",
  });
  let sourceField: HTMLElement | null = null;
  if (source) {
    const sourceIn = textInput("email");
    sourceIn.dataset.field = "user-source";
    sourceIn.placeholder = source.placeholder ?? "";
    sourceIn.value = source.value;
    let suggested = source.suggest(source.value);
    if (!userIn.value && suggested) userIn.value = suggested;
    sourceIn.addEventListener("input", () => {
      source.set(sourceIn.value);
      const next = source.suggest(sourceIn.value);
      // Only while the name is empty or still our own suggestion: a name the
      // user typed is theirs.
      if (userIn.value === "" || userIn.value === suggested) {
        userIn.value = next ?? "";
        if (next) userField.setError(null);
      }
      suggested = next;
    });
    sourceField = Field({
      label: source.label,
      control: sourceIn,
      help: source.help,
      className: "device-reach-source",
    }).root;
  }
  const ipField = Field({
    label: "Device address",
    control: ipIn,
    help: "An IP, hostname, Tailscale IP or NordVPN Meshnet IP.",
    className: "device-reach-address",
  });
  const verifyBtn = withIcon(el("button", "btn-ghost", "Verify"), "arrow-right", "after");
  verifyBtn.type = "submit";
  if (sourceField) form.append(sourceField);
  form.append(userField.root, ipField.root, verifyBtn);

  const out = el("div", "device-reach-status");
  const status = statusLine(out);
  const report = el("div", "device-reach-report");

  let busy = false;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy) return;
    void (async () => {
      const ip = ipIn.value.trim();
      const user = userIn.value.trim();
      report.replaceChildren();
      status.clear();
      userField.setError(user ? null : "Enter the account the device signs in as.");
      ipField.setError(
        ip ? null : "Enter the device's IP, hostname, Tailscale IP or NordVPN Meshnet IP.",
      );
      if (!user) {
        userIn.focus();
        return;
      }
      if (!ip) {
        ipIn.focus();
        return;
      }
      status.set({
        kind: "loading",
        message: `Reaching ${user}@${ip} over SSH and checking everything it was set up with…`,
      });
      busy = true;
      verifyBtn.disabled = true;
      try {
        const r = await opts.onVerify(ip, user);
        status.clear();
        report.replaceChildren(VerifyReport(r));
      } catch {
        status.set({
          kind: "error",
          message: `Couldn't check ${ip}. Make sure the device is on and on this network, then try again.`,
        });
      } finally {
        busy = false;
        verifyBtn.disabled = false;
      }
    })();
  });

  root.append(form, out, report);
  return root;
}
