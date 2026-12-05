import type { StaticIp } from "@bootible/core";
import { el } from "../lib/dom";
import { Field, type FieldHandle, textInput } from "./Field";
import { ToggleRow } from "./ToggleRow";

export interface NetworkSettingsOptions {
  /** Current config; `undefined` = DHCP (the default). */
  value: StaticIp | undefined;
  /** Interfaces this device offers (e.g. Deck: wifi+ethernet; some devices: wifi only). */
  interfaces: ("wifi" | "ethernet")[];
  /**
   * Platform capability: inferred network params. ROG derives prefix/gateway/dns
   * from the host subnet ("minimize typing"), so when present they pre-fill on
   * enable and are shown read-only with an Edit reveal. Devices that can't infer
   * (Deck) omit it and the user fills the fields. Same component either way —
   * the difference is data, not a separate screen.
   */
  infer?: { prefix?: number; gateway?: string; dns?: string };
  onChange: (next: StaticIp | undefined) => void;
  /** The settings became valid or invalid (for a caller that gates Continue). */
  onValidity?: (valid: boolean) => void;
}

/** The editor element, plus a way to ask whether what it holds can be used. */
export interface NetworkSettingsElement extends HTMLElement {
  /** True on DHCP, or when every static field holds a usable value. */
  isValid(): boolean;
}

const IFACE_LABEL: Record<"wifi" | "ethernet", string> = { wifi: "Wi-Fi", ethernet: "Ethernet" };

/** A dotted IPv4 address: four numbers from 0 to 255, no leading zeros. */
export function isIpv4(text: string): boolean {
  const parts = text.split(".");
  return parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
}

/** Why an IP address can't be used, or null when it can. */
export function ipError(text: string): string | null {
  if (text === "") return "Enter the address the device should use, like 192.168.1.50.";
  if (!isIpv4(text)) return "Use four numbers from 0 to 255 separated by dots, like 192.168.1.50.";
  return null;
}

/** Why a prefix length can't be used, or null when it can. */
export function prefixError(text: string): string | null {
  if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 32) {
    return "Enter a whole number from 1 to 32. Most home networks use 24.";
  }
  return null;
}

/** Why a gateway can't be used, or null when it can (blank is allowed). */
export function gatewayError(text: string): string | null {
  if (text !== "" && !isIpv4(text)) {
    return "Use your router's address, like 192.168.1.1, or leave this blank.";
  }
  return null;
}

/** The DNS servers typed in one field, split on commas and spaces. */
function dnsList(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean);
}

/** Why a DNS list can't be used, or null when it can (blank is allowed). */
export function dnsError(text: string): string | null {
  const bad = dnsList(text).find((entry) => !isIpv4(entry));
  if (bad) return `“${bad}” isn't an IP address. List DNS servers like 1.1.1.1, 8.8.8.8.`;
  return null;
}

/**
 * One network/static-IP editor shared by every device. Default DHCP; enabling
 * static reveals interface + address + prefix + gateway + DNS with identical
 * layout and validation everywhere. Each field is checked as it is typed and
 * says what is wrong; nothing typed is ever silently replaced with a default.
 * (Cohesion standard: "same task = same experience"; capability differences are
 * expressed via `interfaces`/`infer`.)
 */
