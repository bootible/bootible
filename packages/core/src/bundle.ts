import { type AccountMode, generateAutounattend, generateWifiProfileXml } from "./autounattend";
import { generateBeaconScript } from "./beacon";
import { type BootibleConfig, serializeConfig, withoutSecrets } from "./bootible-config";
import { generateBootstrapScript } from "./bootstrap";
import { manifestEdition } from "./build-manifest";
import type { Executor } from "./orchestrator";
import type { DeviceEntry } from "./registry";
import type { Exec } from "./secrets";

// Where the payload lands on the installed system, and the matching USB
// staging paths. $OEM$/$1 -> the system drive root (C:\); $OEM$/$$ -> %WINDIR%
// (C:\Windows). Windows Setup copies these during install.
const BOOTSTRAP_ON_DEVICE = "C:\\bootible\\bootstrap.ps1";
const FIRST_LOGON_COMMAND = `powershell.exe -ExecutionPolicy Bypass -File ${BOOTSTRAP_ON_DEVICE}`;

export interface UsbBuildSpec {
  device: DeviceEntry;
  config: BootibleConfig;
  account: AccountMode;
  wifi?: { ssid: string; password: string };
  computerName?: string;
  /** Host path of a wallpaper image to stage onto the device (binary copy). */
  wallpaperPath?: string;
  /** Host path of a lock-screen image to stage onto the device (binary copy). */
  lockscreenPath?: string;
  /** Windows display language — MUST match the UI language of the ISO being
   *  installed (see languages.ts). Omitted → autounattend default (en-GB). */
  uiLanguage?: string;
  /** The region's BCP-47 locale. Omitted → autounattend default (en-NZ). */
  locale?: string;
  /** The keyboard layout's BCP-47 locale. Omitted → the region's. */
  keyboard?: string;
  /** Windows' name for the time zone. Omitted → autounattend default (New Zealand). */
  timeZone?: string;
  /** Windows edition string the app assembled, e.g. "Windows 11 Pro". */
  edition?: string;
  /** Build token for LAN discovery. When set, a beacon agent is staged that
   *  broadcasts this id so the desktop can find the device. */
  buildId?: string;
}

/** A file to write onto the USB, by path relative to the USB root. When
 *  `copyFrom` is set, the staging step copies that host file verbatim (binary)
 *  instead of writing `content` — used for personalization images. */
export interface BundleFile {
  path: string;
  content: string;
  copyFrom?: string;
}

/** The on-USB and on-device filename for a personalization image, preserving
 *  the source extension (jpg/png/bmp) so Windows renders it. */
function imageFilename(prefix: "wallpaper" | "lockscreen", hostPath: string): string {
  const dot = hostPath.lastIndexOf(".");
  const ext = dot >= 0 ? hostPath.slice(dot).toLowerCase() : ".jpg";
  return `${prefix}${ext.length >= 2 && ext.length <= 5 ? ext : ".jpg"}`;
}

/** Where a staged personalization image lands on the installed system. */
export function imageDevicePath(prefix: "wallpaper" | "lockscreen", hostPath: string): string {
  return `C:\\bootible\\${imageFilename(prefix, hostPath)}`;
}

function readme(spec: UsbBuildSpec): string {
  const accountLine =
    spec.account.mode === "local"
      ? "Account: local (full zero-touch — no sign-in prompts)."
      : "Account: Microsoft (OOBE pauses once for your sign-in, everything else is automatic).";
  return `bootible USB — ${spec.device.name}

What this does:
  Boot the device from this USB to wipe it, install Windows unattended, and
  configure it automatically. Nothing else to click.

  ${accountLine}
  ${spec.wifi ? `WiFi: pre-seeded for "${spec.wifi.ssid}".` : "WiFi: none pre-seeded."}

Before you boot:
  prepare-usb.ps1 must have fetched the Windows ISO and the MediaTek MT7922
  WiFi driver onto this stick (the driver is not in the stock ISO). Without
  the driver the device has no network during setup.

Roll back any time:
  Restore point "Fresh Windows (pre-bootible)" is taken before config, and
  "bootible configured" after. Your config.yml is saved to C:\\bootible.
`;
}

/**
 * Assemble every generated file that goes on the bootible USB, with each path
 * matching where Windows Setup will place it (so the autounattend's references
 * resolve on the installed system). The Windows ISO and the MT7922 driver are
 * fetched separately by prepare-usb.ps1 — they aren't generated content.
 */
export function buildUsbBundle(
  spec: UsbBuildSpec,
  executorFactory: (exec: Exec) => Executor,
): BundleFile[] {
  const autounattend = generateAutounattend({
    computerName: spec.computerName,
    account: spec.account,
    wifi: spec.wifi,
    uiLanguage: spec.uiLanguage,
    locale: spec.locale,
    keyboard: spec.keyboard,
    timeZone: spec.timeZone,
    firstLogonCommand: FIRST_LOGON_COMMAND,
    edition: spec.edition,
  });
  const bootstrap = generateBootstrapScript({
    device: spec.device,
    config: spec.config,
    executorFactory,
    manifest: {
      path: "usb",
      buildId: spec.buildId,
      hostname: spec.computerName,
      account:
        spec.account.mode === "local"
          ? { mode: "local", username: spec.account.username }
          : { mode: "microsoft" },
      edition: manifestEdition(spec.edition),
      locale: spec.locale,
      uiLanguage: spec.uiLanguage,
      timeZone: spec.timeZone,
    },
  });

  const files: BundleFile[] = [
    { path: "autounattend.xml", content: autounattend },
    { path: "sources/$OEM$/$1/bootible/bootstrap.ps1", content: bootstrap },
    {
      path: "sources/$OEM$/$1/bootible/config.yml",
      content: serializeConfig(withoutSecrets(spec.config)),
    },
    { path: "bootible-README.txt", content: readme(spec) },
  ];

  if (spec.wifi) {
    files.push({
      path: "sources/$OEM$/$$/Setup/Files/wifi.xml",
      content: generateWifiProfileXml(spec.wifi.ssid, spec.wifi.password),
    });
  }

  if (spec.buildId) {
    // Staged beside bootstrap.ps1; the bootstrap launches it (Test-Path guard).
    files.push({
      path: "sources/$OEM$/$1/bootible/beacon.ps1",
      content: generateBeaconScript({ buildId: spec.buildId }),
    });
  }

  // Personalization images — copied verbatim into C:\bootible so the wallpaper /
  // lockscreen modules can point the PersonalizationCSP keys at them.
  for (const [prefix, src] of [
    ["wallpaper", spec.wallpaperPath],
    ["lockscreen", spec.lockscreenPath],
  ] as const) {
    if (src) {
      files.push({
        path: `sources/$OEM$/$1/bootible/${imageFilename(prefix, src)}`,
        content: "",
        copyFrom: src,
      });
    }
  }

  return files;
}
