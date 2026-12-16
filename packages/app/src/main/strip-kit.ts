import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import {
  type BundleFile,
  buildConfig,
  buildSettings,
  chosenKeys,
  generateStripLauncher,
  generateStripReadme,
  generateStripScript,
  resolveModules,
  type UsbBuildRequest,
  windowsComputerName,
  withByteOrderMarks,
} from "@bootible/core";
import { lastBuild, rememberBuild } from "./build-state";
import { targetDevice } from "./registry";
import { identityForKeys } from "./ssh";

/** The Full ROG strip kit: three files generated from the user's config (their
 *  picked apps + SSH baked in), and their wallpaper and lock-screen images in
 *  wallpapers/, where the script looks for them. */
export function buildStripKit(req: UsbBuildRequest): BundleFile[] {
  const device = targetDevice();
  const modules = resolveModules(req);
  // A build token so the device's end-of-strip beacon is recognised as "mine" on
  // the desktop's discover screen; plus the SSH details for Verify.
  rememberBuild({
    id: randomBytes(6).toString("hex"),
    username: req.account?.username ?? "",
    identity: identityForKeys(chosenKeys(req)),
    hostname: windowsComputerName(req.hostname),
    os: "windows",
    staticIp: req.staticIp?.ip,
  });
  const config = buildConfig({
    device: device?.id ?? "rog-ally",
    modules: modules.length ? modules : undefined,
    // The strip kit renames the PC to the profile's device name (a clean install
    // sets it through autounattend instead).
    settings: {
      ...buildSettings(req),
      build_id: lastBuild.id,
      ...(lastBuild.hostname ? { computer_name: lastBuild.hostname } : {}),
    },
  });
  const image = (src: string | undefined, name: string): BundleFile[] =>
    src
      ? [{ path: `wallpapers/${name}${extname(src) || ".jpg"}`, content: "", copyFrom: src }]
      : [];
  return [
    { path: "bootible.ps1", content: generateStripScript(config) },
    { path: "bootible.bat", content: generateStripLauncher() },
    { path: "README-restore.txt", content: generateStripReadme() },
    ...image(req.wallpaperPath, "background"),
    ...image(req.lockscreenPath, "lockscreen"),
  ];
}

/** Write the strip kit into a folder, on this computer or on a drive with a letter. */
export function writeStripKit(folder: string, req: UsbBuildRequest): void {
  for (const f of withByteOrderMarks(buildStripKit(req))) {
    const dest = join(folder, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    if (f.copyFrom) copyFileSync(f.copyFrom, dest);
    else writeFileSync(dest, f.content, "utf8");
  }
}