export function NetworkSettings(opts: NetworkSettingsOptions): NetworkSettingsElement {
  const { value, interfaces, infer, onChange } = opts;
  const root = el("div", "network-settings");

  let enabled = Boolean(value);
  // What the fields hold as text; `cfg` is the last config emitted.
  let prefixText = "";
  let cfg: StaticIp | undefined = value;
  let fieldsValid = true;

  const isValid = (): boolean => {
    if (!enabled || !cfg) return true;
    return (
      ipError(cfg.ip) === null &&
      prefixError(prefixText) === null &&
      gatewayError(cfg.gateway ?? "") === null &&
      dnsError(cfg.dns ?? "") === null
    );
  };
  const reportValidity = (): void => {
    const now = isValid();
    if (now !== fieldsValid) {
      fieldsValid = now;
      opts.onValidity?.(now);
    }
  };

  const fields = el("div", "ns-fields span-all");

  const emit = (patch: Partial<StaticIp>): void => {
    if (!cfg) return;
    cfg = { ...cfg, ...patch };
    onChange(cfg);
    reportValidity();
  };

  const renderFields = (start: StaticIp): void => {
    cfg = start;
    prefixText = String(start.prefix);

    const ifaceSel = el("select", "form-control");
    ifaceSel.dataset.field = "iface";
    for (const i of interfaces) {
      const o = document.createElement("option");
      o.value = i;
      o.textContent = IFACE_LABEL[i];
      if (start.iface === i) o.selected = true;
      ifaceSel.append(o);
    }
    ifaceSel.addEventListener("change", () =>
      emit({ iface: ifaceSel.value as "wifi" | "ethernet" }),
    );

    /** A text field that validates as it is typed (and once more on leaving). */
    const checked = (
      name: string,
      label: string,
      placeholder: string,
      val: string,
      validate: (text: string) => string | null,
      onInput: (text: string) => void,
      help?: string,
    ): FieldHandle<HTMLInputElement> => {
      const input = textInput();
      input.dataset.field = name;
      input.placeholder = placeholder;
      input.value = val;
      const field = Field({ label, control: input, help });
      // A value that arrives already wrong (a loaded profile) is flagged at once;
      // an untouched blank field isn't nagged about until it has been visited.
      if (val !== "") field.setError(validate(val));
      input.addEventListener("input", () => {
        const text = input.value.trim();
        field.setError(text === "" ? null : validate(text));
        onInput(text);
      });
      input.addEventListener("blur", () => field.setError(validate(input.value.trim())));
      return field;
    };

    const ip = checked("ip", "IP address", "192.168.1.50", start.ip, ipError, (text) =>
      emit({ ip: text }),
    );
    const prefix = checked(
      "prefix",
      "Prefix length (1 to 32)",
      "24",
      prefixText,
      prefixError,
      (text) => {
        prefixText = text;
        // Only a usable number is ever written into the config; anything else
        // stays on screen with its error, and isValid() reports false.
        if (prefixError(text) === null) emit({ prefix: Number(text) });
        else reportValidity();
      },
      "24 means a 255.255.255.0 network, the usual home setup.",
    );
    prefix.control.inputMode = "numeric";
    const gateway = checked(
      "gateway",
      "Gateway (optional)",
      "192.168.1.1",
      start.gateway ?? "",
      gatewayError,
      (text) => emit({ gateway: text || undefined }),
    );
    const dns = checked(
      "dns",
      "DNS servers (optional)",
      "1.1.1.1, 8.8.8.8",
      start.dns ?? "",
      dnsError,
      (text) => emit({ dns: text || undefined }),
    );

    const rest = [prefix.root, gateway.root, dns.root];
    const nodes: HTMLElement[] = [Field({ label: "Interface", control: ifaceSel }).root, ip.root];

    // Values the platform worked out are shown read-only until the user asks to
    // change them (ui-ux standard §3). Anything already different is editable.
    const inferred =
      infer !== undefined &&
      start.prefix === (infer.prefix ?? 24) &&
      (start.gateway ?? "") === (infer.gateway ?? "") &&
      (start.dns ?? "") === (infer.dns ?? "");
    if (inferred) {
      const summary = el("div", "ns-inferred");
      summary.dataset.field = "inferred";
      const text = el(
        "p",
        "ns-inferred-text",
        [
          `Prefix length ${start.prefix}`,
          start.gateway ? `gateway ${start.gateway}` : "",
          start.dns ? `DNS ${start.dns}` : "",
        ]
          .filter(Boolean)
          .join(", "),
      );
      const note = el("p", "ns-inferred-note", "Worked out from this computer's network.");
      const edit = el("button", "btn-ghost ns-inferred-edit", "Edit");
      edit.type = "button";
      edit.dataset.action = "edit-inferred";
      edit.setAttribute("aria-label", "Edit prefix length, gateway and DNS");
      for (const node of rest) node.hidden = true;
      edit.addEventListener("click", () => {
        summary.remove();
        for (const node of rest) node.hidden = false;
        prefix.control.focus();
      });
      const words = el("div", "ns-inferred-words");
      words.append(text, note);
      summary.append(words, edit);
      nodes.push(summary);
    }
    nodes.push(...rest);
    fields.replaceChildren(...nodes);
  };

  root.append(
    ToggleRow({
      label: "Static IP",
      desc: "Off, the device gets its address from your router automatically (DHCP).",
      checked: enabled,
      data: { toggle: "static" },
      className: "span-all",
      onChange: (on) => {
        enabled = on;
        if (on) {
          const start: StaticIp = {
            iface: interfaces[0] ?? "wifi",
            ip: "",
            prefix: infer?.prefix ?? 24,
            ...(infer?.gateway ? { gateway: infer.gateway } : {}),
            ...(infer?.dns ? { dns: infer.dns } : {}),
          };
          renderFields(start);
          onChange(start);
        } else {
          cfg = undefined;
          fields.replaceChildren();
          onChange(undefined);
        }
        reportValidity();
      },
    }),
    fields,
  );

  if (value) renderFields(value);
  fieldsValid = isValid();

  return Object.assign(root, { isValid });
}
