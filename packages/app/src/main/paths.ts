import { join } from "node:path";
import { app } from "electron";

// Resource roots. In dev, schemas/registry live at the repo root and the USB
// script under packages/app/resources. In a packaged app they're shipped as
// extraResources under process.resourcesPath (see electron-builder config).
export const repoRoot = join(__dirname, "../../../../");
/** Where the Windows ISO and the SteamOS image are kept between writes. */
export const downloadsDir = (): string => join(app.getPath("userData"), "downloads");
export const dataRoot = app.isPackaged ? process.resourcesPath : repoRoot;
export const prepareUsbScript = app.isPackaged
  ? join(process.resourcesPath, "prepare-usb.ps1")
  : join(repoRoot, "packages/app/resources/prepare-usb.ps1");
/** wimlib-imagex, which splits the Windows image on a Mac. Built by
 *  scripts/build-wimlib.sh into vendor/, and shipped in the app's resources. */
export const wimlibImagex = app.isPackaged
  ? join(process.resourcesPath, "wimlib", "wimlib-imagex")
  : join(repoRoot, `packages/app/vendor/wimlib/darwin-${process.arch}/wimlib-imagex`);
/** bootible-authopen, which opens a USB drive through macOS's authopen for the
 *  writer. Built from native/bootible-authopen.c into vendor/, shipped in the app's resources. */
export const authopenHelper = app.isPackaged
  ? join(process.resourcesPath, "authopen", "bootible-authopen")
  : join(repoRoot, "packages/app/vendor/authopen/bootible-authopen");
export const prepareDeckUsbScript = app.isPackaged
  ? join(process.resourcesPath, "prepare-deck-usb.ps1")
  : join(repoRoot, "packages/app/resources/prepare-deck-usb.ps1");
