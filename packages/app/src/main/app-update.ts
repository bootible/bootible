/**
 * Keeps the app itself up to date from bootible's GitHub releases, through
 * electron-updater (index.ts wires it; this file has no Electron imports so it
 * runs under vitest).
 *
 * - It looks at start-up and every few hours, and downloads a newer release
 *   quietly in the background (differentially on Windows, from the .blockmap).
 * - Once downloaded, the window offers "Restart to update". The app never
 *   restarts on its own. If the person doesn't restart, the update installs when
 *   they quit.
 * - Nothing restarts or installs while a job runs (a USB write, a device apply):
 *   quitting mid-write could damage a drive. The restart is refused, and an
 *   install on quit is skipped when the person quits with a job still running.
 * - Windows refuses an installer that is not signed by the certificate named in
 *   app-update.yml (win.signtoolOptions.publisherName in electron-builder.yml).
 *   electron-updater checks that itself; nothing here turns it off.
 * - Not being able to look is not a failure: no network, GitHub refusing or
 *   rate-limiting, or a release with no update file all mean "no update", and are
 *   logged quietly. The person never sees an error for them.
 */
import type { AppUpdateRestartResult, AppUpdateState } from "@bootible/core";
import type { JobRegistry } from "./jobs";

/** How often to look again after the look at start-up. */
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/** electron-updater's logger shape. */
export interface UpdaterLogger {
  info(message?: unknown): void;
  warn(message?: unknown): void;
  error(message?: unknown): void;
  debug?(message: string): void;
}

/** The part of electron-updater's AppUpdater this file uses. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  logger: UpdaterLogger | null;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: "update-downloaded", listener: (info: { version: string }) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
}

/** Whether this copy of the app updates itself. Only a packaged build does: a
 *  dev run or a test never updates. On macOS Squirrel.Mac installs an update
 *  only when it is signed by the same Developer ID as the copy running, so an
 *  unsigned test build finds nothing to install. On Linux only the AppImage can
 *  replace itself. */
export function updatesEnabled(env: {
  isPackaged: boolean;
  platform: NodeJS.Platform;
  appImage?: string;
}): boolean {
  if (!env.isPackaged) return false;
  if (env.platform === "win32" || env.platform === "darwin") return true;
  if (env.platform === "linux") return Boolean(env.appImage);
  return false;
}

/** The error code electron-updater gives an installer signed by someone else. */
const BAD_SIGNATURE = "ERR_UPDATER_INVALID_SIGNATURE";

/** One line for the log about why there is no update this time. */
export function describeUpdateError(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  const message = error instanceof Error ? error.message : String(error);
  if (code === BAD_SIGNATURE) {
    return `update refused: the installer is not signed by bootible's certificate. ${message}`;
  }
  // Offline, GitHub refusing or rate-limiting, a release with no latest.yml:
  // all of these only mean nothing could be found this time.
  return `no update found: ${message.split("\n")[0]}`;
}

export interface AppUpdateDeps {
  updater: Updater;
  jobs: Pick<JobRegistry, "active" | "subscribe">;
  /** Tell the window the state has changed. */
  publish(state: AppUpdateState): void;
  /** Run `listener` as the app is about to quit (Electron's will-quit). */
  onWillQuit(listener: () => void): void;
  log(line: string): void;
}

export interface AppUpdates {
  state(): AppUpdateState;
  /** Quit and install the downloaded update, unless a job is running. */
  restart(): AppUpdateRestartResult;
  stop(): void;
}

/** The restart's answer when nothing has been downloaded. */
export const NO_UPDATE: AppUpdateRestartResult = {
  ok: false,
  reason: "There is no update to install yet.",
};

/** Why the restart is refused while a job runs. */
export const BUSY_REASON = "Something is still running. Restart to update once it has finished.";

export function startAppUpdates(deps: AppUpdateDeps): AppUpdates {
  const { updater, jobs, log } = deps;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  // Every bootible release is an alpha or a beta until launch, and GitHub lists
  // them as pre-releases, so without this the updater would never find one.
  // There is one channel until then. At launch stable releases get their own
  // channel and this changes, so people on stable are not offered pre-releases.
  updater.allowPrerelease = true;
  // electron-updater logs a failed look as an error; here it is only a note.
  updater.logger = {
    info: (m) => log(String(m)),
    warn: (m) => log(String(m)),
    error: (m) => log(String(m)),
  };

  let ready: string | null = null;
  const busy = (): boolean => jobs.active().length > 0;
  const state = (): AppUpdateState =>
    ready === null ? { status: "none" } : { status: "ready", version: ready, busy: busy() };

  updater.on("update-downloaded", (info) => {
    ready = info.version;
    deps.publish(state());
  });
  updater.on("error", (error) => log(describeUpdateError(error)));

  // The restart is offered only while nothing runs, so the window hears when a
  // job starts or ends.
  const offJobs = jobs.subscribe((event) => {
    if (ready !== null && event.type !== "progress") deps.publish(state());
  });

  // Quitting with a job still running ("Quit anyway") must not start an install
  // under it. The flag stays on otherwise: electron-updater only arranges the
  // install on quit if it is on when the download finishes.
  deps.onWillQuit(() => {
    updater.autoInstallOnAppQuit = !busy();
  });

  const check = (): void => {
    if (ready !== null) return;
    updater.checkForUpdates().catch((error: unknown) => log(describeUpdateError(error)));
  };
  check();
  const timer = setInterval(check, CHECK_EVERY_MS);

  return {
    state,
    restart() {
      if (ready === null) return NO_UPDATE;
      if (busy()) return { ok: false, reason: BUSY_REASON };
      // Silent: the one-click installer shows no pages. Run after: the app opens
      // again on the new version.
      updater.quitAndInstall(true, true);
      return { ok: true };
    },
    stop() {
      clearInterval(timer);
      offJobs();
    },
  };
}
