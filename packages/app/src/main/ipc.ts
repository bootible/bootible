import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type AndroidApplyRequest,
  type AndroidAppOption,
  type AndroidConfig,
  APP_GROUPS,
  type AppGroup,
  androidCatalog,
  androidCategory,
  type BuildChoice,
  buildDeckBundle,
  CHANNELS,
  type DeckConfig,
  type DeckProvisionUsbRequest,
  type DeckReimageUsbRequest,
  DISPLAY_LANGUAGES,
  FLATPAK_APPS,
  fetchDeckyPlugins,
  groupProfilesForDevice,
  KEYBOARD_REGIONS,
  type KeptRef,
  KIT_FOLDER,
  type OpResult,
  PASSWORD_MANAGERS,
  REMOVAL_CATALOG,
  recommendedOnAndroid,
  type SaveResult,
  type StripKitUsbRequest,
  type UsbBuildRequest,
  type UsbWriteRequest,
} from "@bootible/core";
import { BrowserWindow, dialog, ipcMain, shell } from "electron";
import {
  adbStatus,
  androidAccountOpen,
  androidApply,
  androidCancel,
  androidPlan,
  androidStoreCheck,
  androidStoreLookup,
  androidStoreOpen,
  androidType,
  androidUndo,
  installAdb,
  listAndroidDevices,
} from "./adb";
import { applyDevice, exportConfig } from "./apply";
import { accountApks, accountPictures } from "./cloud";
import { resolveDeckImageUrl, writeDeckProvisionUsb, writeDeckReimageUsb } from "./deck-usb";
import { startDiscovery, stopDiscovery } from "./discovery";
import { dismissEarlierWrite, earlierWrite, markBusy } from "./earlier-write";
import { cancelActiveWrite, continueActiveWrite } from "./elevated-writer";
import { explain } from "./errors";
import { fetchGithubKeys } from "./github-keys";
import { installHostStreaming } from "./host";
import { missingImages } from "./images";
import { browseIso } from "./iso";
import { jobs } from "./jobs";
import { findKept, listKept, removeKept } from "./kept-downloads";
import { isOpenableLink } from "./nav-guard";
import { downloadsDir } from "./paths";
// Config profiles (save/load the whole setup, DPAPI-encrypted secrets) + the
// cloud-sync LocalStore now live in ./profiles-store.
import {
  deleteProfile,
  listProfiles,
  loadProfile,
  type Profile,
  saveProfile,
} from "./profiles-store";
import {
  getBasePlan,
  getBases,
  getDevice,
  getDevices,
  getPlatforms,
  selectDeviceById,
} from "./registry";
import { generateHostSshKey, getHostSshKeys, verifyDevice } from "./ssh";
import { writeStripKit } from "./strip-kit";
import { writeStripKitUsb } from "./strip-kit-usb";
import { suggestNetwork } from "./system";
import { ejectUsb, ejectUsbDisk, formatUsbDrive, listUsbDisks, writeUsb } from "./usb";

/** Register every renderer-facing IPC handler (the cloud channels live in
 *  ./cloud's registerCloudIpc). Called once from app.whenReady. */
