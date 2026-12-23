import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  type AccountMode,
  allyUsbMediaPlan,
  buildConfig,
  buildSettings,
  chosenKeys,
  type DiskIdentity,
  defaultKeyboardRegion,
  keyboardRegionById,
  type MediaPlan,
  type OpResult,
  resolveModules,
  SETUP_STICK_PARTITION,
  type UsbBuildRequest,
  type UsbBuildSpec,
  type UsbDisk,
  type UsbWriteRequest,
  type WriteStartResult,
  windowsComputerName,
} from "@bootible/core";
import { app, type WebContents } from "electron";
import { lastBuild, rememberBuild } from "./build-state";
import { checkTarget, diskLabel, expectDiskArg, type TargetCheck } from "./disk-target";
import { registerWriteCancel, runElevatedWriter, sendProgress } from "./elevated-writer";
import { explain } from "./errors";
import { imageRefusal } from "./images";
import { ISO_CATALOG, windowsIsoArgs } from "./iso-source";
import { jobs } from "./jobs";
import { findKept, keptPath } from "./kept-downloads";
import { missingTools } from "./linux-disk-writer";
import { diskNameBySeq, ejectLinuxDisk, listLinuxUsbDisks } from "./linux-disks";
import { fullDiskAccessRefusal } from "./mac-access";
import { ejectMacDisk, listMacUsbDisks } from "./mac-disks";
import type { MacWriterJob } from "./mac-writer-job";
import { type StagedPlan, stageMediaPlan } from "./media-staging";
import { cabextract, downloadsDir, prepareUsbScript, wimlibImagex } from "./paths";
import { profileFor, targetDevice } from "./registry";
import { identityForKeys } from "./ssh";
import { fetchWindowsIsoLink } from "./windows-iso-link";
import { buildFormatLauncher, FORMAT_DECLINED_EXIT, psQuote } from "./writer-monitor";

export { psQuote } from "./writer-monitor";

/** True when the app runs on a Mac, where disks are read and written with diskutil. */
export const onMac = (): boolean => process.platform === "darwin";
export const onLinux = (): boolean => process.platform === "linux";

/** The whole disk a picked number names, for the Mac and Linux writers, or null
 *  if it has gone. On Linux the number is the disk's sequence number
 *  (linux-disks.ts), which the writer checks again just before it writes. */
export function wholeDisk(number: number): Pick<MacWriterJob, "disk" | "diskseq"> | null {
  if (!onLinux()) return { disk: `/dev/disk${number}` };
  const name = diskNameBySeq(number);
  return name ? { disk: `/dev/${name}`, diskseq: number } : null;
}

/** What prepare-usb.ps1 searches the Microsoft Update Catalog for (its -DriverQuery). */
const WIFI_DRIVER_QUERY = "MediaTek Wi-Fi 6E MT7922";

const execFileAsync = promisify(execFile);

/** What quitting the app does to a running elevated write (for the close dialog). */
export const WRITER_QUIT_NOTE =
  '"Stop and quit" stops it first. If the drive has already been erased, it won\'t be usable until you write it again.';

/** The exit code and stderr of a child that failed, whatever shape it threw. */
function exitOf(error: unknown): { code: number | null; stderr: string } {
  const e = error as { code?: unknown; stderr?: unknown; message?: unknown };
  return {
    code: typeof e.code === "number" ? e.code : null,
    stderr: String(e.stderr || e.message || ""),
  };
}

/**
 * Quick-format a removable drive to exFAT (elevated: one UAC prompt). Resolves
 * when the format has finished, however long the prompt is left open: there is
 * no time limit, because giving up while the prompt is still on screen would
 * report a failure for a format that can still happen.
 *
 * The launcher exits 1223 when the prompt is declined and otherwise passes on
 * the elevated PowerShell's own exit code, so a format that failed is reported
 * as failed instead of looking like a success.
 */
