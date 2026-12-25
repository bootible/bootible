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
  DeckImage,
  DeckProvisionUsbRequest as DeckProvisionUsbReq,
  DeckReimageUsbRequest as DeckReimageUsbReq,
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
  UsbWriteRequest as UsbWriteReq,
  WriteStartResult,
} from "@bootible/core";

/**
 * The contextBridge IPC surface the preload exposes as `window.bootible`. This is
 * the single typed contract between the renderer screens and the Electron main
 * process; every feature module reaches the host through it. Ambient so a bare
 * `window.bootible?.…` is typed everywhere without an import.
 */
export interface BootibleApi {
  version: string;
  /** The system the app runs on (not the device being set up). */
  hostOs: "windows" | "mac" | "linux";
  getDevice(): Promise<DeviceSummary | null>;
  getPlatforms(): Promise<PlatformOption[]>;
  getDevices(platformId: string): Promise<DeviceOption[]>;
  selectDevice(id: string): Promise<DeviceSummary | null>;
  getBases(): Promise<BaseOption[]>;
  getBasePlan(baseId: string): Promise<BasePlan>;
  getAppGroups(): Promise<AppGroup[]>;
  getHostSshKeys(): Promise<HostSshKey[]>;
  generateHostSshKey(comment: string): Promise<HostSshKey | null>;
  /** A GitHub user's public keys. `ok: false` means the lookup failed, which is
   *  not the same as the user having no keys. */
  githubKeys(user: string): Promise<GithubKeysResult>;
  /** Start listening for device beacons. `ok: false` means the listener
   *  couldn't start, so nothing will ever appear. */
  startDiscovery(): Promise<DiscoveryStartResult>;
  stopDiscovery(): Promise<void>;
  onBeaconDevice(cb: (device: DiscoveredDevice) => void): void;
  verifyDevice(
    ip: string,
    username?: string,
    os?: "windows" | "linux",
  ): Promise<DeviceVerifyResult>;
  suggestNetwork(): Promise<{ prefix: number; gateway: string; subnet: string } | null>;
  installHostStreaming(which: {
    sunshine?: boolean;
    moonlight?: boolean;
  }): Promise<HostInstallResult>;
  browseImage(): Promise<string | null>;
  /** Which of these image paths are not a file on this computer. */
  missingImages(paths: string[]): Promise<string[]>;
  getLanguages(): Promise<LanguageOption[]>;
  getRegions(): Promise<RegionOption[]>;
  /** Save the whole setup as a config file on this computer. */
  exportConfig(req: UsbBuildRequest): Promise<SaveResult | null>;
  openPath(path: string): Promise<string>;
  /** Apply the setup to the Windows this app runs on. Resolves when the run
   *  ends; its steps and output arrive through onApplyProgress meanwhile. */
  applyDevice(req: UsbBuildRequest): Promise<ApplyDeviceResult>;
  /** Follow a setup running on this device. Returns the unsubscribe. */
  onApplyProgress?(cb: (event: ApplyProgress) => void): () => void;
  /** The removable USB disks. REJECTS when they can't be read, so a failed
   *  scan is never mistaken for "no drives". */
  getUsbDisks(): Promise<UsbDisk[]>;
  getDeckApps(): Promise<FlatpakApp[]>;
  getAndroidApps(): Promise<AndroidAppOption[]>;
  android?: {
    adbStatus(): Promise<AdbStatus>;
    installAdb(): Promise<AdbStatus>;
    /** What is connected, or why the list couldn't be read (`state`). */
    devices(): Promise<AdbDeviceScan>;
    /** Pick an APK file on this PC; null if cancelled. */
    browseApk(name: string): Promise<string | null>;
    /** Keep this app's APK in the account (sending the file at `path` when it
     *  isn't there yet), and say where it stands. */
    keepApk(appId: string, path: string): Promise<ApkAccountState>;
    /** Take this app's APK out of the account. */
    forgetApk(appId: string): Promise<void>;
    /** Keep the picture at `path` in the account (sending it when it isn't there
     *  yet), and say where it stands and the id it is kept under. With no such
     *  file on this PC, says whether the account holds `known`. */
    keepPicture(path: string, known: string): Promise<PictureKept>;
    plan(serial: string | null, config: AndroidConfig): Promise<AndroidPlanResult>;
    apply(req: AndroidApplyRequest): Promise<AndroidApplyResult>;
    undo(serial: string): Promise<AndroidApplyResult>;
    /** Stop the running setup after its current step. */
    cancel(): Promise<OpResult>;
    /** Open the Google sign-in screen on the device. */
    openAccount(serial: string): Promise<OpResult>;
    /** Open one app's Play Store page on the device. */
    openStore(serial: string, appId: string): Promise<OpResult>;
    /** Type text into the box that is open on the device, as a keyboard would. */
    typeText(serial: string, text: string): Promise<OpResult>;
    /** Which of the Play Store apps are on the device now, by app id: the
     *  catalog's, and the person's own packages named in `own`. */
    checkStore(serial: string, own?: readonly string[]): Promise<StoreCheckResult>;
    /** Find the Play Store app a typed link, package or name stands for. */
    lookUpStoreApp(line: string): Promise<StoreLookup>;
    /** Subscribe to step progress; returns the unsubscribe. */
    onStep(cb: (event: SetupStepEvent) => void): () => void;
  };
  getDeckPasswordManagers(): Promise<PasswordManager[]>;
  getDeckyPlugins(): Promise<DeckyStorePlugin[]>;
  resolveDeckImage(): Promise<DeckImage | null>;
  exportDeck(config: DeckConfig): Promise<SaveResult | null>;
  writeDeckProvisionUsb(req: DeckProvisionUsbReq): Promise<WriteStartResult>;
  writeDeckReimageUsb(req: DeckReimageUsbReq): Promise<WriteStartResult>;
  browseIso(): Promise<string | null>;
  writeUsb(req: UsbWriteReq): Promise<WriteStartResult>;
  /** Ask the running media write (any of the three writers) to stop. */
  cancelWrite(): Promise<CancelWriteResult>;
  /** Let a write that waits (UsbProgress "waiting") go on to the password prompt. */
  continueWrite(): Promise<void>;
  onUsbProgress(cb: (event: UsbProgress) => void): void;
  getRemovals(): Promise<RemovalEntry[]>;
  saveStripKitDisk(req: UsbBuildRequest): Promise<SaveResult | null>;
  saveStripKitUsb(req: UsbBuildRequest, drive: string): Promise<SaveResult>;
  /** Erase a whole drive and put the kit on it, where drives have no letters. */
  writeStripKitUsb(req: StripKitUsbRequest): Promise<WriteStartResult>;
  ejectUsb(drive: string): Promise<OpResult>;
  ejectUsbDisk(diskNumber: number): Promise<OpResult>;
  formatUsb(drive: string): Promise<OpResult>;
  groupProfiles(deviceModel: string): Promise<GroupedProfiles<ProfileSummary>>;
  saveProfile(p: Profile): Promise<ProfileSaveResult>;
  loadProfile(name: string): Promise<Profile | null>;
  deleteProfile(name: string): Promise<{ ok: boolean }>;
  /** A write that was still running when the app was last closed, or null. */
  earlierWrite(): Promise<EarlierWrite | null>;
  /** Forget a finished earlier write once its result has been read. */
  dismissEarlierWrite(): Promise<void>;
  /** Quit and open bootible again. Refused while a job is running. */
  reopenApp(): Promise<OpResult>;
  /** The app's own update: none yet, or downloaded and waiting for a restart. */
  appUpdate(): Promise<AppUpdateState>;
  /** Hear when the update state changes. Returns a function that stops listening. */
  onAppUpdate(cb: (state: AppUpdateState) => void): () => void;
  /** Quit and install the downloaded update. Refused while a job is running. */
  restartToUpdate(): Promise<AppUpdateRestartResult>;
  /** A download kept on this computer to use again, or null. */
  keptDownload(ref: KeptRef): Promise<KeptDownload | null>;
  /** Delete a kept download. False when it could not be deleted. */
  removeKeptDownload(ref: KeptRef): Promise<boolean>;
  /** Show a kept download in the file manager. */
  /** Every download bootible has kept, for any device. */
  keptDownloads(): Promise<KeptItem[]>;
  showKeptDownload(ref: KeptRef): Promise<void>;
  /** Long operations running right now (a USB write, an apply), by label. */
  activeJobs(): Promise<{ label: string }[]>;
  cloud: {
    status(): Promise<{
      signedIn: boolean;
      accountId?: string;
      email?: string;
      /** The service couldn't be reached; the cached session was kept. */
      offline?: boolean;
    }>;
    signUpEmail(b: {
      email: string;
      password: string;
      name?: string;
    }): Promise<{ ok: boolean; error?: string; needsVerification?: boolean }>;
    signInEmail(b: {
      email: string;
      password: string;
    }): Promise<{ ok: boolean; error?: string; twoFactor?: boolean; needsVerification?: boolean }>;
    signInSocial(provider: string): Promise<{ ok: boolean; error?: string; cancelled?: boolean }>;
    /** Stop waiting for a social sign-in to finish in the browser. */
    cancelSocial(): Promise<{ ok: boolean }>;
    resendVerification(email: string): Promise<{ ok: boolean; error?: string }>;
    requestPasswordReset(email: string): Promise<{ ok: boolean; error?: string }>;
    signOut(): Promise<{ ok: boolean }>;
    /** One of the Account screen's calls (main/account.ts lists them). Status 0: unreachable. */
    accountCall(
      method: string,
      path: string,
      body?: unknown,
    ): Promise<{ status: number; body: unknown }>;
    /** Open the account page in the system browser. False when it couldn't be opened. */
    openAccountPage(): Promise<boolean>;
    keyStatus(): Promise<{
      signedIn: boolean;
      hasServerKey: boolean;
      unlocked: boolean;
      /** The check itself failed: offer Retry, not Unlock. */
      checkFailed: boolean;
      /** A key saved on this PC is waiting to be checked against the account:
       *  there is nothing for the person to type. */
      keySaved?: boolean;
      error?: string;
    }>;
    setupKey(passphrase: string): Promise<{ ok: boolean; error?: string; recoveryCode?: string }>;
    /** `mismatch`: what was typed is wrong, so the message belongs under the field. */
    unlock(passphrase: string): Promise<{ ok: boolean; error?: string; mismatch?: boolean }>;
    unlockRecovery(code: string): Promise<{ ok: boolean; error?: string; mismatch?: boolean }>;
    resetPassphrase(passphrase: string): Promise<{ ok: boolean; error?: string }>;
    verifyTotp(code: string): Promise<{ ok: boolean; error?: string; expired?: boolean }>;
    verifyBackupCode(code: string): Promise<{ ok: boolean; error?: string; expired?: boolean }>;
    syncNow(): Promise<{
      pulled: string[];
      pushed: string[];
      conflicted: string[];
      failed: { id: string; error: string }[];
      skipped: string[];
    } | null>;
  };
}

declare global {
  interface Window {
    bootible?: BootibleApi;
  }
}
