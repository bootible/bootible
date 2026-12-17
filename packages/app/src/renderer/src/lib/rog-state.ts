import type { AppGroup, BaseOption, HostSshKey, StaticIp } from "@bootible/core";
import type { ProfileState } from "./capabilities";

/**
 * The state of a Windows handheld setup: every choice the shared wizard screens
 * collect for it, in one object (reassign its properties; mutate the Sets and
 * objects in place). The Windows adapter (features/rog/adapter.ts) binds the
 * shared sections to it; the screens themselves never read it.
 */
export const rog = {
  // ── SSH / GitHub (the sign-in key editor) ──
  sshHydrated: false,
  // The last GitHub key lookup: who for, the keys (baked at build), and whether
  // it failed. The shared SSH section fills it in.
  github: {
    fetchedFor: "",
    keys: [] as string[],
    failed: false,
    // GitHub has no account of that name (a mistyped name).
    notFound: false,
    pending: undefined as Promise<void> | undefined,
  },
  pastedKeys: [] as string[],
  githubUser: "",
  hostSshKeys: [] as HostSshKey[],
  // The keys a loaded setup carries, as public-key lines: they may belong to
  // another computer (features/rog/ssh-keys.ts).
  savedSshKeys: [] as string[],
  // A setup from before that kept only the file names of its keys. Those don't
  // say which keys they were, so the person is asked to choose again.
  sshKeyNames: [] as string[],
  // Which keys are ticked, by sshKeyIdentity.
  selectedKeyIds: new Set<string>(),
  // ── streaming / remote access ──
  sunshineEnabled: false,
  sunshineUser: "",
  sunshinePass: "", // held in JS; the shared PasswordField owns the input
  sunshinePromptPass: false, // defer — set on the device instead of baking onto the USB
  sunshineHost: false, // also install the Sunshine host on this PC
  // With Apollo also picked in the app list, the server that starts with Windows.
  streamingServer: "sunshine" as "sunshine" | "apollo",
  moonlight: false,
  moonlightHost: false, // also install the Moonlight client on this PC
  rdp: false, // Windows Remote Desktop (Pro only)
  // ── account / clean-install (the typed source of truth — the account-screen
  //    inputs mirror these, so profile capture + gatherUsbRequest read state, not
  //    the DOM; matches the Deck's deckState round-trip) ──
  hostname: "",
  edition: "home" as "home" | "pro",
  accountMode: "local" as "local" | "microsoft",
  acctUser: "", // clean-install local admin: required, never defaulted
  acctPass: "",
  // Typed on "Find your device" to suggest the account name Windows made.
  // Kept for this run of the app only: not in a profile, not sent anywhere.
  msEmail: "",
  wifiSsid: "",
  wifiPass: "",
  // ── base / catalog / customise ──
  baseOptions: [] as BaseOption[], // cached base list (device summary + customise label)
  selectedBaseId: "",
  customiseHydrated: false,
  keepRestoredCustomise: false,
  disabledModules: new Set<string>(), // unticked floor/base modules
  enabledExtras: new Set<string>(), // ticked optional extras (incl. "apps")
  selectedRemovals: new Set<string>(),
  // ── app / emulator picker ──
  appGroups: [] as AppGroup[],
  selectedApps: new Set<string>(),
  defaultBrowser: undefined as string | undefined, // catalog id of the browser to set default
  openGroups: new Set<string>(), // which app-picker groups are expanded
  appsHydrated: false,
  // ── network ──
  netSuggestion: null as { prefix: number; gateway: string; subnet: string } | null,
  staticIp: undefined as StaticIp | undefined,
  // ── personalize ──
  wallpaperPath: "",
  lockscreenPath: "",
  // ── profiles ──
  profile: { loadedName: "", status: "", statusKind: "success", baseline: null } as ProfileState,
  // ── Windows image for the install USB ──
  usbState: { isoId: "", isoPath: "", regionId: "", keyboardId: "" },
};