export async function formatUsbDrive(
  driveLetter: string,
  partition: MediaPlan["partition"] = SETUP_STICK_PARTITION,
): Promise<OpResult> {
  // Reduce to a single A–Z letter — stripping only ':'/'\' would let "C; <cmd>"
  // through, and ';' starts a second statement in the elevated inner -Command.
  const launcher = buildFormatLauncher(driveLetter, partition);
  if (!launcher) return { ok: false, error: { message: "Choose a USB drive first." } };
  try {
    await execFileAsync("powershell", ["-NoProfile", "-NonInteractive", "-Command", launcher], {
      windowsHide: true,
    });
    return { ok: true };
  } catch (error) {
    const { code, stderr } = exitOf(error);
    if (code === FORMAT_DECLINED_EXIT) {
      return {
        ok: false,
        error: {
          message:
            "Windows permission was declined, so the drive was not formatted. Try again and choose Yes.",
          detail: stderr.trim() || undefined,
        },
      };
    }
    return { ok: false, error: explain("format", stderr || error) };
  }
}

/** Safely eject a removable drive by letter. Shell.Application COM needs a
 *  single-threaded apartment, which an Electron-spawned PowerShell lacks by
 *  default (-STA fixes it); the verb name is localised, so match it case-insens. */
export async function ejectUsb(driveLetter: string): Promise<OpResult> {
  const L = (driveLetter.replace(/[:\\]/g, "")[0] ?? "").toUpperCase();
  if (!/^[A-Z]$/.test(L)) return { ok: false };
  const busy = jobs.activeDiskJob();
  if (busy) {
    return {
      ok: false,
      error: { message: `${busy.label} is still running. Eject when it finishes.` },
    };
  }
  // Reliable eject: open the volume and issue the Win32 lock/dismount/eject IOCTLs
  // (Shell.Application's Eject silently no-ops when a handle is open and always
  // reports success). Fall back to the shell verb, then VERIFY the drive is gone
  // so we report the truth instead of a false success.
  const script = `$ErrorActionPreference = 'SilentlyContinue'
$L = '${L}'
$dev = '\\\\.\\' + $L + ':'
$root = $L + ':\\'
Add-Type -Name Ej -Namespace Bt -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
public static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sec, uint c, uint f, IntPtr t);
[DllImport("kernel32.dll", SetLastError=true)]
public static extern bool DeviceIoControl(IntPtr h, uint code, IntPtr i, uint isz, IntPtr o, uint osz, out uint r, IntPtr ov);
[DllImport("kernel32.dll", SetLastError=true)]
public static extern bool CloseHandle(IntPtr h);
'@
$h = [Bt.Ej]::CreateFileW($dev, 0xC0000000, 3, [IntPtr]::Zero, 3, 0, [IntPtr]::Zero)
if ($h.ToInt64() -ne -1) {
  $r = 0
  [void][Bt.Ej]::DeviceIoControl($h, 0x90018, [IntPtr]::Zero, 0, [IntPtr]::Zero, 0, [ref]$r, [IntPtr]::Zero)
  [void][Bt.Ej]::DeviceIoControl($h, 0x90020, [IntPtr]::Zero, 0, [IntPtr]::Zero, 0, [ref]$r, [IntPtr]::Zero)
  [void][Bt.Ej]::DeviceIoControl($h, 0x2D4808, [IntPtr]::Zero, 0, [IntPtr]::Zero, 0, [ref]$r, [IntPtr]::Zero)
  [void][Bt.Ej]::CloseHandle($h)
}
Start-Sleep -Milliseconds 700
if (Test-Path $root) {
  try { $s = New-Object -ComObject Shell.Application; $s.Namespace(17).ParseName($L + ':').InvokeVerb('Eject') } catch {}
  Start-Sleep -Milliseconds 1300
}
if (Test-Path $root) { 'FAILED' } else { 'EJECTED' }`;
  try {
    const tmp = join(app.getPath("temp"), `bootible-eject-${L}.ps1`);
    await writeFile(tmp, script, "utf8");
    const { stdout } = await execFileAsync(
      "powershell",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-File", tmp],
      { timeout: 20000, encoding: "utf8", windowsHide: true },
    );
    return { ok: /EJECTED/.test(stdout) };
  } catch {
    return { ok: false };
  }
}

