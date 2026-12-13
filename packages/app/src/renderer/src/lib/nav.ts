/** The only screens that make sense before a device is chosen: the account
 *  screens, the two pickers, and the web page's list of saved profiles and its code
 *  pad (a profile or a code names its own device). Every other screen reads the selected device
 *  (its capabilities, its choices, its device-tagged profiles), so the rule is
 *  "everything except these", not a hand-kept list that a new screen can be
 *  left off. */
export const NO_DEVICE_VIEWS: ReadonlySet<string> = new Set([
  "welcome",
  "synckey",
  "verifymail",
  "twofa",
  "youraccount",
  "platform",
  "devices",
  "saved",
  "code",
]);

/**
 * True when a device-dependent screen was reached without a selected device — i.e.
 * via a deep link or a reload, which resets the renderer's selectedDeviceId. The
 * desktop USB-builder has no auto-detected handheld to fall back on, so the only
 * recovery is sending the user back to pick a device. Without this, configure runs
 * device-less: profiles get hidden and new saves are written untagged.
 */
export function needsDevicePick(view: string, selectedDeviceId: string): boolean {
  return !NO_DEVICE_VIEWS.has(view) && !selectedDeviceId;
}

/**
 * Routes name tasks, not devices. These are the routes that used to name a
 * device or a sub-step, each with the task route that replaced it, so an old
 * link or history entry lands on the right screen instead of dead-ending. The
 * four old Deck pickers became one picker; `picker` says which list they meant.
 */
export const RETIRED_VIEWS: Readonly<Record<string, { view: string; picker?: string }>> = {
  base: { view: "configure" },
  customise: { view: "configure" },
  android: { view: "configure" },
  deck: { view: "configure" },
  account: { view: "access" },
  wifi: { view: "access" },
  decksetup: { view: "access" },
  build: { view: "media" },
  deckbuild: { view: "media" },
  deckapps: { view: "apps", picker: "apps" },
  deckemu: { view: "apps", picker: "emulators" },
  deckplugins: { view: "apps", picker: "plugins" },
  deckpm: { view: "apps", picker: "password-managers" },
  // Two-factor was turned on and off from the account menu; it is on the Account screen now.
  twofasetup: { view: "youraccount" },
};

export interface NavState {
  /** The selected device model id, "" before one is picked. */
  deviceId: string;
  /** The platform whose devices are listed, "" before one is picked. */
  platformId: string;
  /** Signed in, or chose to carry on without an account. */
  pastWelcome: boolean;
}

/**
 * The screen to show for a requested hash. A retired route goes to the task
 * route that replaced it. An empty or unknown hash goes to the
 * platform picker (or the welcome screen for someone who has neither signed in
 * nor skipped it), never to a device screen with no device. A device screen
 * without a device goes to the platform picker, and the model list without a
 * platform does too.
 */
export function resolveView(asked: string, known: readonly string[], state: NavState): string {
  const requested = RETIRED_VIEWS[asked]?.view ?? asked;
  if (!requested || !known.includes(requested)) return state.pastWelcome ? "platform" : "welcome";
  if (needsDevicePick(requested, state.deviceId)) return "platform";
  if (requested === "devices" && !state.platformId) return "platform";
  return requested;
}
