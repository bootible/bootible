/**
 * The IPC contract between the Electron layers (renderer ⇄ preload ⇄ main) — the
 * shapes of the messages they pass. Declared ONCE here so the three layers can't
 * drift apart silently: previously each request/result interface was hand-copied
 * into both main and preload, and TypeScript checked each against its own copy.
 *
 * These are pure data types (no Electron/Node imports), so they live in core and
 * everyone imports them. Profiles (Profile/ProfileSummary) are deliberately not
 * here — they belong with the profile/cloud modules.
 */
import type { AndroidConfig } from "./android-config";
import type { AdbDevice, AndroidFacts } from "./android-device";
import type { AndroidStep } from "./android-plan";
import type { AndroidSource } from "./catalog";
import type { DeckConfig } from "./deck-config";
import type { StaticIp } from "./static-ip";
import type { VerifyCheck } from "./verify";

/**
 * The IPC channel names, declared once so preload (ipcRenderer.invoke/on) and main
 * (ipcMain.handle / webContents.send) reference the SAME string — a typo or drift
 * in a hand-copied literal silently breaks a call with no compile error. Values are
 * the exact wire strings; keys are readable aliases. (Electron app/webContents
 * lifecycle events — activate, window-all-closed, … — are not IPC and stay inline.)
 */
export const CHANNELS = {
  appReopen: "app:reopen",
  appUpdateChanged: "update:changed",
  appUpdateGet: "update:get",
  appUpdateRestart: "update:restart",
  appsGroups: "apps:groups",
  basePlan: "base:plan",
  basesGet: "bases:get",
  beaconDevice: "beacon:device",
  cloudAccountCall: "cloud:accountCall",
  cloudCancelSocial: "cloud:cancelSocial",
  cloudKeyStatus: "cloud:keyStatus",
  cloudOpenAccountPage: "cloud:openAccountPage",
  cloudRequestPasswordReset: "cloud:requestPasswordReset",
  cloudResendVerification: "cloud:resendVerification",
  cloudResetPassphrase: "cloud:resetPassphrase",
  cloudSetupKey: "cloud:setupKey",
  cloudSignInEmail: "cloud:signInEmail",
  cloudSignInSocial: "cloud:signInSocial",
  cloudSignOut: "cloud:signOut",
  cloudSignUpEmail: "cloud:signUpEmail",
  cloudStatus: "cloud:status",
  cloudSyncNow: "cloud:syncNow",
  cloudUnlock: "cloud:unlock",
  cloudUnlockRecovery: "cloud:unlockRecovery",
  cloudVerifyBackupCode: "cloud:verifyBackupCode",
  cloudVerifyTotp: "cloud:verifyTotp",
  configExport: "config:export",
  androidAdbInstall: "android:adb-install",
  androidApkBrowse: "android:apk-browse",
  androidApkForget: "android:apk-forget",
  androidApkKeep: "android:apk-keep",
  androidPictureKeep: "android:picture-keep",
  androidAccountOpen: "android:account-open",
  androidAdbStatus: "android:adb-status",
  androidApply: "android:apply",
  androidApps: "android:apps",
  androidCancel: "android:cancel",
  androidDevices: "android:devices",
  androidPlan: "android:plan",
  androidStep: "android:step",
  androidStoreCheck: "android:store-check",
  androidStoreLookup: "android:store-lookup",
  androidStoreOpen: "android:store-open",
  androidType: "android:type",
  androidUndo: "android:undo",
  deckApps: "deck:apps",
  deckExport: "deck:export",
  deckPasswordManagers: "deck:passwordManagers",
  deckPlugins: "deck:plugins",
  deckResolveImage: "deck:resolveImage",
  deckWriteProvisionUsb: "deck:writeProvisionUsb",
  deckWriteReimageUsb: "deck:writeReimageUsb",
  deviceApply: "device:apply",
  deviceApplyProgress: "device:apply-progress",
  deviceGet: "device:get",
  deviceSelect: "device:select",
  deviceVerify: "device:verify",
  devicesList: "devices:list",
  discoveryStart: "discovery:start",
  discoveryStop: "discovery:stop",
  downloadsKept: "downloads:kept",
  downloadsList: "downloads:list",
  downloadsRemove: "downloads:remove",
  downloadsShow: "downloads:show",
  hostInstallStreaming: "host:install-streaming",
  imageBrowse: "image:browse",
  imagesMissing: "image:missing",
  isoBrowse: "iso:browse",
  jobsActive: "jobs:active",
  languagesGet: "languages:get",
  networkSuggest: "network:suggest",
  platformsGet: "platforms:get",
  profilesDelete: "profiles:delete",
  profilesGrouped: "profiles:grouped",
  profilesLoad: "profiles:load",
  profilesSave: "profiles:save",
  regionsGet: "regions:get",
  removalsGet: "removals:get",
  shellOpen: "shell:open",
  sshGenerateKey: "ssh:generate-key",
  sshGithubKeys: "ssh:github-keys",
  sshHostKeys: "ssh:host-keys",
  stripkitDisk: "stripkit:disk",
  stripkitUsb: "stripkit:usb",
  stripkitWriteUsb: "stripkit:write-usb",
  usbCancel: "usb:cancel",
  usbContinue: "usb:continue",
  usbDisks: "usb:disks",
  usbEarlier: "usb:earlier",
  usbEarlierDismiss: "usb:earlier-dismiss",
  usbEject: "usb:eject",
  usbEjectDisk: "usb:eject-disk",
  usbFormat: "usb:format",
  usbProgress: "usb:progress",
  usbWrite: "usb:write",
} as const;