/** Eject a USB by DISK NUMBER (the boot-USB writers — clean-install + reimage —
 *  pick by number, and the flashed payload/installer partition only gets a drive
 *  letter after the write). Resolve the disk's first lettered volume, then eject
 *  via that letter (the physical device goes with it). */
export async function ejectUsbDisk(diskNumber: number): Promise<OpResult> {
  if (validDiskNumber(diskNumber) === null) return { ok: false };
  if (onMac()) return ejectMacDisk(diskNumber);
  if (onLinux()) return ejectLinuxDisk(diskNumber);
  try {
    const letter = (
      await runPwsh(
        `(Get-Partition -DiskNumber ${diskNumber} -ErrorAction SilentlyContinue | Get-Volume -ErrorAction SilentlyContinue | Where-Object DriveLetter | Select-Object -First 1 -ExpandProperty DriveLetter)`,
        15000,
      )
    ).trim();
    if (!/^[A-Za-z]$/.test(letter)) return { ok: false };
    return await ejectUsb(letter);
  } catch {
    return { ok: false };
  }
}

/** The local account name typed for this build, trimmed ("" when blank). */
function localUsername(req: UsbBuildRequest): string {
  return req.account.username?.trim() ?? "";
}

/** Stage the Ally stick's media plan: the bundle (autounattend + bootstrap +
 *  config + wifi) in a folder and the layout beside it. Null if there's no
 *  device profile. */
function usbMediaPlan(req: UsbBuildRequest): MediaPlan | null {
  const device = targetDevice();
  const profile = profileFor(device);
  if (!device || !profile) return null;

  const modules = resolveModules(req);
  const config = buildConfig({
    device: device.id,
    modules: modules.length ? modules : undefined,
    settings: buildSettings(req),
  });
  // A local account needs a name the user chose: a blank one is refused, never
  // filled in with a default.
  const username = localUsername(req);
  if (req.account.mode === "local" && !username) return null;
  const account: AccountMode =
    req.account.mode === "local"
      ? { mode: "local", username, password: req.account.password }
      : { mode: "microsoft" };
  // The answer file's UI language is taken from the SAME catalog entry as the
  // ISO download, so the image and the autounattend always agree (no Setup
  // language prompt). Region/keyboard is an independent choice (default NZ).
  const isoOption = ISO_CATALOG.find((o) => o.id === req.isoId);
  const region = keyboardRegionById(req.regionId) ?? defaultKeyboardRegion();
  // A fresh build token, baked into the beacon, so the desktop recognises the
  // exact device it built when it announces itself on the LAN.
  // Remember how to SSH in for Verify (local account name + matching private key)
  // and the hostname for the `ssh <hostname>` alias.
  rememberBuild({
    id: randomBytes(6).toString("hex"),
    username: account.mode === "local" ? account.username : "",
    identity: identityForKeys(chosenKeys(req)),
    hostname: windowsComputerName(req.hostname),
    os: "windows",
    staticIp: req.staticIp?.ip,
  });
  const spec: UsbBuildSpec = {
    device,
    config,
    account,
    wifi: req.wifi,
    uiLanguage: isoOption?.uiLanguage,
    locale: region.locale,
    keyboard: keyboardRegionById(req.keyboardId)?.locale,
    timeZone: region.timeZone,
    buildId: lastBuild.id,
    computerName: lastBuild.hostname || undefined,
    edition: req.edition === "pro" ? "Windows 11 Pro" : "Windows 11 Home",
    wallpaperPath: req.wallpaperPath,
    lockscreenPath: req.lockscreenPath,
  };

  return allyUsbMediaPlan(spec, profile.executor);
}

/** The USB bundle staged for prepare-usb.ps1: its files in a folder, the layout beside it. */
function stageUsbBundle(req: UsbBuildRequest): StagedPlan | null {
  const plan = usbMediaPlan(req);
  return plan ? stageMediaPlan(plan, join(app.getPath("temp"), "bootible-usb-bundle")) : null;
}

/** A real disk index, or null. `diskNumber` is interpolated RAW (unquoted) into
 *  the elevated writer, and IPC payloads aren't runtime-typed — so a non-integer
 *  must be rejected at the boundary, not trusted from the TS signature. */
