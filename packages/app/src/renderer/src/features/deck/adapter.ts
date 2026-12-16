import { capabilitiesFor } from "@bootible/core/browser";
import type { Capabilities, OptionsBinding, ToggleSpec } from "../../lib/capabilities";
import { type DeviceAdapter, registerAdapter, type SummaryRow } from "../../lib/device-adapter";
import { session } from "../../lib/session";
import { surface } from "../../lib/surface";
import { sendToHandheld } from "../../web/code";
import { deckDownload } from "../../web/download";
import { webWallpaper } from "../../web/wallpaper";
import { deckProfile, deckState } from "./config";
import { deckMedia } from "./media";
import { deckPickers, loadDeckApps } from "./pickers";

// The Steam Deck adapter: it binds the shared wizard screens to deckState and
// declares what a SteamOS device can do. No screen knows it is showing a Deck.

// The last GitHub key lookup (the keys themselves are fetched on the device by
// the provision script; this is for the editor's live count).
const github = { fetchedFor: "", keys: [] as string[], failed: false };

const count = (kind: keyof typeof deckPickers): number => deckPickers[kind]?.count() ?? 0;

function toggle(
  label: string,
  desc: string,
  changes: string,
  get: () => boolean,
  set: (on: boolean) => void,
): ToggleSpec {
  return { label, desc, changes, checked: get(), onChange: set };
}

/** The on/off options under the app lists. The summary counts the same ones. */
function optionGroups(): OptionsBinding["groups"] {
  return [
    {
      title: "Compatibility",
      rows: [
        toggle(
          "Proton-GE (latest)",
          "GloriousEggroll's Proton build: better compatibility for many non-Steam and anti-cheat games.",
          "downloads the latest GE into compatibilitytools.d",
          () => deckState.proton.ge,
          (on) => {
            deckState.proton.ge = on;
          },
        ),
        toggle(
          "ProtonUp-Qt",
          "An app to install and update Proton-GE and other compatibility tools later.",
          "flatpak net.davidotek.pupgui2",
          () => deckState.proton.protonUpQt,
          (on) => {
            deckState.proton.protonUpQt = on;
          },
        ),
        toggle(
          "protontricks",
          "Per-game Winetricks for fixing specific titles.",
          "flatpak com.github.Matoking.protontricks",
          () => deckState.proton.protontricks,
          (on) => {
            deckState.proton.protontricks = on;
          },
        ),
      ],
    },
    {
      title: "Extras",
      rows: [
        toggle(
          "Waydroid",
          "Run Android apps on the Deck. The installer is interactive: finish it on the device.",
          "stages the Waydroid installer",
          () => deckState.waydroid,
          (on) => {
            deckState.waydroid = on;
          },
        ),
        toggle(
          "StickDeck",
          "Use the Deck as a wireless gamepad for your PC.",
          "installs StickDeck (latest release)",
          () => deckState.stickdeck,
          (on) => {
            deckState.stickdeck = on;
          },
        ),
      ],
    },
    {
      title: "System",
      rows: [
        toggle(
          "Btrfs snapshot before changes",
          "A safe rollback point: undo everything if a tweak misbehaves.",
          "btrfs snapshot of / before any change",
          () => deckState.createSnapshot,
          (on) => {
            deckState.createSnapshot = on;
          },
        ),
        toggle(
          "Fit the Steam keyboard",
          "Keeps Steam's Desktop Mode keyboard on screen at any display scale. Steam's own windows then stay at 100% size.",
          "sets 96 dpi for X11 apps and pins the keyboard above the panel",
          () => deckState.keyboardFit,
          (on) => {
            deckState.keyboardFit = on;
          },
        ),
      ],
    },
  ];
}

