import { el } from "../lib/dom";
import { ToggleRow } from "./ToggleRow";

export interface RemoteAccessOption {
  id: string;
  label: string;
  desc: string;
  enabled: boolean;
  /** Greyed out + uncheckable (e.g. RDP on Windows Home). */
  disabled?: boolean;
  /** Why it's disabled, shown on its own line under the description. */
  note?: string;
}

export interface RemoteAccessSettingsOptions {
  options: readonly RemoteAccessOption[];
  onToggle(id: string, enabled: boolean): void;
}

/**
 * Capability-driven remote-access toggles shared across devices — each device passes
 * the options it supports (Deck: Remote Desktop + Tailscale; ROG: RDP). SSH lives in its own
 * editor; this is the rest of "reach this device remotely". An option the device
 * can't use stays in place, disabled, with its reason.
 */
export function RemoteAccessSettings(o: RemoteAccessSettingsOptions): HTMLElement {
  const root = el("div", "remote-access");
  for (const opt of o.options) {
    root.append(
      ToggleRow({
        label: opt.label,
        desc: opt.desc,
        checked: opt.enabled,
        disabled: opt.disabled,
        reason: opt.note,
        data: { toggle: opt.id },
        onChange: (on) => o.onToggle(opt.id, on),
      }),
    );
  }
  return root;
}