export function validDiskNumber(n: unknown): number | null {
  // Windows and macOS number disks from 0; Linux's sequence numbers keep counting up.
  const max = onLinux() ? 2 ** 31 : 99;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max ? n : null;
}

/** Re-read the USB disks and confirm the target is still the drive the user chose
 *  (see disk-target.ts). A failed read refuses the write, and so does a Mac that
 *  won't let bootible write to it: every write comes through here before it
 *  downloads anything. */
export async function confirmTarget(
  by: { number: number } | { letter: string },
  expect?: DiskIdentity,
): Promise<TargetCheck> {
  const noAccess = onMac() ? fullDiskAccessRefusal() : null;
  if (noAccess) return { ok: false, error: noAccess };
  let disks: UsbDisk[];
  try {
    disks = await listUsbDisks();
  } catch (error) {
    return {
      ok: false,
      error: {
        message:
          "Couldn't check the USB drive before writing, so nothing was written. Press Refresh and try again.",
        detail: (error as Error).message,
      },
    };
  }
  return checkTarget(disks, by, expect);
}

/**
 * The in-app USB write: stage the bundle, then run prepare-usb.ps1 elevated (one
 * UAC) and hidden, watched to the end by runElevatedWriter. The disk + ISO are
 * chosen in-app and passed as args, so the writer never prompts.
 *
 * Returns once the write has STARTED (or been refused, with the reason). Progress,
 * the result and any later failure arrive on the usb:progress channel.
 */
export async function writeUsb(
  sender: WebContents,
  req: UsbWriteRequest,
): Promise<WriteStartResult> {
  // Before any writer: the Mac copies the images only after erasing the stick.
  const missing = imageRefusal(req);
  if (missing) return { started: false, error: { message: missing } };
  if (onMac() || onLinux()) return writeUsbOnUnix(sender, req);
  const diskNumber = validDiskNumber(req.diskNumber);
  if (diskNumber === null) {
    return { started: false, error: { message: "Choose a USB drive first." } };
  }
  if (req.account.mode === "local" && !localUsername(req)) {
    return {
      started: false,
      error: { message: "Enter a Windows username on the Access screen first." },
    };
  }
  // Claim the one disk-job slot before anything is awaited, so a second Write
  // (or a second window) is refused instead of racing this one.
  let cancel: () => Promise<unknown> = async () => {};
  const begun = jobs.begin({
    kind: "usb-write",
    label: "Writing the USB drive",
    cancel: () => cancel(),
    quitNote: WRITER_QUIT_NOTE,
    notify: true,
  });
  if (!begun.ok) return { started: false, error: { message: begun.reason } };
  const job = begun.job;
  const refuse = (error: WriteStartResult["error"]): WriteStartResult => {
    job.end("failed", error?.message);
    return { started: false, error };
  };

  const target = await confirmTarget({ number: diskNumber }, req.expect);
  if (!target.ok) return refuse(target.error);
  const label = `Writing the USB drive (${diskLabel(target.disk)})`;
  job.relabel(label);

  // The image comes first: nothing is staged or erased when Microsoft gives no
  // link. The app asks for the link itself, so the writer, which runs as
  // administrator, is handed an address and never a script to run.
  const isoArgs: string[] = [];
  if (req.isoPath) {
    isoArgs.push(`-IsoPath ${psQuote(req.isoPath)}`);
  } else if (req.isoId) {
    sendProgress(sender, {
      pct: 0,
      status: "running",
      message: "Asking Microsoft for a download link",
      writer: "windows-install",
    });
    try {
      isoArgs.push(...(await windowsIsoArgs(downloadsDir(), req.isoId, fetchWindowsIsoLink)));
    } catch (error) {
      return refuse(explain("usb-write", error));
    }
  }

  let staged: StagedPlan | null;
  try {
    staged = stageUsbBundle(req);
  } catch (error) {
    return refuse(explain("save-files", error));
  }
  if (!staged) {
    return refuse({
      message: "No device is selected. Go back, choose your device, then try again.",
    });
  }

  const callParts = [
    psQuote(prepareUsbScript),
    `-BundleDir ${psQuote(staged.dir)}`,
    `-PlanFile ${psQuote(staged.planFile)}`,
    `-DiskNumber ${diskNumber}`,
    ...expectDiskArg(target.disk),
    "-Force",
    // The UI already took an explicit erase confirmation; skip the script's
    // ShouldProcess prompt (ConfirmImpact=High) so the hidden process doesn't
    // hang waiting for a "yes" it can never receive.
    "-Confirm:$false",
    ...isoArgs,
  ];

  try {
    const run = await runElevatedWriter({
      sender,
      writer: "windows-install",
      context: "usb-write",
      // prepare-usb.ps1 reports 50 as it starts "Erasing and formatting the USB".
      eraseFromPct: 50,
      call: callParts.join(" "),
      job,
      kind: "usb-write",
      label,
      disk: { number: target.disk.number, name: target.disk.name, sizeGb: target.disk.sizeGb },
      cleanup: [staged.dir, staged.planFile],
    });
    cancel = run.cancel;
    registerWriteCancel(job, run.cancel);
  } catch (error) {
    return refuse(explain("usb-write", error));
  }
  return { started: true };
}

