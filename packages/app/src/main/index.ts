import "./network";
import { join } from "node:path";
import { CHANNELS } from "@bootible/core";
import { app, BrowserWindow, ipcMain, nativeTheme, screen, shell } from "electron";
import { type AppUpdates, NO_UPDATE, startAppUpdates, updatesEnabled } from "./app-update";
import { registerCloudIpc } from "./cloud";
import { recoverEarlierWrites } from "./earlier-write";
import { registerIpc } from "./ipc";
import { attachJobShell, claimSingleInstance } from "./job-shell";
import { jobs } from "./jobs";
import { sweepTemp } from "./kept-downloads";
import { attachContextMenu, installAppMenu } from "./menu";
import { isOpenableLink, isSameAppPage } from "./nav-guard";
import { repoRoot } from "./paths";
import { reopenApp } from "./reopen";
import { loadTheme, WINDOW_BACKGROUND } from "./theme";
import {
  clampBounds,
  firstWindow,
  loadWindowState,
  MIN_HEIGHT,
  MIN_WIDTH,
  saveWindowState,
} from "./window-state";

/** How long the window must sit still before its bounds are written. */
const SAVE_BOUNDS_MS = 400;

const windowStateFile = (): string => join(app.getPath("userData"), "window-state.json");
const themeFile = (): string => join(app.getPath("userData"), "theme.json");
const windowBackground = (): string =>
  nativeTheme.shouldUseDarkColors ? WINDOW_BACKGROUND.dark : WINDOW_BACKGROUND.light;

/** The window and taskbar icon, where the system has no other way to find it.
 *  Windows and macOS take it from the installed app. An AppImage installs
 *  nothing, so on Linux the window has to carry it. */
function windowIcon(): { icon?: string } {
  if (!app.isPackaged) return { icon: join(repoRoot, "packages/app/build/icon-512.png") };
  return process.platform === "linux" ? { icon: join(process.resourcesPath, "icon.png") } : {};
}

/** Remember the window's size and position across launches. */
function persistBounds(win: BrowserWindow): void {
  let timer: NodeJS.Timeout | null = null;
  const save = (): void => {
    if (win.isDestroyed()) return;
    saveWindowState(windowStateFile(), {
      bounds: win.getNormalBounds(),
      maximized: win.isMaximized(),
    });
  };
  const schedule = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, SAVE_BOUNDS_MS);
  };
  win.on("resize", schedule);
  win.on("move", schedule);
  win.on("close", () => {
    if (timer) clearTimeout(timer);
    save();
  });
}

/** Keep the window on the app: links open in the system browser, and nothing
 *  (a dropped file, a middle-click) may replace the page or open a bare window. */
function guardNavigation(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOpenableLink(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (isSameAppPage(url, win.webContents.getURL())) return;
    event.preventDefault();
    if (isOpenableLink(url)) void shell.openExternal(url);
  });
}

function createWindow(): void {
  const saved =
    loadWindowState(windowStateFile()) ?? firstWindow(screen.getPrimaryDisplay().workArea);
  const bounds = clampBounds(
    saved.bounds,
    screen.getAllDisplays().map((d) => d.workArea),
  );
  const win = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    autoHideMenuBar: true,
    // The renderer's --bg token, so there is no colour jump before first paint.
    backgroundColor: windowBackground(),
    ...windowIcon(),
    webPreferences: {
      preload: join(__dirname, "../preload/index.mjs"),
      sandbox: false,
      // The preload reads this to show the real app version in the footer.
      additionalArguments: [`--bootible-version=${app.getVersion()}`],
    },
  });

  if (saved.maximized) win.maximize();
  win.on("ready-to-show", () => win.show());
  persistBounds(win);
  const followTheme = (): void => win.setBackgroundColor(windowBackground());
  nativeTheme.on("updated", followTheme);
  win.on("closed", () => nativeTheme.off("updated", followTheme));
  guardNavigation(win);
  attachContextMenu(win);
  // Close guard, sleep block, taskbar progress and notifications for running jobs.
  attachJobShell(win, jobs);

  // BOOTIBLE_VIEW deep-links a starting screen (used for dev screenshots).
  const hash = process.env.BOOTIBLE_VIEW;
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    win.loadURL(hash ? `${devUrl}#${hash}` : devUrl);
  } else {
    win.loadFile(join(__dirname, "../renderer/index.html"), hash ? { hash } : undefined);
  }
}

/** Start updating the app from GitHub Releases, where this build can (see
 *  app-update.ts: packaged Windows and Mac builds, and the AppImage). Returns
 *  null where it does not. */
async function startUpdates(): Promise<AppUpdates | null> {
  const enabled = updatesEnabled({
    isPackaged: app.isPackaged,
    platform: process.platform,
    appImage: process.env.APPIMAGE,
  });
  if (!enabled) return null;
  // Loaded only here, so a dev run never constructs an updater.
  const { autoUpdater } = await import("electron-updater");
  return startAppUpdates({
    updater: autoUpdater,
    jobs,
    publish: (state) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(CHANNELS.appUpdateChanged, state);
      }
    },
    onWillQuit: (listener) => app.on("will-quit", listener),
    log: (line) => console.info(`[update] ${line}`),
  });
}

// Windows files notifications under this id; it matches electron-builder's appId.
app.setAppUserModelId("dev.bootible.app");

// One copy only: two would share a USB drive and could both write it. A second
// launch focuses the first window and exits.
const isPrimary = claimSingleInstance(() => BrowserWindow.getAllWindows()[0]);

app.whenReady().then(async () => {
  if (!isPrimary) return;
  nativeTheme.themeSource = loadTheme(themeFile());
  installAppMenu(themeFile());
  registerCloudIpc();
  registerIpc();
  // What is running right now, so the renderer can refuse Sign out and the
  // brand "home" button mid-job. Labels only: a job's cancel hook stays here.
  ipcMain.handle(CHANNELS.jobsActive, () => jobs.active().map((j) => ({ label: j.label })));
  ipcMain.handle(CHANNELS.appReopen, () =>
    reopenApp({
      jobs,
      platform: process.platform,
      packaged: app.isPackaged,
      exe: app.getPath("exe"),
      relaunch: (options) => app.relaunch(options),
      quit: () => app.quit(),
    }),
  );
  let updates: AppUpdates | null = null;
  ipcMain.handle(CHANNELS.appUpdateGet, () => updates?.state() ?? { status: "none" });
  ipcMain.handle(CHANNELS.appUpdateRestart, () => updates?.restart() ?? NO_UPDATE);
  // A write left running by the last copy of the app: found before the window
  // opens, so its drive is never offered and the close guard knows about it.
  await recoverEarlierWrites(jobs);
  // What earlier runs left in Temp. Not while a write is still going: it is
  // reading some of it.
  if (jobs.active().length === 0) {
    void sweepTemp(app.getPath("temp"));
    // Where the Linux writer unpacks its images (linux-writer-runner.ts).
    if (process.platform === "linux") void sweepTemp("/var/tmp");
  }
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  // After the window: a slow or failed look never holds up the app.
  updates = await startUpdates().catch((error: unknown) => {
    console.info(`[update] not started: ${String(error)}`);
    return null;
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