/**
 * A failure as the user should see it: `message` is plain copy that says what
 * went wrong and what to do next; `detail` is the raw system text behind it,
 * shown only behind a disclosure.
 */
export interface UserError {
  message: string;
  detail?: string;
  /** A page that is the next step, offered as a button beside the message. */
  link?: ErrorLink;
}

/** A web page an error sends the user to. `label` is the button text. */
export interface ErrorLink {
  label: string;
  url: string;
  /** What is changed there only counts once the app is opened again, so a
   *  "Reopen bootible" button goes beside the link. */
  reopen?: true;
}

export interface PlanModule {
  id: string;
  name: string;
  description: string;
  changes?: string;
}

export interface BasePlan {
  floor: PlanModule[];
  base: PlanModule[];
  extras: PlanModule[];
}

export interface ProvisionResult {
  applied: number;
  skipped: number;
}

export interface UsbBuildRequest {
  /** Modifier module ids the user added on top of the base. */
  modules: string[];
  /** Chosen base id (raw / steam-bp / xbox / full-rog). */
  baseId?: string;
  /** The user's chosen SSH public keys (enables the ssh-key module). */
  sshPublicKeys?: string[];
  /** Device hostname — computer name, the .local name, and the SSH alias. */
  hostname?: string;
  /** Optional fixed IP for the device. */
  staticIp?: StaticIp;
  /** Windows edition (Pro unlocks RDP host). Default home. */
  edition?: "home" | "pro";
  /** Remote-access tools to install/enable on the device. */
  remoteAccess?: { sunshine?: boolean; moonlight?: boolean; rdp?: boolean };
  /** Streaming apps to also install on this desktop (the host). */
  remoteAccessHost?: { sunshine?: boolean; moonlight?: boolean };
  /** Sunshine web-UI login to pre-set. */
  sunshineUser?: string;
  sunshinePass?: string;
  /** Host image paths for the device wallpaper / lock screen. */
  wallpaperPath?: string;
  lockscreenPath?: string;
  /** Floor/base modules unticked on the review/customise screen. */
  disabledModules?: string[];
  /** App slugs picked in the app-picker. */
  selectedApps?: string[];
  /** Catalog id of the browser to set as default (must also be in selectedApps);
   *  undefined/"" leaves Windows' default alone. See catalog "Browser" apps. */
  defaultBrowser?: string;
  /** With both Sunshine and Apollo picked, the one that starts with Windows. */
  streamingServer?: "sunshine" | "apollo";
  /** Removal-catalog ids the user opted into stripping (Full ROG). */
  selectedRemovals?: string[];
  account: { mode: "local" | "microsoft"; username?: string; password?: string };
  wifi?: { ssid: string; password: string };
  /** Catalog id of the ISO/display language (sets download + answer-file UI language). */
  isoId?: string;
  /** Region id from getRegions(). Omitted → default (New Zealand). */
  regionId?: string;
  /** Keyboard layout, as a region id from getRegions(). Omitted → the region's. */
  keyboardId?: string;
}

export interface UsbWriteRequest extends UsbBuildRequest {
  diskNumber: number;
  /** The drive as the user saw it when they confirmed the erase. */
  expect?: DiskIdentity;
  /** A local ISO path (browse) instead of downloading the catalog isoId via Fido. */
  isoPath?: string;
}