function configure(): Partial<Capabilities> {
  return {
    // Profiles are kept by the desktop app; a web page has nowhere to keep them.
    profileLoad: surface.web ? undefined : deckProfile,
    pickers: {
      title: "Apps and plugins",
      rows: [
        {
          kind: "apps",
          label: "Apps",
          desc: "Browsers, comms, media, launchers (Heroic, Lutris, Bottles), streaming and more, grouped by category.",
          count: () => count("apps"),
        },
        {
          kind: "emulators",
          label: "Emulators",
          desc: "EmuDeck (sets everything up) or standalone RetroArch, Dolphin, PCSX2, PPSSPP, DuckStation, RetroDeck.",
          count: () => count("emulators"),
        },
        {
          kind: "plugins",
          label: "Decky plugins",
          desc: "PowerTools, SteamGridDB, ProtonDB Badges and 100+ more, most-installed first.",
          count: () => count("plugins"),
          gate: toggle(
            "Decky Loader",
            "The plugin framework for Gaming Mode. It adds a plugin menu to the Quick Access panel.",
            "installs decky-loader",
            () => deckState.decky.enabled,
            (on) => {
              deckState.decky.enabled = on;
            },
          ),
        },
        {
          kind: "password-managers",
          label: "Password managers",
          desc: "1Password, Bitwarden, KeePassXC, Proton Pass. Pick any; choose Flatpak or Distrobox.",
          count: () => count("password-managers"),
        },
      ],
    },
    options: { groups: optionGroups() },
  };
}

function access(): Partial<Capabilities> {
  const cap = capabilitiesFor(session.deviceId);
  const out: Partial<Capabilities> = {
    deviceName: {
      value: deckState.hostname ?? "",
      set: (v) => {
        deckState.hostname = v.trim() || undefined;
      },
      placeholder: "steamdeck",
      help: "Its name on your network, and the name you SSH to. Blank keeps the name it has (steamdeck on a fresh install).",
    },
    // Gaming Mode has no wallpaper, so this is the Desktop Mode one. On the web
    // the picture is kept by the page (web/wallpaper.ts) and carried inside
    // the script; the app keeps a path and copies the file onto the stick.
    images: surface.web
      ? {
          title: "Personalise",
          note: "The picture is shrunk to fit and carried inside your script. Downloading the script uploads nothing.",
          items: [
            {
              label: "Choose Desktop Mode wallpaper…",
              path: webWallpaper()?.name ?? "",
              set: () => {},
            },
          ],
        }
      : {
          title: "Personalise",
          items: [
            {
              label: "Choose Desktop Mode wallpaper…",
              path: deckState.wallpaperPath ?? "",
              set: (p) => {
                deckState.wallpaperPath = p || undefined;
              },
            },
          ],
        },
    remoteAccess: {
      options: () => [
        {
          id: "rdp",
          label: "Remote Desktop",
          desc: "Use Desktop Mode from a PC with Windows Remote Desktop, signing in as deck.",
          enabled: deckState.rdp,
        },
        {
          id: "tailscale",
          label: "Tailscale",
          desc: "A mesh VPN to reach the Deck securely from anywhere (run 'tailscale up' on it to sign in).",
          enabled: deckState.tailscale,
        },
      ],
      toggle: (id, on) => {
        if (id === "rdp") deckState.rdp = on;
        else if (id === "tailscale") deckState.tailscale = on;
      },
    },
    defaultBrowser: {
      selectedApps: deckState.flatpakApps,
      value: deckState.defaultBrowser,
      set: (id) => {
        deckState.defaultBrowser = id;
      },
    },
    profileSave: surface.web ? undefined : deckProfile,
  };

  if (cap?.network.staticIp ?? true) {
    out.network = {
      value: deckState.staticIp,
      set: (next) => {
        deckState.staticIp = next;
      },
      interfaces: cap?.network.interfaces ?? ["wifi", "ethernet"],
    };
  }

  if (cap?.streaming ?? true) {
    out.streaming = {
      showHost: false,
      value: () => ({
        sunshineEnabled: deckState.sunshine.enabled,
        sunshineUser: deckState.sunshine.user,
        sunshinePass: deckState.sunshine.pass,
        sunshinePromptPass: deckState.sunshine.promptPass,
        moonlight: deckState.flatpakApps.includes("moonlight"),
      }),
      set: (next) => {
        deckState.sunshine = {
          enabled: next.sunshineEnabled,
          user: next.sunshineUser,
          pass: next.sunshinePass,
          promptPass: next.sunshinePromptPass,
        };
        const set = new Set(deckState.flatpakApps);
        if (next.moonlight) set.add("moonlight");
        else set.delete("moonlight");
        deckState.flatpakApps = [...set];
      },
    };
  }

  if (cap?.ssh ?? true) {
    out.ssh = {
      hostKeys: [],
      showPort: true,
      value: () => ({
        hostKeyIds: [],
        pastedKeys: deckState.ssh.authorizedKeys,
        githubUser: deckState.ssh.githubUser,
        port: deckState.ssh.port,
      }),
      set: (next) => {
        deckState.ssh.authorizedKeys = next.pastedKeys;
        deckState.ssh.githubUser = next.githubUser;
        deckState.ssh.port = next.port ?? 22;
        deckState.ssh.enabled = next.pastedKeys.length > 0 || Boolean(next.githubUser);
      },
      github,
    };
  }
  return out;
}

