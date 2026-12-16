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
/** A tool shipped in the app's resources on a Mac and Linux. In dev, the copy its
 *  script (scripts/build-*.sh) built into vendor/. */
const shippedTool = (folder: string, file: string): string =>
  app.isPackaged
    ? join(process.resourcesPath, folder, file)
    : join(repoRoot, `packages/app/vendor/${folder}/${process.platform}-${process.arch}/${file}`);
/** wimlib-imagex, which splits the Windows image on a Mac and Linux. */
export const wimlibImagex = shippedTool("wimlib", "wimlib-imagex");
/** cabextract, which unpacks the WiFi driver on Linux. A Mac's own tar can. */
export const cabextract = shippedTool("cabextract", "cabextract");
export const prepareDeckUsbScript = app.isPackaged
  ? join(process.resourcesPath, "prepare-deck-usb.ps1")
  : join(repoRoot, "packages/app/resources/prepare-deck-usb.ps1");
