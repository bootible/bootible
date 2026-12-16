import { execFile } from "node:child_process";
import type { HostInstallResult, UserError } from "@bootible/core";
import { explain, type HostOs, hostOs, thisComputer } from "./errors";
import { jobs } from "./jobs";
import { InstallRefused, installMacApp, MOONLIGHT, SUNSHINE } from "./mac-apps";

/** winget's "already installed, nothing to upgrade" exit codes: both are fine. */
const ALREADY_INSTALLED = new Set([0x8a15002b, -1978335189]);

const FLATHUB = "https://dl.flathub.org/repo/flathub.flatpakrepo";

type StreamingApp = "Sunshine" | "Moonlight";
type Installer = (
  app: StreamingApp,
  signal: AbortSignal,
) => Promise<"installed" | "already-installed">;

function run(cmd: string, args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { encoding: "utf8", timeout: 300000, windowsHide: true, signal },
      (error, _stdout, stderr) =>
        error ? reject(Object.assign(error, { stderr })) : resolve(undefined),
    );
  });
}

const winget: Installer = async (app, signal) => {
  const id = app === "Sunshine" ? "LizardByte.Sunshine" : "MoonlightGameStreamingProject.Moonlight";
  try {
    await run(
      "winget",
      [
        "install",
        "--id",
        id,
        "--accept-source-agreements",
        "--accept-package-agreements",
        "--silent",
      ],
      signal,
    );
    return "installed";
  } catch (error) {
    // winget exits non-zero when already installed; treat that as fine.
    if (ALREADY_INSTALLED.has((error as { code?: number }).code ?? 0)) return "already-installed";
    throw error;
  }
};

const macApp: Installer = (app, signal) =>
  installMacApp(app === "Sunshine" ? SUNSHINE : MOONLIGHT, signal);

/** Moonlight for this user, from Flathub. Sunshine's makers ask for the package
 *  made for each distribution, so bootible doesn't pick one. */
const flatpak: Installer = async (app, signal) => {
  if (app === "Sunshine") {
    throw new InstallRefused(
      "Sunshine needs the package made for your Linux distribution. Install it from your software centre or Sunshine's website.",
    );
  }
  try {
    await run("flatpak", ["remote-add", "--user", "--if-not-exists", "flathub", FLATHUB], signal);
    await run(
      "flatpak",
      ["install", "--user", "--noninteractive", "flathub", "com.moonlight_stream.Moonlight"],
      signal,
    );
  } catch (error) {
    if ((error as { code?: unknown }).code !== "ENOENT") throw error;
    throw new InstallRefused(
      "Flatpak isn't on this computer. Install Moonlight from your software centre instead.",
    );
  }
  return "installed";
};

/** Sunshine can't stream from a Mac until this is done. A copy already open when
 *  screen recording is allowed goes on without it, and it has no window to say so. */
const SUNSHINE_ON_A_MAC: HostInstallResult["next"] = {
  steps: [
    "Open Sunshine from Applications and allow what macOS asks for, including screen recording.",
    "Choose Quit & Reopen if macOS offers it. If it doesn't, quit Sunshine in Activity Monitor, then open it again.",
    "Open Sunshine's setup page. Your browser warns about the connection because Sunshine makes its own certificate on this Mac, so continue past it. Then choose a username and password.",
    "In Moonlight on your device, choose this Mac. Moonlight shows a PIN: enter it on the setup page.",
  ],
  page: { label: "Open Sunshine's setup page", url: "https://localhost:47990" },
};

const INSTALLERS: Record<HostOs, Installer> = { windows: winget, mac: macApp, linux: flatpak };

/** Install the chosen streaming apps on THIS computer (the host), the way its
 *  own system installs apps. Sunshine = server, Moonlight = client. Best-effort;
 *  returns per-app status. Runs as a job (so closing the window mid-install asks
 *  first) and never blocks the main process. */
export async function installHostStreaming(
  which: { sunshine?: boolean; moonlight?: boolean },
  os: HostOs = hostOs(),
  install: Installer = INSTALLERS[os],
): Promise<HostInstallResult> {
  const here = thisComputer(os);
  const apps: StreamingApp[] = [];
  if (which.sunshine) apps.push("Sunshine");
  if (which.moonlight) apps.push("Moonlight");
  if (apps.length === 0) return { ok: true, output: `Nothing was chosen for ${here}.` };

  const stop = new AbortController();
  const begun = jobs.begin({
    kind: "host-install",
    label: `Installing ${apps.join(" and ")} on ${here}`,
    cancel: () => stop.abort(),
    quitNote: "Quitting stops the install. You can install it yourself later.",
  });
  if (!begun.ok) return { ok: false, output: begun.reason, error: { message: begun.reason } };
  const job = begun.job;

  const lines: string[] = [];
  let failure: UserError | undefined;
  let next: HostInstallResult["next"];
  for (const [i, app] of apps.entries()) {
    const name = `${app} (${app === "Sunshine" ? "server" : "client"})`;
    try {
      stop.signal.throwIfAborted();
      const outcome = await install(app, stop.signal);
      if (os === "mac" && app === "Sunshine" && outcome === "installed") next = SUNSHINE_ON_A_MAC;
      lines.push(`${name}: ${outcome === "installed" ? "installed" : "already installed"}`);
    } catch (error) {
      if (stop.signal.aborted) {
        lines.push(`${name}: not installed (cancelled)`);
      } else {
        failure =
          error instanceof InstallRefused
            ? { message: error.message }
            : explain("host-install", error, os);
        lines.push(`${name}: not installed. ${failure.message}`);
      }
    }
    job.progress(((i + 1) / apps.length) * 100);
  }
  const cancelled = stop.signal.aborted;
  const ok = !failure && !cancelled;
  job.end(cancelled ? "cancelled" : ok ? "done" : "failed");
  return {
    ok,
    output: lines.join("\n"),
    ...(next ? { next } : {}),
    ...(failure ? { error: failure } : {}),
  };
}
