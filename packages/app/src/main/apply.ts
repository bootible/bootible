import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type ApplyDeviceResult,
  type ApplyProgress,
  type BuildChoice,
  buildBootstrap,
  buildConfig,
  buildSettings,
  CHANNELS,
  type DeviceEntry,
  type DeviceProfile,
  resolveModules,
  type SaveResult,
  serializeConfig,
  type UsbBuildRequest,
} from "@bootible/core";
import { app, type BrowserWindow, dialog, type WebContents } from "electron";
import { type ApplyMonitor, buildApplyRunner, createApplyMonitor } from "./apply-monitor";
import { explain } from "./errors";
import { jobs } from "./jobs";
import { loadDeviceEntry, profileFor, targetDevice } from "./registry";
import { buildLauncherCommand } from "./writer-monitor";

/**
 * Method B — serialize the chosen config and let the user save it (a save
 * dialog). Builds the SAME config the USB and run-on-device paths build (same
 * modules + settings) so every approach ends with the device set identically.
 * Returns the written path, or null if cancelled.
 */
export async function exportConfig(
  win: BrowserWindow,
  req: BuildChoice,
): Promise<SaveResult | null> {
  const modules = resolveModules(req);
  const config = buildConfig({
    device: targetDevice()?.id ?? "rog-ally",
    modules: modules.length ? modules : undefined,
    settings: buildSettings(req),
  });

  const result = await dialog.showSaveDialog(win, {
    title: "Export bootible config",
    defaultPath: "config.yml",
    filters: [{ name: "YAML", extensions: ["yml", "yaml"] }],
  });
  if (result.canceled || !result.filePath) return null;

  try {
    writeFileSync(result.filePath, serializeConfig(config), "utf8");
  } catch (error) {
    return { ok: false, error: explain("save-files", error) };
  }
  return { ok: true, path: result.filePath };
}

/** One setup on this device at a time: a second would race the first. */
let applying = false;

const POLL_MS = 500;
/** After the launcher exits, give the last lines time to land in the log. */
const SETTLE_MS = 750;

/** Send one progress event to the renderer, if its window is still there. */
function sendApply(sender: WebContents, event: ApplyProgress): void {
  if (!sender.isDestroyed()) sender.send(CHANNELS.deviceApplyProgress, event);
}

/** "2026-12-13T09-41-07": a log file name that sorts by time. */
const stamp = (): string => new Date().toISOString().slice(0, 19).replace(/:/g, "-");

/**
 * Method C — apply the config live on THIS device. Hard-blocked unless the
 * machine matches a device whitelist, then confirmed, then run as an elevated
 * bootstrap (restore points + modules). Never touches a machine that isn't a
 * recognised handheld.
 *
 * The run is hidden: no console window. Windows asks for permission once (its
 * prompt is on the secure desktop and is never hidden), then the setup runs in
 * a hidden elevated PowerShell. Its steps and output reach the renderer as
 * device:apply-progress events, read from the log file the runner writes (see
 * apply-monitor.ts). Resolves when the run ends; the log file is kept.
 */
export async function applyDevice(
  win: BrowserWindow,
  req: UsbBuildRequest,
): Promise<ApplyDeviceResult> {
  const device = loadDeviceEntry();
  const profile = profileFor(device);
  if (!device || !profile) return { status: "blocked" };
  if (applying) {
    return {
      status: "busy",
      message: "A setup is already running on this device. Wait for it to finish.",
    };
  }

  const confirm = await dialog.showMessageBox(win, {
    type: "warning",
    buttons: ["Cancel", "Apply now"],
    defaultId: 0,
    cancelId: 0,
    title: "Apply bootible config",
    message: `Reconfigure this ${device.name}?`,
    detail:
      "bootible will take a 'Fresh Windows' restore point, then apply the selected modules (power, registry tweaks, services, app installs), then a 'configured' restore point. Windows asks for permission once; the progress shows in bootible.",
  });
  if (confirm.response !== 1 || applying) return { status: "cancelled" };
  applying = true;
  try {
    return await run(win.webContents, req, device, profile);
  } finally {
    applying = false;
  }
}