/** The Windows install USB on a Mac or Linux: the same choices, written by the
 *  Mac and Linux writers (mac-writer-job.ts) behind the system's password prompt. */
async function writeUsbOnUnix(
  sender: WebContents,
  req: UsbWriteRequest,
): Promise<WriteStartResult> {
  const diskNumber = validDiskNumber(req.diskNumber);
  if (diskNumber === null) {
    return { started: false, error: { message: "Choose a USB drive first." } };
  }
  if (req.account.mode === "local" && !localUsername(req)) {
    return {
      started: false,
      error: { message: "Enter a Windows username on the Access screen first." },
    };
  }
  if (!existsSync(wimlibImagex)) {
    return {
      started: false,
      error: {
        message:
          "This copy of bootible is missing the tool that splits the Windows image, so nothing was written. Reinstall bootible and try again.",
        detail: wimlibImagex,
      },
    };
  }
  let cancel: () => Promise<unknown> = async () => {};
  const begun = jobs.begin({
    kind: "usb-write",
    label: "Writing the USB drive",
    cancel: () => cancel(),
    quitNote: WRITER_QUIT_NOTE,
    notify: true,
  });
  if (!begun.ok) return { started: false, error: { message: begun.reason } };
  const job = begun.job;
  const refuse = (error: WriteStartResult["error"]): WriteStartResult => {
    job.end("failed", error?.message);
    return { started: false, error };
  };

  const target = await confirmTarget({ number: diskNumber }, req.expect);
  if (!target.ok) return refuse(target.error);
  const label = `Writing the USB drive (${diskLabel(target.disk)})`;
  job.relabel(label);

  let plan: MediaPlan | null;
  try {
    plan = usbMediaPlan(req);
  } catch (error) {
    return refuse(explain("save-files", error));
  }
  if (!plan) {
    return refuse({
      message: "No device is selected. Go back, choose your device, then try again.",
    });
  }
  const iso = await isoSource(req);
  if (!iso) return refuse({ message: "Choose a Windows language first." });
  const disk = wholeDisk(diskNumber);
  if (!disk) {
    return refuse({
      message: "The USB drive was unplugged. Plug it back in and choose it again.",
    });
  }
  // Found now rather than after a download of several GB.
  const lacking = onLinux() ? missingTools(plan) : [];
  if (lacking.length > 0) {
    return refuse({
      message: `This computer is missing ${lacking.join(", ")}, so nothing was written. Install ${lacking.length > 1 ? "them" : "it"} and press Write again.`,
    });
  }

  try {
    const run = await runElevatedWriter({
      sender,
      writer: "windows-install",
      context: "usb-write",
      eraseFromPct: 50,
      mac: {
        ...disk,
        plan,
        windows: { iso, driver: { query: WIFI_DRIVER_QUERY }, wimlib: wimlibImagex, cabextract },
      },
      unix: onLinux() ? "linux" : "mac",
      job,
      kind: "usb-write",
      label,
      disk: { number: target.disk.number, name: target.disk.name, sizeGb: target.disk.sizeGb },
      cleanup: [],
    });
    cancel = run.cancel;
    registerWriteCancel(job, run.cancel);
  } catch (error) {
    return refuse(explain("usb-write", error));
  }
  return { started: true };
}