function summary(step: string): SummaryRow[] {
  if (step === "configure") {
    return [
      { key: "apps", value: String(count("apps")) },
      { key: "emulators", value: String(count("emulators")) },
      {
        key: "decky",
        value: deckState.decky.enabled ? `on, ${count("plugins")} plugins` : "off",
      },
      {
        key: "password managers",
        value: String(count("password-managers")),
        detail: true,
      },
      ...optionGroups().map(({ title, rows }) => ({
        key: title.toLowerCase(),
        value: `${rows.filter((row) => row.checked).length} of ${rows.length}`,
        detail: true,
      })),
    ];
  }
  if (step !== "access") return [];
  const streaming = [
    deckState.sunshine.enabled && "Sunshine",
    deckState.flatpakApps.includes("moonlight") && "Moonlight",
  ].filter(Boolean);
  return [
    // A blank name sets nothing: the Deck keeps the name it has.
    { key: "name", value: deckState.hostname || "not changed" },
    { key: "address", value: deckState.staticIp?.ip || "automatic (DHCP)" },
    { key: "streaming", value: streaming.join(", ") || "off", detail: true },
    { key: "ssh", value: deckState.ssh.enabled ? "on" : "off" },
  ];
}

const steamOsAdapter: DeviceAdapter = {
  get home() {
    return {
      flow: surface.web
        ? "your setup, on the SteamOS you have"
        : "your setup, on the SteamOS you have or a fresh install",
      firstStep: "choose your setup",
    };
  },
  get copy() {
    return {
      configure: surface.web
        ? "Pick what the script sets up on the SteamOS you have. Your games stay as they are."
        : "Pick what bootible sets up. You choose later whether it runs on the SteamOS you have or on a fresh install.",
      access: "Name it, choose how you'll reach it, and set up game streaming.",
      media: surface.web
        ? "Check the list, then download your script."
        : "Choose how to apply your setup.",
    };
  },
  get steps() {
    return surface.web
      ? { media: { label: "Download", title: "Download your script" } }
      : undefined;
  },
  // The picker counts need the Flatpak catalog (it says which ids are emulators).
  prepareConfigure: async () => {
    await loadDeckApps();
  },
  configure,
  configureIncomplete: () => "",
  access,
  media: () => (surface.web ? [deckDownload(), sendToHandheld()] : deckMedia()),
  pickers: () =>
    deckState.decky.enabled
      ? deckPickers
      : Object.fromEntries(Object.entries(deckPickers).filter(([kind]) => kind !== "plugins")),
  summary,
  reach: () => ({
    user: "deck",
    address: deckState.staticIp?.ip || deckState.hostname || "",
    userPlaceholder: "account, e.g. deck",
  }),
};

registerAdapter("steamos", steamOsAdapter);
