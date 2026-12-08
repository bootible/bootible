import { join } from "node:path";
import { CHANNELS } from "@bootible/core";
import { app, BrowserWindow, ipcMain, nativeTheme, screen, shell } from "electron";
import { registerCloudIpc } from "./cloud";
import { recoverEarlierWrites } from "./earlier-write";
import { registerIpc } from "./ipc";
import { attachJobShell, claimSingleInstance } from "./job-shell";
import { jobs } from "./jobs";
import { sweepTemp } from "./kept-downloads";
import { attachContextMenu, installAppMenu } from "./menu";
import { isExternalHttpUrl, isSameAppPage } from "./nav-guard";
import { repoRoot } from "./paths";
import { loadTheme, WINDOW_BACKGROUND } from "./theme";
import {
  clampBounds,
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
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
    if (isExternalHttpUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (isSameAppPage(url, win.webContents.getURL())) return;
    event.preventDefault();
    if (isExternalHttpUrl(url)) void shell.openExternal(url);
  });
}

function createWindow(): void {
  const saved = loadWindowState(windowStateFile());
  const bounds = saved
    ? clampBounds(
        saved.bounds,
        screen.getAllDisplays().map((d) => d.workArea),
      )
    : { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  const win = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    autoHideMenuBar: true,
    // The renderer's --bg token, so there is no colour jump before first paint.
    backgroundColor: windowBackground(),
    // Dev window/taskbar icon (packaged builds use the .ico baked into the exe).
    ...(app.isPackaged ? {} : { icon: join(repoRoot, "packages/app/build/icon-512.png") }),
    webPreferences: {
      preload: join(__dirname, "../preload/index.mjs"),
      sandbox: false,
      // The preload reads this to show the real app version in the footer.
      additionalArguments: [`--bootible-version=${app.getVersion()}`],
    },
  });

  if (saved?.maximized) win.maximize();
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
  // A write left running by the last copy of the app: found before the window
  // opens, so its drive is never offered and the close guard knows about it.
  await recoverEarlierWrites(jobs);
  // What earlier runs left in Temp. Not while a write is still going: it is
  // reading some of it.
  if (jobs.active().length === 0) void sweepTemp(app.getPath("temp"));
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
