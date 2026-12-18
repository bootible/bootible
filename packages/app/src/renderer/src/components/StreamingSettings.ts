import { el } from "../lib/dom";
import { surface } from "../lib/surface";
import { ChoiceCards } from "./ChoiceCards";
import { Field, textInput } from "./Field";
import { PasswordField } from "./PasswordField";
import { ToggleRow } from "./ToggleRow";

export interface StreamingValue {
  sunshineEnabled: boolean;
  sunshineUser?: string;
  sunshinePass?: string;
  /** Set the Sunshine password on the device during setup, not baked onto the USB. */
  sunshinePromptPass?: boolean;
  /** Also set up Sunshine on THIS PC (host) — only meaningful when showHost. */
  sunshineHost?: boolean;
  moonlight: boolean;
  /** Also set up Moonlight on THIS PC (host) — only meaningful when showHost. */
  moonlightHost?: boolean;
  /** With Apollo also picked, the server that starts with Windows. */
  startsWithWindows?: "sunshine" | "apollo";
}

export interface StreamingSettingsOptions {
  value: StreamingValue;
  /** Offer "also install on this computer" (the ROG is set up from the computer
   *  it will stream with; the Deck's other end is a separate machine). The computer
   *  is offered the other end of each role: Moonlight for a device that streams,
   *  Sunshine for a device that plays streams. */
  showHost?: boolean;
  /** Apollo is picked in the app list. It can't run beside Sunshine, so the
   *  person chooses which one starts with Windows. */
  alsoApollo?: boolean;
  onChange(next: StreamingValue): void;
}

/**
 * Game-streaming settings shared across devices, organised by what the user
 * wants to do rather than by product (ui-ux standard §3): "Stream from this
 * device" (Sunshine, with its sign-in beneath), "Play streams on this device"
 * (Moonlight), and "Also install on this computer". The Sunshine password uses
 * PasswordField, so the plaintext-on-USB warning and the "set it on the device
 * instead" choice are the same everywhere. The device wires what "on the
 * device" means (Deck prompts in provision.sh; ROG sets it on first run).
 */
export function StreamingSettings(o: StreamingSettingsOptions): HTMLElement {
  // Track the live value in a mutable object so one control's change doesn't clobber
  // another's (e.g. ticking "defer" must not wipe the username typed moments earlier).
  const v = { ...o.value };
  const emit = (patch: Partial<StreamingValue>): void => {
    Object.assign(v, patch);
    o.onChange({ ...v });
  };
  const root = el("div", "streaming-settings");

  root.append(
    ToggleRow({
      label: "Stream from this device",
      desc: "Installs Sunshine, so this device's games can be played on another screen with Moonlight.",
      checked: v.sunshineEnabled,
      data: { toggle: "sunshine" },
      className: "span-all",
      onChange: (on) => emit({ sunshineEnabled: on }),
    }),
  );

  if (v.sunshineEnabled) {
    const creds = el("div", "span-all field-stack streaming-credentials");
    const user = textInput();
    user.dataset.field = "sunshine-user";
    user.value = v.sunshineUser ?? "";
    user.addEventListener("input", () => emit({ sunshineUser: user.value.trim() || undefined }));
    creds.append(
      Field({
        label: "Sunshine username (optional)",
        control: user,
        help: surface.web
          ? "The script asks you to choose the password on the device."
          : "Set a sign-in now and there is nothing to type on the device.",
      }).root,
    );
    // A password typed on a web page would sit in the downloaded file in plain
    // text, so the page never takes one.
    if (!surface.web) {
      creds.append(
        PasswordField({
          label: "Sunshine password (optional)",
          value: v.sunshinePass ?? "",
          deferred: Boolean(v.sunshinePromptPass),
          deferLabel: "Set the Sunshine password on the device during setup instead",
          onChange: (val) => emit({ sunshinePass: val || undefined }),
          onDeferChange: (deferred) =>
            emit({
              sunshinePromptPass: deferred,
              sunshinePass: deferred ? undefined : v.sunshinePass,
            }),
        }),
      );
    }
    root.append(creds);
    if (o.alsoApollo) {
      const choice = ChoiceCards({
        legend: "Starts with Windows",
        options: [
          {
            id: "sunshine",
            title: "Sunshine",
            description: "Apollo stays off until you start it.",
          },
          { id: "apollo", title: "Apollo", description: "Sunshine stays off until you start it." },
        ],
        selected: v.startsWithWindows ?? "sunshine",
        onChange: (id) => emit({ startsWithWindows: id === "apollo" ? "apollo" : "sunshine" }),
      });
      const wrap = el("div", "span-all streaming-server");
      wrap.dataset.field = "starts-with-windows";
      wrap.append(
        el(
          "p",
          "form-field-help",
          "Apollo is in your apps too. Apollo and Sunshine can't run at the same time, so only one starts with Windows.",
        ),
        choice.root,
      );
      root.append(wrap);
    }
  }

  root.append(
    ToggleRow({
      label: "Play streams on this device",
      desc: "Installs Moonlight, to play games streamed from a computer running Sunshine.",
      checked: v.moonlight,
      data: { toggle: "moonlight" },
      className: "span-all",
      onChange: (on) => emit({ moonlight: on }),
    }),
  );

  if (o.showHost && (v.sunshineEnabled || v.moonlight)) {
    const host = el("fieldset", "span-all streaming-host");
    host.append(el("legend", "streaming-host-legend", "Also install on this computer"));
    if (v.moonlight) {
      host.append(
        ToggleRow({
          label: "Sunshine",
          desc: "So this computer can stream its games to the device.",
          checked: Boolean(v.sunshineHost),
          data: { toggle: "sunshine-host" },
          onChange: (on) => emit({ sunshineHost: on }),
        }),
      );
    }
    if (v.sunshineEnabled) {
      host.append(
        ToggleRow({
          label: "Moonlight",
          desc: "So this computer can play streams from the device.",
          checked: Boolean(v.moonlightHost),
          data: { toggle: "moonlight-host" },
          onChange: (on) => emit({ moonlightHost: on }),
        }),
      );
    }
    root.append(host);
  }

  return root;
}
