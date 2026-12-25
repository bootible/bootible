import type {
  AdbDeviceScan,
  AdbStatus,
  AndroidApplyRequest,
  AndroidApplyResult,
  AndroidAppOption,
  AndroidConfig,
  AndroidPlanResult,
  ApkAccountState,
  AppGroup,
  ApplyDeviceResult,
  ApplyProgress,
  AppUpdateRestartResult,
  AppUpdateState,
  BaseOption,
  BasePlan,
  CancelWriteResult,
  DeckConfig,
  DeckImage,
  DeckProvisionUsbRequest,
  DeckReimageUsbRequest,
  DeckyStorePlugin,
  DeviceOption,
  DeviceSummary,
  DeviceVerifyResult,
  DiscoveredDevice,
  DiscoveryStartResult,
  EarlierWrite,
  FlatpakApp,
  GithubKeysResult,
  GroupedProfiles,
  HostInstallResult,
  HostSshKey,
  KeptDownload,
  KeptItem,
  KeptRef,
  LanguageOption,
  OpResult,
  PasswordManager,
  PictureKept,
  PlatformOption,
  Profile,
  ProfileSaveResult,
  ProfileSummary,
  RegionOption,
  RemovalEntry,
  SaveResult,
  SetupStepEvent,
  StoreCheckResult,
  StoreLookup,
  StripKitUsbRequest,
  UsbBuildRequest,
  UsbDisk,
  UsbProgress,
  UsbWriteRequest,
  WriteStartResult,
} from "@bootible/core";
import { CHANNELS } from "@bootible/core";

import { contextBridge, ipcRenderer } from "electron";

// The renderer surface. Each call forwards to a main-process IPC handler that
// drives @bootible/core.
/** The real app version, handed over by main as a process argument. */
const VERSION_ARG = "--bootible-version=";
const appVersion =
  process.argv.find((arg) => arg.startsWith(VERSION_ARG))?.slice(VERSION_ARG.length) ?? "";

/** The system the app runs on, as the renderer needs it. */
const hostOs: "windows" | "mac" | "linux" =
  process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux";