export function registerIpc(): void {
  ipcMain.handle(CHANNELS.deviceGet, () => getDevice());
  ipcMain.handle(CHANNELS.platformsGet, () => getPlatforms());
  ipcMain.handle(CHANNELS.devicesList, (_event, platformId: string) => getDevices(platformId));
  ipcMain.handle(CHANNELS.deviceSelect, (_event, id: string) => selectDeviceById(id));
  ipcMain.handle(CHANNELS.basesGet, () => getBases());
  ipcMain.handle(CHANNELS.sshHostKeys, () => getHostSshKeys());
  ipcMain.handle(CHANNELS.sshGenerateKey, (_event, comment: string) => generateHostSshKey(comment));
  ipcMain.handle(CHANNELS.sshGithubKeys, (_event, user: string) => fetchGithubKeys(user));
  ipcMain.handle(CHANNELS.discoveryStart, (event) => startDiscovery(event.sender));
  ipcMain.handle(CHANNELS.discoveryStop, () => stopDiscovery());
  ipcMain.handle(
    CHANNELS.deviceVerify,
    (_event, ip: string, username?: string, os?: "windows" | "linux") =>
      verifyDevice(ip, username, os),
  );
  ipcMain.handle(CHANNELS.networkSuggest, () => suggestNetwork());
  ipcMain.handle(CHANNELS.basePlan, (_event, baseId: string) => getBasePlan(baseId));
  ipcMain.handle(CHANNELS.appsGroups, (): AppGroup[] => APP_GROUPS);
  ipcMain.handle(CHANNELS.removalsGet, () => REMOVAL_CATALOG);
  ipcMain.handle(CHANNELS.imageBrowse, async (event) => {
    // Parented to the window, so the picker can't open behind the app.
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, {
      title: "Choose an image",
      properties: ["openFile"],
      filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "bmp"] }],
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  ipcMain.handle(CHANNELS.imagesMissing, (_event, paths: unknown) =>
    missingImages(Array.isArray(paths) ? paths : []),
  );
  ipcMain.handle(
    CHANNELS.hostInstallStreaming,
    (_event, which: { sunshine?: boolean; moonlight?: boolean }) =>
      installHostStreaming(which ?? {}),
  );
  ipcMain.handle(CHANNELS.configExport, (event, req: BuildChoice) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win ? exportConfig(win, req ?? { modules: [] }) : null;
  });
  ipcMain.handle(CHANNELS.usbWrite, (event, req: UsbWriteRequest) => writeUsb(event.sender, req));
  // Stop the running media write (cooperative: see elevated-writer.ts).
  ipcMain.handle(CHANNELS.usbCancel, () => cancelActiveWrite());
  ipcMain.handle(CHANNELS.usbContinue, () => continueActiveWrite());
  // Full ROG strip kit: save the 3 files to a folder, or to a USB drive root.
  ipcMain.handle(
    CHANNELS.stripkitDisk,
    async (event, req: UsbBuildRequest): Promise<SaveResult | null> => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win) return null;
      const r = await dialog.showOpenDialog(win, {
        title: "Choose where to save the bootible-prep folder",
        properties: ["openDirectory", "createDirectory"],
      });
      if (r.canceled || !r.filePaths[0]) return null;
      const dest = join(r.filePaths[0], KIT_FOLDER);
      try {
        writeStripKit(dest, req);
      } catch (error) {
        return { ok: false, error: explain("save-files", error) };
      }
      return { ok: true, path: dest };
    },
  );
  ipcMain.handle(
    CHANNELS.stripkitUsb,
    (_event, { req, drive }: { req: UsbBuildRequest; drive: string }): SaveResult => {
      const letter = (String(drive).replace(/[^A-Za-z]/g, "")[0] ?? "").toUpperCase();
      if (!letter) return { ok: false, error: { message: "Choose a USB drive first." } };
      // A bootible-prep folder on the stick (not the root) — keeps the USB tidy.
      const dest = join(`${letter}:\\`, KIT_FOLDER);
      try {
        writeStripKit(dest, req);
      } catch (error) {
        return { ok: false, error: explain("save-files", error) };
      }
      return { ok: true, path: dest };
    },
  );
  // Export the Deck setup (buildDeckBundle: provision.sh + config + README) to a
  // folder — the ROG "Export config" equivalent for the SteamOS carrier flow.
  ipcMain.handle(
    CHANNELS.deckExport,
    async (event, config: Partial<DeckConfig>): Promise<SaveResult | null> => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win) return null;
      const r = await dialog.showOpenDialog(win, {
        title: "Choose where to save the bootible Deck setup",
        properties: ["openDirectory", "createDirectory"],
      });
      if (r.canceled || !r.filePaths[0]) return null;
      const dest = join(r.filePaths[0], "bootible-deck");
      // Never delete a folder that is already there without asking first.
      if (existsSync(dest)) {
        const answer = await dialog.showMessageBox(win, {
          type: "warning",
          buttons: ["Cancel", "Replace"],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: "Replace the existing folder?",
          message: "A bootible-deck folder is already there.",
          detail: `${dest}\n\nReplacing it deletes everything in that folder. Cancel keeps it, and you can export somewhere else.`,
        });
        if (answer.response !== 1) return null;
      }
      try {
        rmSync(dest, { recursive: true, force: true });
        for (const file of buildDeckBundle(config)) {
          const target = join(dest, file.path);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, file.content, "utf8"); // LF, bash-safe
        }
      } catch (error) {
        return { ok: false, error: explain("save-files", error) };
      }
      return { ok: true, path: dest };
    },
  );
  // Grouping runs here (main can value-import core's deviceFamilyOf), so the
  // renderer needn't re-implement the family mapping — it just gets {model, family}.
  ipcMain.handle(CHANNELS.profilesGrouped, (_event, deviceModel: string | undefined) =>
    groupProfilesForDevice(listProfiles(), deviceModel),
  );
  ipcMain.handle(CHANNELS.profilesSave, (_event, p: Profile) => saveProfile(p));
  ipcMain.handle(CHANNELS.profilesLoad, (_event, name: string) => loadProfile(name));
  ipcMain.handle(CHANNELS.profilesDelete, (_event, name: string) => deleteProfile(name));
  ipcMain.handle(CHANNELS.usbEject, (_event, drive: string) => ejectUsb(drive));
  ipcMain.handle(CHANNELS.stripkitWriteUsb, (event, req: StripKitUsbRequest) =>
    writeStripKitUsb(event.sender, req),
  );
  ipcMain.handle(CHANNELS.usbEjectDisk, (_event, diskNumber: number) => ejectUsbDisk(diskNumber));
  // A standalone format (the strip kit's "Format first") is a disk job: it is
  // refused while another write runs, and closing the window mid-format asks first.
  ipcMain.handle(CHANNELS.usbFormat, async (_event, drive: string): Promise<OpResult> => {
    const letter = (String(drive).replace(/[^A-Za-z]/g, "")[0] ?? "").toUpperCase();
    const begun = jobs.begin({
      kind: "usb-format",
      label: `Formatting the USB drive (${letter}:)`,
      quitNote: "A format can't be stopped part-way. It finishes on its own in a few seconds.",
    });
    if (!begun.ok) return { ok: false, error: { message: begun.reason } };
    try {
      const result = await formatUsbDrive(letter);
      begun.job.end(result.ok ? "done" : "failed");
      return result;
    } catch (error) {
      begun.job.end("failed");
      return { ok: false, error: explain("format", error) };
    }
  });
  // A drive that a write started earlier is still using is listed, but marked.
  ipcMain.handle(CHANNELS.usbDisks, async () => markBusy(await listUsbDisks()));
  ipcMain.handle(CHANNELS.usbEarlier, () => earlierWrite());
  ipcMain.handle(CHANNELS.usbEarlierDismiss, () => dismissEarlierWrite());
  // The kept Windows ISO and SteamOS image. A reference names one, never a path.
  ipcMain.handle(CHANNELS.downloadsKept, (_event, ref: KeptRef) => findKept(downloadsDir(), ref));
  ipcMain.handle(CHANNELS.downloadsList, () => listKept(downloadsDir()));
  // A write can be reading it, and would fail part-way on an erased drive.
  ipcMain.handle(CHANNELS.downloadsRemove, (_event, ref: KeptRef) =>
    jobs.activeDiskJob() ? false : removeKept(downloadsDir(), ref),
  );
  ipcMain.handle(CHANNELS.downloadsShow, async (_event, ref: KeptRef) => {
    const kept = await findKept(downloadsDir(), ref);
    if (kept) shell.showItemInFolder(kept.path);
  });
  ipcMain.handle(CHANNELS.deckApps, () => FLATPAK_APPS);
  ipcMain.handle(CHANNELS.androidApps, (): AndroidAppOption[] =>
    androidCatalog().flatMap((a) =>
      a.android
        ? [
            {
              id: a.id,
              name: a.name,
              category: androidCategory(a),
              desc: a.desc,
              recommended: recommendedOnAndroid(a),
              source: a.android.source.kind,
              page: a.android.source.kind === "byo" ? a.android.source.page : undefined,
              under: a.android.under,
            },
          ]
        : [],
    ),
  );
  ipcMain.handle(CHANNELS.androidApkBrowse, async (event, name: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, {
      title: `Choose the ${name} APK`,
      properties: ["openFile"],
      filters: [{ name: "Android apps", extensions: ["apk"] }],
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  ipcMain.handle(CHANNELS.androidApkKeep, (_event, appId: string, path: string) =>
    accountApks.keep(appId, path),
  );
  ipcMain.handle(CHANNELS.androidApkForget, (_event, appId: string) => accountApks.forget(appId));
  ipcMain.handle(CHANNELS.androidPictureKeep, (_event, path: string, known: string) =>
    accountPictures.keep(path, known),
  );
  ipcMain.handle(CHANNELS.androidAdbStatus, () => adbStatus());
  ipcMain.handle(CHANNELS.androidAdbInstall, () => installAdb());
  ipcMain.handle(CHANNELS.androidDevices, () => listAndroidDevices());
  ipcMain.handle(
    CHANNELS.androidPlan,
    (_event, serial: string | null, config: Partial<AndroidConfig>) => androidPlan(serial, config),
  );
  ipcMain.handle(CHANNELS.androidApply, (event, req: AndroidApplyRequest) =>
    androidApply(event.sender, req),
  );
  ipcMain.handle(CHANNELS.androidUndo, (event, serial: string) =>
    androidUndo(event.sender, serial),
  );
  ipcMain.handle(CHANNELS.androidCancel, () => androidCancel());
  ipcMain.handle(CHANNELS.androidAccountOpen, (_event, serial: string) =>
    androidAccountOpen(serial),
  );
  ipcMain.handle(CHANNELS.androidStoreOpen, (_event, serial: string, appId: string) =>
    androidStoreOpen(serial, appId),
  );
  ipcMain.handle(CHANNELS.androidType, (_event, serial: string, text: string) =>
    androidType(serial, text),
  );
  ipcMain.handle(CHANNELS.androidStoreCheck, (_event, serial: string, own: unknown) =>
    androidStoreCheck(serial, own),
  );
  ipcMain.handle(CHANNELS.androidStoreLookup, (_event, line: string) => androidStoreLookup(line));
  ipcMain.handle(CHANNELS.deckPasswordManagers, () => PASSWORD_MANAGERS);
  ipcMain.handle(CHANNELS.deckPlugins, () => fetchDeckyPlugins());
  ipcMain.handle(CHANNELS.deckResolveImage, () => resolveDeckImageUrl());
  ipcMain.handle(CHANNELS.deckWriteProvisionUsb, (event, req: DeckProvisionUsbRequest) =>
    writeDeckProvisionUsb(event.sender, req),
  );
  ipcMain.handle(CHANNELS.deckWriteReimageUsb, (event, req: DeckReimageUsbRequest) =>
    writeDeckReimageUsb(event.sender, req),
  );
  ipcMain.handle(CHANNELS.languagesGet, () =>
    DISPLAY_LANGUAGES.map((l) => ({ id: l.id, label: l.label, isoId: `win11-latest-${l.id}` })),
  );
  ipcMain.handle(CHANNELS.regionsGet, () =>
    KEYBOARD_REGIONS.map((r) => ({ id: r.id, label: r.label })),
  );
  ipcMain.handle(CHANNELS.isoBrowse, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win ? browseIso(win) : null;
  });
  ipcMain.handle(CHANNELS.shellOpen, (_event, path: string) =>
    // A web page opens in the system browser, an allowed settings link in System
    // Settings, and a filesystem path in the file manager.
    isOpenableLink(path) ? shell.openExternal(path).then(() => "") : shell.openPath(path),
  );
  ipcMain.handle(CHANNELS.deviceApply, (event, req: UsbBuildRequest) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win ? applyDevice(win, req) : { status: "blocked" };
  });
}