async function run(
  sender: WebContents,
  req: UsbBuildRequest,
  device: DeviceEntry,
  profile: DeviceProfile,
): Promise<ApplyDeviceResult> {
  // Same base+modifier resolution as the USB path, so every approach ends with
  // the device set identically.
  const modules = resolveModules(req);
  const config = buildConfig({
    device: device.id,
    modules: modules.length ? modules : undefined,
    settings: buildSettings(req),
  });
  const { script, steps } = buildBootstrap({
    device,
    config,
    executorFactory: profile.executor,
    manifest: { path: "apply" },
  });

  const id = randomBytes(6).toString("hex");
  const dir = join(app.getPath("temp"), "bootible-apply");
  const bootstrapPath = join(dir, `bootstrap-${id}.ps1`);
  const runnerPath = join(dir, `runner-${id}.ps1`);
  // Kept after the run, for support. Not Temp: a cleanup there would take it.
  const logPath = join(app.getPath("logs"), `apply-${stamp()}-${id}.log`);
  try {
    await mkdir(dir, { recursive: true });
    await mkdir(dirname(logPath), { recursive: true });
    // BOM so Windows PowerShell 5.1 reads them as UTF-8 (names and paths can be
    // non-ASCII).
    await writeFile(bootstrapPath, `\uFEFF${script}`, "utf8");
    await writeFile(runnerPath, `\uFEFF${buildApplyRunner({ bootstrapPath, logPath })}`, "utf8");
    await writeFile(logPath, "");
  } catch (error) {
    const why = explain("save-files", error);
    return { status: "failed", message: why.message, detail: why.detail };
  }

  sendApply(sender, { type: "plan", steps, logPath });
  const begun = jobs.begin({
    kind: "device-apply",
    label: `Setting up this ${device.name}`,
    quitNote: "The setup carries on without bootible; its log is kept.",
    notify: true,
  });
  // Only disk jobs are ever refused, so this always holds a job.
  const job = begun.ok ? begun.job : undefined;

  const monitor = createApplyMonitor({ emit: (event) => sendApply(sender, event), logPath });
  const result = await watch(runnerPath, logPath, monitor);
  sendApply(sender, { type: "end" });
  job?.end(result.status === "done" ? "done" : "failed", result.message);
  // The setup holds the choices it applied (a Sunshine password among them).
  for (const file of [runnerPath, bootstrapPath]) void rm(file, { force: true }).catch(() => {});
  return result;
}

/** Start the hidden launcher and read the log as it grows, until it exits. */
function watch(
  runnerPath: string,
  logPath: string,
  monitor: ApplyMonitor,
): Promise<ApplyDeviceResult> {
  return new Promise((resolve) => {
    let offset = 0;
    let reading = false;
    const poll = async (): Promise<void> => {
      if (reading) return;
      reading = true;
      try {
        const content = await readFile(logPath, "utf8");
        if (content.length > offset) {
          const fresh = content.slice(offset);
          offset = content.length;
          monitor.feed(fresh);
        }
      } catch {
        // The file is briefly locked while the runner appends; read it next time.
      } finally {
        reading = false;
      }
    };
    const timer = setInterval(() => void poll(), POLL_MS);

    let stderr = "";
    let done = false;
    const finish = (code: number | null, extra = ""): void => {
      if (done) return;
      done = true;
      setTimeout(() => {
        clearInterval(timer);
        void poll().then(() => resolve(monitor.finish(code, stderr + extra)));
      }, SETTLE_MS);
    };
    // No window: the launcher is hidden, and it starts the elevated setup hidden.
    const child = spawn(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", buildLauncherCommand(runnerPath)],
      { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
    );
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 8000) stderr += chunk.toString("utf8");
    });
    child.once("error", (error) => finish(null, error.message));
    child.once("exit", (code) => finish(code));
  });
}