export interface BaseOption {
  id: string;
  label: string;
  description: string;
  tag?: string;
  recommended?: boolean;
}

export interface HostSshKey {
  /** The .pub filename, used as a stable id in the picker. */
  id: string;
  /** Human label — the key's comment, or the filename. */
  label: string;
  /** Key type (ssh-ed25519, ssh-rsa, …). */
  type: string;
  /** The full public-key line — exactly what gets authorised on the device. */
  publicKey: string;
}

/** What Verify returns for a device it reached (or couldn't). */
export interface DeviceVerifyResult {
  reachable: boolean;
  /** The device's receipt, or the ssh error when unreachable. */
  output: string;
  /** Why it couldn't be reached, when there is more to say than "check it is on". */
  error?: UserError;
  /** The `ssh <alias>` written for it, when known. */
  alias?: string;
  /** Deep-verify results; absent when there was no manifest to check against. */
  checks?: VerifyCheck[];
  summary?: { pass: number; fail: number; skip: number; total: number };
  /** Why there are no deep-verify results, when there aren't. */
  checksNote?: string;
}

export interface DiscoveredDevice {
  buildId: string;
  mac: string;
  ip: string;
  hostname: string;
  /** The device's account name, reported by the beacon — used as the SSH user. */
  username: string;
  status: string;
  /** True when this is the device built by the most recent USB. */
  mine: boolean;
  /** Beacon-reported OS; absent from older beacons (Verify assumes Windows). */
  os?: "windows" | "linux";
}

export interface LanguageOption {
  id: string;
  label: string;
  /** The ISO catalog id to select when this language is chosen. */
  isoId: string;
}

export interface RegionOption {
  id: string;
  label: string;
}

/** ready: buildable end to end. preview: set up the same way, but the setup has
 *  not been run on a real one of these yet. coming-soon: inert card. */
export type PickStatus = "ready" | "preview" | "coming-soon";

export interface PlatformOption {
  id: string;
  label: string;
  blurb: string;
  status: PickStatus;
}

export interface DeviceOption {
  id: string;
  name: string;
  status: PickStatus;
}

/** An Android app as the picker sees it (from the unified catalog). */
export interface AndroidAppOption {
  id: string;
  name: string;
  category: string;
  desc?: string;
  recommended?: boolean;
  /** Where it installs from — Play-only apps need a tap on the device; "byo"
   *  apps install from an APK the user chooses. */
  source: AndroidSource["kind"];
  /** byo: where the user gets the APK. */
  page?: string;
  /** The app this one adds to: it is a tick box under that app. */
  under?: string;
}

/** Whether this PC has ADB (Android's debugging tool) and which copy. */
export interface AdbStatus {
  found: boolean;
  /** "bootible" when it downloaded its own copy, else where it was found. */
  origin?: "bootible" | "sdk" | "path";
  version?: string;
  /** Set when fetching bootible's own copy failed (found is then false). */
  error?: UserError;
}

/**
 * What listing the connected Android devices found. A failure to ask ADB is its
 * own state, never an empty list: "no-adb" (ADB isn't on this PC), "failed" (ADB
 * ran and errored; see `error`), or "ok" with whatever is connected.
 */
export interface AdbDeviceScan {
  state: "ok" | "no-adb" | "failed";
  devices: AdbDevice[];
  error?: UserError;
}

/** A plan step with where its APK downloads from, when that's been looked up. */
export interface AndroidPlanStep extends AndroidStep {
  /** install: the APK URL, or why it couldn't be found. */
  url?: string;
  sourceError?: string;
}

/** What bootible read off a connected device and what it would do to it. */
export interface AndroidPlanResult {
  /** null when previewing with no device connected. */
  facts: AndroidFacts | null;
  /** The registry device it was identified as; null for anything else, which
   *  can be previewed but not changed. */
  device: { id: string; name: string } | null;
  steps: AndroidPlanStep[];
}

/** Where a bring-your-own APK stands with the person's bootible account. */
export type ApkAccountState =
  /** The account holds it: any PC signed in to the account can install it. */
  | "kept"
  /** No file here and none in the account. */
  | "not-kept"
  | "signed-out"
  /** Signed in, but the account's key has not been unlocked on this PC. */
  | "locked"
  /** The service does not keep files yet. */
  | "unavailable"
  /** Too big, or the account is full. */
  | "over-limit"
  | "failed";

/** Where a picture for one of Cocoon's screens stands with the account, and the
 *  id it is kept under there ("" when it is not kept). */
