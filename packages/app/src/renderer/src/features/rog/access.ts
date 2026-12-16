import { capabilitiesFor, sshKeyIdentity, windowsComputerName } from "@bootible/core/browser";
import type { Capabilities } from "../../lib/capabilities";
import type { SummaryRow } from "../../lib/device-adapter";
import { rog } from "../../lib/rog-state";
import { session } from "../../lib/session";
import { surface } from "../../lib/surface";
import { rogAccessTools } from "./access-tools";
import { rogProfile } from "./profile";
import { isCleanInstall } from "./request";
import { offeredKeys, tickedKeys } from "./ssh-keys";

// What the access screen shows for a Windows handheld: name, account, edition,
// network (with Wi-Fi), streaming, remote access, SSH, default browser, images.

/** Load what access needs: this computer's SSH keys (all ticked for a new setup;
 *  a loaded one brings its own choice) and its subnet, so the network editor can infer the rest. Neither is
 *  required: without them the editor simply offers less. */
export async function prepareRogAccess(): Promise<void> {
  const api = window.bootible;
  if (api?.getHostSshKeys) {
    try {
      rog.hostSshKeys = await api.getHostSshKeys();
    } catch {
      rog.hostSshKeys = [];
    }
    if (!rog.sshHydrated) {
      for (const k of rog.hostSshKeys) rog.selectedKeyIds.add(sshKeyIdentity(k.publicKey));
      rog.sshHydrated = true;
    }
  }
  if (!rog.netSuggestion && api?.suggestNetwork) {
    try {
      rog.netSuggestion = await api.suggestNetwork();
    } catch {}
  }
}

