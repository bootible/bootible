import { type ChildProcess, execFile } from "node:child_process";
import type { HostInstallResult } from "@bootible/core";
import { explain } from "./errors";
import { jobs } from "./jobs";

/** winget's "already installed, nothing to upgrade" exit codes: both are fine. */
const ALREADY_INSTALLED = new Set([0x8a15002b, -1978335189]);

/** Run winget for one package without blocking the main process. `onChild` hands
 *  back the process so a cancel can stop it. */
function winget(
  id: string,
  onChild: (child: ChildProcess) => void,
): Promise<{ code: number; error?: unknown }> {
  return new Promise((resolve) => {
    const child = execFile(
      "winget",
      [
        "install",
        "--id",
        id,
        "--accept-source-agreements",
        "--accept-package-agreements",
        "--silent",
      ],
      { encoding: "utf8", timeout: 300000, windowsHide: true },
      (error) => {
        if (!error) return resolve({ code: 0 });
        resolve({ code: typeof error.code === "number" ? error.code : 1, error });
      },
    );
    onChild(child);
  });
}

/** Install the chosen streaming apps on THIS desktop (the host). Sunshine =
 *  server, Moonlight = client. winget, best-effort; returns per-app status. Runs
 *  as a job (so closing the window mid-install asks first) and never blocks the
 *  main process. */
export async function installHostStreaming(which: {
  sunshine?: boolean;
  moonlight?: boolean;
}): Promise<HostInstallResult> {
  const apps = [
    { id: "LizardByte.Sunshine", role: "Sunshine (server)", on: !!which.sunshine },
    {
      id: "MoonlightGameStreamingProject.Moonlight",
      role: "Moonlight (client)",
      on: !!which.moonlight,
    },
  ].filter((a) => a.on);
  if (apps.length === 0) return { ok: true, output: "Nothing was chosen for this PC." };

  let current: ChildProcess | undefined;
  let cancelled = false;
  const begun = jobs.begin({
    kind: "host-install",
    label: `Installing ${apps.map((a) => a.role.split(" ")[0]).join(" and ")} on this PC`,
    cancel: () => {
      cancelled = true;
      current?.kill();
    },
    quitNote: "Quitting stops the install. You can install it yourself later.",
  });
  if (!begun.ok) return { ok: false, output: begun.reason, error: { message: begun.reason } };
  const job = begun.job;

  const lines: string[] = [];
  let failure: HostInstallResult["error"];
  for (const [i, entry] of apps.entries()) {
    if (cancelled) {
      lines.push(`${entry.role}: not installed (cancelled)`);
      continue;
    }
    const r = await winget(entry.id, (child) => {
      current = child;
    });
    current = undefined;
    if (r.code === 0) {
      lines.push(`${entry.role}: installed`);
    } else if (ALREADY_INSTALLED.has(r.code)) {
      // winget exits non-zero when already installed; treat that as fine.
      lines.push(`${entry.role}: already installed`);
    } else if (cancelled) {
      lines.push(`${entry.role}: not installed (cancelled)`);
    } else {
      failure = explain("host-install", r.error);
      lines.push(`${entry.role}: not installed. ${failure.message}`);
    }
    job.progress(((i + 1) / apps.length) * 100);
  }
  const ok = !failure && !cancelled;
  job.end(cancelled ? "cancelled" : ok ? "done" : "failed");
  return { ok, output: lines.join("\n"), ...(failure ? { error: failure } : {}) };
}