export interface PictureKept {
  state: ApkAccountState;
  id: string;
}

export interface AndroidApplyRequest {
  serial: string;
  config: AndroidConfig;
  /** Read the device and look up every download, change nothing. */
  dryRun: boolean;
}

/** One step's progress while a setup runs: an Android device over ADB, or the
 *  Windows this app runs on (the "##bootible" lines, apply-progress.ts). */
export interface SetupStepEvent {
  id: string;
  label: string;
  status: "running" | "ok" | "failed" | "skipped" | "would-run";
  detail?: string;
}

/** What main sends while the setup runs on this device (device:apply-progress). */
export type ApplyProgress =
  /** Every step the setup will run, in order, before any of them starts, and
   *  the file its full log is kept in. */
  | { type: "plan"; steps: { id: string; label: string }[]; logPath: string }
  /** Windows permission was given: the setup is running. */
  | { type: "started" }
  | { type: "step"; step: SetupStepEvent }
  /** New lines of the setup's own output, for the log panel. */
  | { type: "log"; lines: string[] }
  /** The last event of a run that sent a plan. The run's result can reach the
   *  renderer before the events sent ahead of it, so the renderer waits for
   *  this before it reads the steps. */
  | { type: "end" };

/** How a setup on this device ended (device:apply). */
export interface ApplyDeviceResult {
  /** blocked: not a recognised handheld; cancelled: the confirm was answered
   *  Cancel; busy: a setup is already running; declined: Windows permission was
   *  refused; done: the setup ran to its end (its steps say how each went);
   *  failed: it could not start, or stopped part-way. */
  status: "blocked" | "cancelled" | "busy" | "declined" | "done" | "failed";
  /** What happened and what to do, in plain words (busy, declined, failed). */
  message?: string;
  /** The raw text behind a failure, for "Show details". */
  detail?: string;
  /** The full log of the run, kept on this computer for support. Set only
   *  for a run that sent a plan, whose events end with {type: "end"}. */
  logPath?: string;
}

export interface AndroidApplyResult {
  ok: number;
  failed: number;
  skipped: number;
  dryRun: boolean;
  /** The run was cancelled part-way; the steps not reached were skipped. */
  cancelled?: boolean;
  /** Refused before touching the device (not identified, not authorised…). */
  blocked?: string;
  /** System settings changed and not yet put back, with how to undo them. */
  changed: string[];
  /** The file this run's steps were written to, for a run that could change
   *  the device. */
  logPath?: string;
}

/** Which of the catalog's Play Store apps are on a device, by app id, or why
 *  that couldn't be read: never an empty list for a device that didn't answer. */
export type StoreCheckResult = { ok: true; installed: string[] } | { ok: false; error: UserError };

export interface UsbDisk {
  number: number;
  name: string;
  sizeGb: number;
  letters: string;
  label: string;
  /** What tells this drive from another of the same model and size: on Windows
   *  its unique id, serial number, model and size in bytes, as one string. Left
   *  out where the system gives none. */
  id?: string;
  /** Why this drive can't be chosen right now (a write is still using it). */
  busy?: string;
  /** Connected below USB 2's speed, which points to a faulty adapter, cable or
   *  port. Left out when the speed is fine or couldn't be read. */
  slow?: boolean;
}

/** Which media writer a progress event belongs to (they share one channel). */
export type UsbWriterKind = "windows-install" | "strip-kit" | "deck-provision" | "deck-reimage";

/**
 * One progress event from a media write.
 * - running: working; `message` is the current step.
 * - stalled: still running, but no progress line has arrived for a long while.
 * - waiting: everything is ready, and the writer waits for continueWrite() before
 *   it asks for the password (Linux).
 * - cancelling: a cancel was asked for and the write is stopping.
 * - done / error / cancelled: finished. Nothing follows.
 */
export interface UsbProgress {
  pct: number;
  /** Plain copy for the user. For an error it says what to do next. */
  message: string;
  status: "running" | "stalled" | "waiting" | "cancelling" | "done" | "error" | "cancelled";
  writer?: UsbWriterKind;
  /** The raw system text behind an error, for a "Show details" disclosure. */
  detail?: string;
  /** For an error whose next step is a web page: the button that opens it. */
  link?: ErrorLink;
}

/** A media write that was still running when the app was last closed, found
 *  again at launch: what it is and where it has got to. */