const api = {
  version: appVersion,
  hostOs,
  /** Long operations running right now (a USB write, an apply), by label. */
  activeJobs: (): Promise<{ label: string }[]> => ipcRenderer.invoke(CHANNELS.jobsActive),
  getDevice: (): Promise<DeviceSummary | null> => ipcRenderer.invoke(CHANNELS.deviceGet),
  getPlatforms: (): Promise<PlatformOption[]> => ipcRenderer.invoke(CHANNELS.platformsGet),
  getDevices: (platformId: string): Promise<DeviceOption[]> =>
    ipcRenderer.invoke(CHANNELS.devicesList, platformId),
  selectDevice: (id: string): Promise<DeviceSummary | null> =>
    ipcRenderer.invoke(CHANNELS.deviceSelect, id),
  getBases: (): Promise<BaseOption[]> => ipcRenderer.invoke(CHANNELS.basesGet),
  getBasePlan: (baseId: string): Promise<BasePlan> => ipcRenderer.invoke(CHANNELS.basePlan, baseId),
  getAppGroups: (): Promise<AppGroup[]> => ipcRenderer.invoke(CHANNELS.appsGroups),
  getRemovals: (): Promise<RemovalEntry[]> => ipcRenderer.invoke(CHANNELS.removalsGet),
  getHostSshKeys: (): Promise<HostSshKey[]> => ipcRenderer.invoke(CHANNELS.sshHostKeys),
  generateHostSshKey: (comment: string): Promise<HostSshKey | null> =>
    ipcRenderer.invoke(CHANNELS.sshGenerateKey, comment),
  /** A GitHub user's public keys. `ok: false` means the lookup failed, which is
   *  not the same as the user having no keys. */
  githubKeys: (user: string): Promise<GithubKeysResult> =>
    ipcRenderer.invoke(CHANNELS.sshGithubKeys, user),
  /** Start listening for device beacons. `ok: false` means the listener
   *  couldn't start, so nothing will ever appear. */
  startDiscovery: (): Promise<DiscoveryStartResult> => ipcRenderer.invoke(CHANNELS.discoveryStart),
  stopDiscovery: (): Promise<void> => ipcRenderer.invoke(CHANNELS.discoveryStop),
  verifyDevice: (
    ip: string,
    username?: string,
    os?: "windows" | "linux",
  ): Promise<DeviceVerifyResult> => ipcRenderer.invoke(CHANNELS.deviceVerify, ip, username, os),
  suggestNetwork: (): Promise<{ prefix: number; gateway: string; subnet: string } | null> =>
    ipcRenderer.invoke(CHANNELS.networkSuggest),
  installHostStreaming: (which: {
    sunshine?: boolean;
    moonlight?: boolean;
  }): Promise<HostInstallResult> => ipcRenderer.invoke(CHANNELS.hostInstallStreaming, which),
  browseImage: (): Promise<string | null> => ipcRenderer.invoke(CHANNELS.imageBrowse),
  /** Which of these image paths are not a file on this computer. */
  missingImages: (paths: string[]): Promise<string[]> =>
    ipcRenderer.invoke(CHANNELS.imagesMissing, paths),
  onBeaconDevice: (cb: (device: DiscoveredDevice) => void): void => {
    ipcRenderer.on(CHANNELS.beaconDevice, (_e, device: DiscoveredDevice) => cb(device));
  },
  /** Save the whole setup as a config file on this computer (a save dialog). */
  exportConfig: (req: UsbBuildRequest): Promise<SaveResult | null> =>
    ipcRenderer.invoke(CHANNELS.configExport, req),
  /** The removable USB disks. REJECTS when they can't be read, so a failed
   *  scan is never mistaken for "no drives". */
  getUsbDisks: (): Promise<UsbDisk[]> => ipcRenderer.invoke(CHANNELS.usbDisks),
  getDeckApps: (): Promise<FlatpakApp[]> => ipcRenderer.invoke(CHANNELS.deckApps),
  getAndroidApps: (): Promise<AndroidAppOption[]> => ipcRenderer.invoke(CHANNELS.androidApps),
  android: {
    adbStatus: (): Promise<AdbStatus> => ipcRenderer.invoke(CHANNELS.androidAdbStatus),
    installAdb: (): Promise<AdbStatus> => ipcRenderer.invoke(CHANNELS.androidAdbInstall),
    devices: (): Promise<AdbDeviceScan> => ipcRenderer.invoke(CHANNELS.androidDevices),
    browseApk: (name: string): Promise<string | null> =>
      ipcRenderer.invoke(CHANNELS.androidApkBrowse, name),
    keepApk: (appId: string, path: string): Promise<ApkAccountState> =>
      ipcRenderer.invoke(CHANNELS.androidApkKeep, appId, path),
    forgetApk: (appId: string): Promise<void> =>
      ipcRenderer.invoke(CHANNELS.androidApkForget, appId),
    keepPicture: (path: string, known: string): Promise<PictureKept> =>
      ipcRenderer.invoke(CHANNELS.androidPictureKeep, path, known),
    plan: (serial: string | null, config: AndroidConfig): Promise<AndroidPlanResult> =>
      ipcRenderer.invoke(CHANNELS.androidPlan, serial, config),
    apply: (req: AndroidApplyRequest): Promise<AndroidApplyResult> =>
      ipcRenderer.invoke(CHANNELS.androidApply, req),
    undo: (serial: string): Promise<AndroidApplyResult> =>
      ipcRenderer.invoke(CHANNELS.androidUndo, serial),
    /** Stop the running setup after its current step. */
    cancel: (): Promise<OpResult> => ipcRenderer.invoke(CHANNELS.androidCancel),
    /** Open the Google sign-in screen on the device. */
    openAccount: (serial: string): Promise<OpResult> =>
      ipcRenderer.invoke(CHANNELS.androidAccountOpen, serial),
    /** Open one app's Play Store page on the device. */
    openStore: (serial: string, appId: string): Promise<OpResult> =>
      ipcRenderer.invoke(CHANNELS.androidStoreOpen, serial, appId),
    /** Type text into the box that is open on the device, as a keyboard would. */
    typeText: (serial: string, text: string): Promise<OpResult> =>
      ipcRenderer.invoke(CHANNELS.androidType, serial, text),
    /** Which of the Play Store apps are on the device now: the catalog's, and
     *  the person's own packages named in `own`. */
    checkStore: (serial: string, own?: readonly string[]): Promise<StoreCheckResult> =>
      ipcRenderer.invoke(CHANNELS.androidStoreCheck, serial, own ?? []),
    /** Find the Play Store app a typed link, package or name stands for. */
    lookUpStoreApp: (line: string): Promise<StoreLookup> =>
      ipcRenderer.invoke(CHANNELS.androidStoreLookup, line),
    onStep: (cb: (event: SetupStepEvent) => void): (() => void) => {
      const listener = (_e: unknown, event: SetupStepEvent) => cb(event);
      ipcRenderer.on(CHANNELS.androidStep, listener);
      return () => ipcRenderer.removeListener(CHANNELS.androidStep, listener);
    },
  },
  getDeckPasswordManagers: (): Promise<PasswordManager[]> =>
    ipcRenderer.invoke(CHANNELS.deckPasswordManagers),
  getDeckyPlugins: (): Promise<DeckyStorePlugin[]> => ipcRenderer.invoke(CHANNELS.deckPlugins),
  resolveDeckImage: (): Promise<DeckImage | null> => ipcRenderer.invoke(CHANNELS.deckResolveImage),
  exportDeck: (config: DeckConfig): Promise<SaveResult | null> =>
    ipcRenderer.invoke(CHANNELS.deckExport, config),
  writeDeckProvisionUsb: (req: DeckProvisionUsbRequest): Promise<WriteStartResult> =>
    ipcRenderer.invoke(CHANNELS.deckWriteProvisionUsb, req),
  writeDeckReimageUsb: (req: DeckReimageUsbRequest): Promise<WriteStartResult> =>
    ipcRenderer.invoke(CHANNELS.deckWriteReimageUsb, req),
  getLanguages: (): Promise<LanguageOption[]> => ipcRenderer.invoke(CHANNELS.languagesGet),
  getRegions: (): Promise<RegionOption[]> => ipcRenderer.invoke(CHANNELS.regionsGet),
  browseIso: (): Promise<string | null> => ipcRenderer.invoke(CHANNELS.isoBrowse),
  writeUsb: (req: UsbWriteRequest): Promise<WriteStartResult> =>
    ipcRenderer.invoke(CHANNELS.usbWrite, req),
  /** Ask the running media write (any of the three writers) to stop. */
  cancelWrite: (): Promise<CancelWriteResult> => ipcRenderer.invoke(CHANNELS.usbCancel),
  /** Let a write that waits go on to the password prompt. */
  continueWrite: (): Promise<void> => ipcRenderer.invoke(CHANNELS.usbContinue),
  earlierWrite: (): Promise<EarlierWrite | null> => ipcRenderer.invoke(CHANNELS.usbEarlier),
  dismissEarlierWrite: (): Promise<void> => ipcRenderer.invoke(CHANNELS.usbEarlierDismiss),
  reopenApp: (): Promise<OpResult> => ipcRenderer.invoke(CHANNELS.appReopen),
  appUpdate: (): Promise<AppUpdateState> => ipcRenderer.invoke(CHANNELS.appUpdateGet),
  onAppUpdate: (cb: (state: AppUpdateState) => void): (() => void) => {
    const listener = (_e: unknown, state: AppUpdateState) => cb(state);
    ipcRenderer.on(CHANNELS.appUpdateChanged, listener);
    return () => ipcRenderer.removeListener(CHANNELS.appUpdateChanged, listener);
  },
  restartToUpdate: (): Promise<AppUpdateRestartResult> =>
    ipcRenderer.invoke(CHANNELS.appUpdateRestart),
  keptDownload: (ref: KeptRef): Promise<KeptDownload | null> =>
    ipcRenderer.invoke(CHANNELS.downloadsKept, ref),
  removeKeptDownload: (ref: KeptRef): Promise<boolean> =>
    ipcRenderer.invoke(CHANNELS.downloadsRemove, ref),
  keptDownloads: (): Promise<KeptItem[]> => ipcRenderer.invoke(CHANNELS.downloadsList),
  showKeptDownload: (ref: KeptRef): Promise<void> =>
    ipcRenderer.invoke(CHANNELS.downloadsShow, ref),
  saveStripKitDisk: (req: UsbBuildRequest): Promise<SaveResult | null> =>
    ipcRenderer.invoke(CHANNELS.stripkitDisk, req),
  saveStripKitUsb: (req: UsbBuildRequest, drive: string): Promise<SaveResult> =>
    ipcRenderer.invoke(CHANNELS.stripkitUsb, { req, drive }),
  writeStripKitUsb: (req: StripKitUsbRequest): Promise<WriteStartResult> =>
    ipcRenderer.invoke(CHANNELS.stripkitWriteUsb, req),
  ejectUsbDisk: (diskNumber: number): Promise<OpResult> =>
    ipcRenderer.invoke(CHANNELS.usbEjectDisk, diskNumber),
  ejectUsb: (drive: string): Promise<OpResult> => ipcRenderer.invoke(CHANNELS.usbEject, drive),
  groupProfiles: (deviceModel: string): Promise<GroupedProfiles<ProfileSummary>> =>
    ipcRenderer.invoke(CHANNELS.profilesGrouped, deviceModel),
  saveProfile: (p: Profile): Promise<ProfileSaveResult> =>
    ipcRenderer.invoke(CHANNELS.profilesSave, p),
  loadProfile: (name: string): Promise<Profile | null> =>
    ipcRenderer.invoke(CHANNELS.profilesLoad, name),
  deleteProfile: (name: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke(CHANNELS.profilesDelete, name),
  formatUsb: (drive: string): Promise<OpResult> => ipcRenderer.invoke(CHANNELS.usbFormat, drive),
  onUsbProgress: (cb: (event: UsbProgress) => void): void => {
    ipcRenderer.on(CHANNELS.usbProgress, (_e, event: UsbProgress) => cb(event));
  },
  openPath: (path: string): Promise<string> => ipcRenderer.invoke(CHANNELS.shellOpen, path),
  applyDevice: (req: UsbBuildRequest): Promise<ApplyDeviceResult> =>
    ipcRenderer.invoke(CHANNELS.deviceApply, req),
  onApplyProgress: (cb: (event: ApplyProgress) => void): (() => void) => {
    const listener = (_e: unknown, event: ApplyProgress) => cb(event);
    ipcRenderer.on(CHANNELS.deviceApplyProgress, listener);
    return () => ipcRenderer.removeListener(CHANNELS.deviceApplyProgress, listener);
  },
  cloud: {
    status: (): Promise<{
      signedIn: boolean;
      accountId?: string;
      email?: string;
      /** The service couldn't be reached; the cached session was kept. */
      offline?: boolean;
    }> => ipcRenderer.invoke(CHANNELS.cloudStatus),
    signUpEmail: (b: {
      email: string;
      password: string;
      name?: string;
    }): Promise<{ ok: boolean; error?: string; needsVerification?: boolean }> =>
      ipcRenderer.invoke(CHANNELS.cloudSignUpEmail, b),
    signInEmail: (b: {
      email: string;
      password: string;
    }): Promise<{
      ok: boolean;
      error?: string;
      twoFactor?: boolean;
      needsVerification?: boolean;
    }> => ipcRenderer.invoke(CHANNELS.cloudSignInEmail, b),
    resendVerification: (email: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(CHANNELS.cloudResendVerification, email),
    requestPasswordReset: (email: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(CHANNELS.cloudRequestPasswordReset, email),
    signInSocial: (
      provider: string,
    ): Promise<{ ok: boolean; error?: string; cancelled?: boolean }> =>
      ipcRenderer.invoke(CHANNELS.cloudSignInSocial, provider),
    /** Stop waiting for a social sign-in to finish in the browser. */
    cancelSocial: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(CHANNELS.cloudCancelSocial),
    signOut: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(CHANNELS.cloudSignOut),
    /** One of the Account screen's calls (main/account.ts lists them). Status 0: unreachable. */
    accountCall: (
      method: string,
      path: string,
      body?: unknown,
    ): Promise<{ status: number; body: unknown }> =>
      ipcRenderer.invoke(CHANNELS.cloudAccountCall, method, path, body),
    /** Open the account page in the system browser. False when it couldn't be opened. */
    openAccountPage: (): Promise<boolean> => ipcRenderer.invoke(CHANNELS.cloudOpenAccountPage),
    keyStatus: (): Promise<{
      signedIn: boolean;
      hasServerKey: boolean;
      unlocked: boolean;
      /** The check itself failed: offer Retry, not Unlock. */
      checkFailed: boolean;
      /** A key saved on this PC is waiting to be checked against the account:
       *  there is nothing for the person to type. */
      keySaved?: boolean;
      error?: string;
    }> => ipcRenderer.invoke(CHANNELS.cloudKeyStatus),
    setupKey: (
      passphrase: string,
    ): Promise<{ ok: boolean; error?: string; recoveryCode?: string }> =>
      ipcRenderer.invoke(CHANNELS.cloudSetupKey, passphrase),
    /** `mismatch`: what was typed is wrong, so the message belongs under the field. */
    unlock: (passphrase: string): Promise<{ ok: boolean; error?: string; mismatch?: boolean }> =>
      ipcRenderer.invoke(CHANNELS.cloudUnlock, passphrase),
    unlockRecovery: (code: string): Promise<{ ok: boolean; error?: string; mismatch?: boolean }> =>
      ipcRenderer.invoke(CHANNELS.cloudUnlockRecovery, code),
    resetPassphrase: (passphrase: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(CHANNELS.cloudResetPassphrase, passphrase),
    verifyTotp: (code: string): Promise<{ ok: boolean; error?: string; expired?: boolean }> =>
      ipcRenderer.invoke(CHANNELS.cloudVerifyTotp, code),
    verifyBackupCode: (code: string): Promise<{ ok: boolean; error?: string; expired?: boolean }> =>
      ipcRenderer.invoke(CHANNELS.cloudVerifyBackupCode, code),
    syncNow: (): Promise<{
      pulled: string[];
      pushed: string[];
      conflicted: string[];
      failed: { id: string; error: string }[];
      skipped: string[];
    } | null> => ipcRenderer.invoke(CHANNELS.cloudSyncNow),
  },
};

export type BootibleApi = typeof api;

contextBridge.exposeInMainWorld("bootible", api);