export function rogAccess(): Partial<Capabilities> {
  const cap = capabilitiesFor(session.deviceId);
  const clean = isCleanInstall();
  // A downloaded script finds the edition out on the device (and skips Remote
  // Desktop on Home), so the page does not ask for it.
  const pro = surface.web || rog.edition === "pro";
  const out: Partial<Capabilities> = {
    deviceName: {
      value: rog.hostname,
      set: (v) => {
        rog.hostname = v;
      },
      placeholder: "my-handheld",
      help: "Its computer name on your network, and the name you SSH to.",
      resulting: windowsComputerName,
      limitNote: "Windows names are 15 characters at most: letters, numbers and hyphens.",
    },
    // A single downloaded file carries no images and saves no profile.
    images: surface.web
      ? undefined
      : {
          title: "Personalise",
          items: [
            {
              label: "Choose wallpaper…",
              path: rog.wallpaperPath,
              set: (p) => {
                rog.wallpaperPath = p;
              },
            },
            {
              label: "Choose lock screen…",
              path: rog.lockscreenPath,
              set: (p) => {
                rog.lockscreenPath = p;
              },
            },
          ],
        },
    defaultBrowser: {
      selectedApps: [...rog.selectedApps],
      value: rog.defaultBrowser,
      set: (id) => {
        rog.defaultBrowser = id;
      },
    },
    profileSave: surface.web ? undefined : rogProfile,
  };

  // A clean install creates the account and picks the edition; a restored
  // factory image already has both.
  if (clean) {
    out.account = {
      modes: [
        {
          id: "local",
          title: "Local account",
          description: "Fully hands-off, with no sign-in prompts. Add a Microsoft account later.",
          tag: "zero-touch",
        },
        {
          id: "microsoft",
          title: "Microsoft account",
          description: "Setup pauses once for your sign-in, then carries on by itself.",
          tag: "one prompt",
        },
      ],
      mode: rog.accountMode,
      setMode: (id) => {
        rog.accountMode = id === "microsoft" ? "microsoft" : "local";
      },
      local:
        rog.accountMode === "local"
          ? {
              user: rog.acctUser,
              setUser: (v) => {
                rog.acctUser = v;
              },
              pass: rog.acctPass,
              setPass: (v) => {
                rog.acctPass = v;
              },
            }
          : undefined,
      note: "Stored only in the answer file on your USB.",
    };
    out.edition = {
      title: "Windows edition",
      options: [
        { id: "home", title: "Home", description: "What most handhelds ship with." },
        { id: "pro", title: "Pro", description: "Adds Remote Desktop hosting." },
      ],
      selected: rog.edition,
      onChange: (id) => {
        rog.edition = id === "pro" ? "pro" : "home";
        // Home can't host Remote Desktop.
        if (rog.edition !== "pro") rog.rdp = false;
      },
    };
  }

  if (cap?.network.staticIp ?? true) {
    const guess = rog.netSuggestion;
    out.network = {
      value: rog.staticIp,
      set: (next) => {
        rog.staticIp = next;
      },
      interfaces: cap?.network.interfaces ?? ["wifi", "ethernet"],
      infer:
        !surface.web && guess && (cap?.network.inferFromHost ?? true)
          ? { prefix: guess.prefix, gateway: guess.gateway, dns: guess.gateway }
          : undefined,
      // Wi-Fi is pre-seeded into a clean install's answer file only.
      wifi: clean
        ? {
            ssid: rog.wifiSsid,
            pass: rog.wifiPass,
            set: (ssid, pass) => {
              rog.wifiSsid = ssid;
              rog.wifiPass = pass;
            },
          }
        : undefined,
    };
  }

  if (cap?.streaming ?? true) {
    out.streaming = {
      // "Also on this computer" installs through the desktop app.
      showHost: !surface.web,
      // Apollo comes from the app list and can't run beside Sunshine.
      alsoApollo: () => rog.selectedApps.has("apollo"),
      value: () => ({
        sunshineEnabled: rog.sunshineEnabled,
        sunshineUser: rog.sunshineUser || undefined,
        sunshinePass: rog.sunshinePromptPass ? undefined : rog.sunshinePass || undefined,
        sunshinePromptPass: rog.sunshinePromptPass,
        sunshineHost: rog.sunshineHost,
        moonlight: rogAccessTools.moonlight.on(),
        moonlightHost: rog.moonlightHost,
        startsWithWindows: rog.streamingServer,
      }),
      set: (next) => {
        rog.sunshineEnabled = next.sunshineEnabled;
        rog.sunshineUser = next.sunshineUser ?? "";
        rog.sunshinePromptPass = Boolean(next.sunshinePromptPass);
        rog.sunshinePass = next.sunshinePromptPass ? "" : (next.sunshinePass ?? "");
        rog.sunshineHost = Boolean(next.sunshineHost);
        rogAccessTools.moonlight.set(next.moonlight);
        rog.moonlightHost = Boolean(next.moonlightHost);
        rog.streamingServer = next.startsWithWindows === "apollo" ? "apollo" : "sunshine";
      },
    };
  }

  out.remoteAccess = {
    options: () => [
      {
        id: "rdp",
        label: "Windows Remote Desktop",
        desc: "The full Windows desktop via mstsc, from another machine.",
        enabled: rog.rdp && pro,
        disabled: !pro,
        note: surface.web
          ? "Needs Windows Pro. Skipped on Windows Home."
          : pro
            ? undefined
            : "Needs Windows Pro.",
      },
      {
        id: "tailscale",
        label: "Tailscale",
        desc: "A private network to reach this device from anywhere. Sign in to Tailscale on the device after setup.",
        enabled: rogAccessTools.tailscale.on(),
      },
    ],
    toggle: (id, on) => {
      if (id === "rdp") rog.rdp = on;
      else if (id === "tailscale") rogAccessTools.tailscale.set(on);
    },
  };

  if (cap?.ssh ?? true) {
    out.ssh = {
      get hostKeys() {
        return offeredKeys();
      },
      keyNames: () => rog.sshKeyNames,
      namesChecked: () => {
        rog.sshKeyNames = [];
      },
      showPort: false,
      value: () => ({
        hostKeyIds: [...rog.selectedKeyIds],
        pastedKeys: rog.pastedKeys,
        githubUser: rog.githubUser || undefined,
      }),
      set: (next) => {
        rog.selectedKeyIds.clear();
        for (const id of next.hostKeyIds) rog.selectedKeyIds.add(id);
        rog.pastedKeys = next.pastedKeys;
        rog.githubUser = next.githubUser ?? "";
      },
      github: rog.github,
      generateKey: surface.web
        ? undefined
        : async () => {
            const created = await window.bootible?.generateHostSshKey?.(
              `${session.deviceName} via bootible`,
            );
            if (!created) return false;
            if (!rog.hostSshKeys.some((k) => k.id === created.id)) rog.hostSshKeys.push(created);
            rog.selectedKeyIds.add(sshKeyIdentity(created.publicKey));
            rog.sshKeyNames = [];
            return true;
          },
    };
  }
  return out;
}

/** What is chosen on the access screen, for the summary rail. */
export function rogAccessSummary(): SummaryRow[] {
  const keys = tickedKeys().length + rog.pastedKeys.length + rog.github.keys.length;
  const streaming = [
    rog.sunshineEnabled && "Sunshine",
    rogAccessTools.moonlight.on() && "Moonlight",
  ].filter(Boolean);
  const rows: SummaryRow[] = [
    { key: "name", value: windowsComputerName(rog.hostname) || "Windows picks one" },
  ];
  if (isCleanInstall()) {
    rows.push({
      key: "account",
      value:
        rog.accountMode === "local"
          ? rog.acctUser.trim() || "username needed"
          : "Microsoft sign-in",
    });
    rows.push({ key: "edition", value: rog.edition === "pro" ? "Pro" : "Home", detail: true });
    rows.push({ key: "wi-fi", value: rog.wifiSsid.trim() || "not pre-seeded", detail: true });
  }
  rows.push(
    { key: "address", value: rog.staticIp?.ip || "automatic (DHCP)" },
    { key: "streaming", value: streaming.join(", ") || "off", detail: true },
    { key: "ssh keys", value: String(keys) },
  );
  return rows;
}