/** The ISO the Mac and Linux writers use: the one chosen, one kept from an earlier write,
 *  or Microsoft's, downloaded to where it is kept. */
async function isoSource(
  req: UsbWriteRequest,
): Promise<NonNullable<MacWriterJob["windows"]>["iso"] | null> {
  if (req.isoPath) return { path: req.isoPath };
  const option = ISO_CATALOG.find((c) => c.id === req.isoId);
  if (!option) return null;
  const ref = { kind: "windows-iso", isoId: option.id } as const;
  const kept = await findKept(downloadsDir(), ref);
  if (kept) return { path: kept.path };
  const choice = { rel: option.rel, ed: option.ed, lang: option.lang, arch: option.arch };
  const keepAt = keptPath(downloadsDir(), ref);
  if (!keepAt) return { choice };
  try {
    await mkdir(dirname(keepAt), { recursive: true });
    return { choice, keepAt };
  } catch {
    // No folder to keep it in: the writer downloads to a temporary folder.
    return { choice };
  }
}

// ── in-app USB writer: disks + ISO source ───────────────────────────────────

/** Run a PowerShell snippet and return stdout (non-elevated, no window). */
async function runPwsh(script: string, timeout = 30000): Promise<string> {
  const { stdout } = await execFileAsync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
    { encoding: "utf8", windowsHide: true, timeout },
  );
  return stdout;
}

/** One string that tells a disk from every other, built from `$d` (a Get-Disk
 *  row). Get-DiskIdentity in writer-common.ps1 builds the same string, and the
 *  writers compare the two just before they erase. */
const DISK_ID_PS = `"$($d.UniqueId)|$($d.SerialNumber)|$($d.FriendlyName)|$($d.Size)"`;

/** Removable USB disks with their drive letters + volume label, so the picker
 *  matches what the user sees in Explorer (listing needs no admin). THROWS when
 *  the disks can't be read: a failed scan must never look like "no drives". */
export async function listUsbDisks(): Promise<UsbDisk[]> {
  if (onMac() || onLinux()) {
    try {
      return await (onMac() ? listMacUsbDisks() : listLinuxUsbDisks());
    } catch (error) {
      const mapped = explain("disk-list", error);
      throw new Error(mapped.detail ? `${mapped.message} (${mapped.detail})` : mapped.message);
    }
  }
  const script = `Get-Disk | Where-Object BusType -eq 'USB' | ForEach-Object { $d = $_; $vols = Get-Partition -DiskNumber $d.Number -ErrorAction SilentlyContinue | Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter }; [pscustomobject]@{ Number = $d.Number; Model = $d.FriendlyName; Size = $d.Size; Id = ${DISK_ID_PS}; Letters = (($vols | ForEach-Object { "$($_.DriveLetter):" }) -join ' '); Label = (($vols | Where-Object { $_.FileSystemLabel } | Select-Object -First 1).FileSystemLabel) } } | ConvertTo-Json -Compress`;
  let out: string;
  try {
    out = (await runPwsh(script)).trim();
  } catch (error) {
    const mapped = explain("disk-list", error);
    throw new Error(mapped.detail ? `${mapped.message} (${mapped.detail})` : mapped.message);
  }
  if (!out) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(out);
  } catch {
    throw new Error(explain("disk-list", `Unreadable disk list: ${out.slice(0, 200)}`).message);
  }
  const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{
    Number: number;
    Model?: string;
    Size: number;
    Id?: string;
    Letters?: string;
    Label?: string;
  }>;
  return rows.map((r) => ({
    number: r.Number,
    name: (r.Model ?? "USB disk").trim(),
    sizeGb: Math.round((r.Size / 1024 ** 3) * 10) / 10,
    letters: r.Letters ?? "",
    label: r.Label ?? "",
    ...(r.Id ? { id: r.Id } : {}),
  }));
}