export interface EarlierWrite {
  /** "Writing the USB drive (SanDisk Ultra 32 GB)". */
  label: string;
  pct: number;
  message: string;
  status: UsbProgress["status"];
}

/** The app's own update (see packages/app/src/main/app-update.ts): none yet, or
 *  one downloaded and waiting for a restart. `busy` is true while a job runs, and
 *  then the restart is not offered. */
export type AppUpdateState =
  | { status: "none" }
  | { status: "ready"; version: string; busy: boolean };

/** Why a restart to update was refused (a job is running), or that it is going ahead. */
export type AppUpdateRestartResult = { ok: true } | { ok: false; reason: string };

/** Which kept download is meant: the Windows ISO for a language choice, or a
 *  SteamOS recovery image by its file name. */
export type KeptRef =
  | { kind: "windows-iso"; isoId: string }
  | { kind: "steamos-image"; name: string };

/** A download bootible has kept on this computer, to use again. */
export interface KeptDownload {
  path: string;
  sizeBytes: number;
  /** When it was downloaded (ISO 8601). */
  savedAt: string;
}

/** One of everything bootible has kept, with its name for people. */
export interface KeptItem extends KeptDownload {
  ref: KeptRef;
  /** "Windows 11, English (United Kingdom)". */
  label: string;
}

/** Whether a media write started. When it didn't, `error` says why. */
export interface WriteStartResult {
  started: boolean;
  error?: UserError;
}

/** The disk the user picked, as they saw it, so main can refuse a write when the
 *  drive at that number or letter is no longer the same one. */
export interface DiskIdentity {
  name: string;
  sizeGb: number;
  /** The drive's `id` as it was listed, when it had one. */
  id?: string;
}

/** What asking to cancel the running media write did. */
export interface CancelWriteResult {
  /** False when there was nothing running to cancel. */
  ok: boolean;
  /** What happens next, in plain copy. */
  message: string;
}

/** A finished one-shot operation: `ok`, or a mapped error. */
export interface OpResult {
  ok: boolean;
  error?: UserError;
}

/** A GitHub user's public SSH keys, or why they couldn't be looked up. A lookup
 *  that failed is never reported as "no keys". `notFound` is set when GitHub has
 *  no account of that name, which is a mistyped name and not an account without keys. */
export type GithubKeysResult =
  | { ok: true; keys: string[]; notFound?: boolean }
  | { ok: false; error: UserError };

/** Whether a profile was saved. When it wasn't, `error` says why in plain words. */
export interface ProfileSaveResult {
  ok: boolean;
  name: string;
  /** The saved profile's id, as a sync reports it. */
  id?: string;
  error?: string;
  /** The profile was saved, but the passwords in it were not: this computer
   *  had nowhere safe to keep them. */
  passwordsNotKept?: boolean;
}

/** Whether the LAN beacon listener is running. */
export type DiscoveryStartResult = OpResult;

/** What saving files to a folder or drive did. `null` from the IPC call means the
 *  user cancelled the folder picker. */
export type SaveResult = { ok: true; path: string } | { ok: false; error: UserError };

/** Result of installing the streaming apps on this computer. */
export interface HostInstallResult {
  ok: boolean;
  /** One line per app: what happened to it. */
  output: string;
  /** What the person still has to do before it works, in order, and the page
   *  where they do it. */
  next?: { steps: string[]; page: { label: string; url: string } };
  error?: UserError;
}

/** Path A — build a provision-only Deck USB: format + carry the payload. */
/** Erase a whole drive and put the factory-image kit on it (Mac and Linux). */
export interface StripKitUsbRequest extends UsbBuildRequest {
  diskNumber: number;
  /** The drive as the user saw it when they confirmed the erase. */
  expect?: DiskIdentity;
}

export interface DeckProvisionUsbRequest {
  /** Windows: drive letter of the USB to format + carry the payload, e.g. "E" or "E:". */
  driveLetter: string;
  /** macOS: the whole disk to erase and write (/dev/diskN). Macs have no drive letters. */
  diskNumber?: number;
  /** The drive as the user saw it when they confirmed the erase. */
  expect?: DiskIdentity;
  /** The user's Deck choices → DeckConfig (buildDeckBundle normalizes it). */
  config: Partial<DeckConfig>;
}

/** Path B — full reimage: flash SteamOS to a disk + append the payload. */
export interface DeckReimageUsbRequest {
  diskNumber: number;
  /** The drive as the user saw it when they confirmed the erase. */
  expect?: DiskIdentity;
  config: Partial<DeckConfig>;
}
