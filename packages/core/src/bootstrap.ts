import { generateStepReporting, psSettledStep, psStepBlock } from "./apply-progress";
import {
  getSelectedAppCommands,
  getSelectedGithubReleases,
  getSelectedMakerDownloads,
} from "./apps";
import { type BootibleConfig, secretValues } from "./bootible-config";
import { type WindowsBuildManifest, writeWindowsManifestPs } from "./build-manifest";
import { generateGithubReleaseInstall } from "./github-install";
import { generateMakerDownloadInstall } from "./maker-download";
import type { StepEvent } from "./modules";
import { onboard, POST_CONFIG_RESTORE_POINT } from "./onboard";
import type { Executor } from "./orchestrator";
import { generateNoQuickEdit, psQuote, psStep } from "./ps-command";
import type { DeviceEntry } from "./registry";
import { generateCheckpointOrDefer } from "./restore-points";
import type { Exec } from "./secrets";
import { generateStreamingServerChoice } from "./streaming-server";
import {
  generateAppInstallerUpdate,
  generateTwoPassInstall,
  generateWingetSourceRepair,
} from "./winget";

export interface BootstrapOptions {
  device: DeviceEntry;
  config: BootibleConfig;
  /** Builds the platform executor around a runner — e.g. allyExecutor. */
  executorFactory: (exec: Exec) => Executor;
  /** How this build was made; saved as C:\bootible\build.json so the app can
   *  verify the device against it later. */
  manifest?: Omit<WindowsBuildManifest, "schema" | "os" | "config">;
}

/** One step of the setup, as the app lists it while the script runs. */
export interface BootstrapStep {
  id: string;
  label: string;
}

export interface Bootstrap {
  script: string;
  /** The steps the script reports, in the order it runs them. */
  steps: BootstrapStep[];
}

/** What the onboard run did at build time, in order: a command, or a module
 *  starting or settling (StepEvent from the executor). */
type Recorded = { cmd: string[] } | { event: StepEvent };

const PREPARE: BootstrapStep = { id: "prepare", label: "Get ready" };
const RESTORE_BEFORE: BootstrapStep = {
  id: "restore-before",
  label: "Restore point before changes",
};
const APPS: BootstrapStep = { id: "apps", label: "Install your apps" };
const GAME_SETTINGS: BootstrapStep = { id: "game-settings", label: "Game settings, again" };
const RESTORE_AFTER: BootstrapStep = { id: "restore-after", label: "Restore point after changes" };

/** Bake the full onboard run into a self-contained PowerShell script (see
 *  buildBootstrap). */
export function generateBootstrapScript(opts: BootstrapOptions): string {
  return buildBootstrap(opts).script;
}

/**
 * Bake the full onboard run into a self-contained PowerShell script. Every
 * module emits command arrays, so we collect them at build time (on the
 * desktop) and emit them as plain PowerShell — the Ally runs this at first
 * logon with no Node/CLI dependency. This is the payload the autounattend's
 * FirstLogonCommand invokes, and what "Run on device" runs on this Windows.
 *
 * The script is cut into steps (getting ready, the first restore point, each
 * module, the apps, the last restore point). Run by the app, it reports each one
 * as a progress line (apply-progress.ts); at first sign-in it prints none.
 */
export function buildBootstrap(opts: BootstrapOptions): Bootstrap {
  const recorded: Recorded[] = [];
  const recordingExec: Exec = (cmd) => {
    recorded.push({ cmd });
    return "";
  };

  // The user-picked apps run through the de-elevating two-pass installer (user
  // -scope installers reject an admin context), so drop "apps" from the inline
  // onboard run and install them separately at the end.
  const hasApps = !!opts.config.modules?.includes("apps");
  const onboardConfig = hasApps
    ? { ...opts.config, modules: opts.config.modules?.filter((m) => m !== "apps") }
    : opts.config;

  onboard({
    device: opts.device,
    config: onboardConfig,
    executor: opts.executorFactory(recordingExec),
    exec: recordingExec,
    onStep: (event) => recorded.push({ event }),
  });

  const secrets = secretValues(opts.config);
  // The "configured" restore point is taken last, after the app installs: taken
  // mid-setup it raced the restore points Windows' updater and app installers
  // make, and System Restore got stuck on a real Ally.
  const postIdx = recorded.findIndex((r) => {
    if (!("cmd" in r)) return false;
    const line = r.cmd.join(" ");
    return line.includes("Checkpoint-Computer") && line.includes(POST_CONFIG_RESTORE_POINT);
  });
  const postCheckpoint = postIdx >= 0 ? recorded.splice(postIdx, 1) : [];
  const commands = recorded.flatMap((r) => ("cmd" in r ? [r.cmd] : []));
  const run = (cmd: string[]): string =>
    psStep(cmd, "Write-Bootible", secrets, false, "Write-BootibleProblem");
  const { body: steps, steps: onboardSteps } = stepScript(recorded, run);
  // If System Restore is stuck, the point is made after the next restart.
  const finalCheckpoint = postCheckpoint.length
    ? psStepBlock(
        RESTORE_AFTER.id,
        RESTORE_AFTER.label,
        generateCheckpointOrDefer(POST_CONFIG_RESTORE_POINT, "$BootibleRoot", "Write-Bootible"),
      )
    : "";
  // Windows rewrites HKCU\System\GameConfigStore with its defaults a few minutes
  // into the first sign-in (seen on an Ally: written 07:51, reset 07:55), so
  // those settings are written again once the app installs are done.
  const gameConfig = commands.filter(
    (c) => c[0] === "reg" && c[1] === "add" && /^HKCU\\System\\GameConfigStore/i.test(c[2] ?? ""),
  );
  const reapply = gameConfig.length
    ? psStepBlock(
        GAME_SETTINGS.id,
        GAME_SETTINGS.label,
        `Write-Bootible 'writing the game settings again (Windows resets them during the first sign-in)'\n${gameConfig.map(run).join("\n")}`,
      )
    : "";
  // This script holds the secrets it used (the Sunshine password), so it removes
  // itself once it has run; config.yml and build.json are saved without them.
  const removeSelf = secrets.length
    ? "Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue\n"
    : "";

  const selectedAppSlugs = hasApps
    ? ((opts.config.settings?.selected_apps as string[] | undefined) ?? [])
    : [];
  const appInstalls = getSelectedAppCommands(selectedAppSlugs);
  const needsStoreUpdate = appInstalls.some((c) => c.includes("msstore"));
  const appInstall = [
    needsStoreUpdate ? generateAppInstallerUpdate("Write-Bootible") : "",
    generateTwoPassInstall(appInstalls, "$BootibleRoot", "Write-Bootible", "runonce"),
    generateGithubReleaseInstall(
      getSelectedGithubReleases(selectedAppSlugs),
      "$BootibleRoot",
      "Write-Bootible",
    ),
    generateMakerDownloadInstall(getSelectedMakerDownloads(selectedAppSlugs), "Write-Bootible"),
    generateStreamingServerChoice(opts.config, "Write-Bootible"),
  ]
    .filter(Boolean)
    .join("\n\n");
  // An app that refused an elevated install is put off to the next sign-in
  // ($bootRetry, winget.ts): that is not a failure, so the step says so instead.
  const appBlock = appInstall
    ? psStepBlock(
        APPS.id,
        APPS.label,
        `$bootRetry = @()\n${appInstall}\n$appsNote = if ($bootRetry.Count -gt 0) { 'These install the next time you sign in: ' + (@($bootRetry | ForEach-Object { $_[1] }) -join ', ') } else { '' }`,
        "$appsNote",
      )
    : "";

  const manifestLine = opts.manifest
    ? `try { ${writeWindowsManifestPs({ schema: 1, os: "windows", ...opts.manifest, config: opts.config }, "$BootibleRoot")} } catch { Write-Bootible "  build.json failed: $_" }\n`
    : "";

  const script = `# bootible bootstrap — generated, self-contained plain PowerShell.
# No separate runtime or CLI required. Runs once at first logon via the
# autounattend FirstLogonCommand.
$ErrorActionPreference = 'Continue'
$BootibleRoot = "$env:SystemDrive\\bootible"
$BootibleLog = "$BootibleRoot\\bootstrap.log"
New-Item -ItemType Directory -Force -Path $BootibleRoot | Out-Null
function Write-Bootible($m) { $script:BootibleLastLine = "$m"; "[$(Get-Date -Format o)] $m" | Tee-Object -FilePath $BootibleLog -Append }
${generateStepReporting()}
${generateNoQuickEdit()}
${manifestLine}
Start-BootibleStep ${psQuote(PREPARE.id)} ${psQuote(PREPARE.label)}
# winget's WindowsApps PATH alias isn't ready at first logon and the App
# Installer package can take a minute to register, so add its folder to PATH and
# wait for it before the module commands run. Without this every install fails
# with "'winget' is not recognized".
$env:PATH = "$env:LOCALAPPDATA\\Microsoft\\WindowsApps;$env:PATH"
$wingetExe = $null
foreach ($i in 1..24) {
  $c = Get-Command winget.exe -ErrorAction SilentlyContinue
  if ($c) { $wingetExe = $c.Source; break }
  Start-Sleep -Seconds 5
}
if ($wingetExe) { Set-Alias -Name winget -Value $wingetExe -Scope Global; Write-Bootible "winget ready: $wingetExe" }
else { Write-BootibleProblem 'winget did not become available; app installs may fail' }
${generateWingetSourceRepair("Write-Bootible")}

# Discovery: mark status and start the LAN beacon (if staged) so the desktop can
# find this device while it configures. The beacon reads $BootibleRoot\\status.txt.
'configuring' | Set-Content "$BootibleRoot\\status.txt"
if (Test-Path "$BootibleRoot\\beacon.ps1") {
  try {
    $beaconArgs = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \`"$BootibleRoot\\beacon.ps1\`""
    $beaconAction = New-ScheduledTaskAction -Execute 'powershell' -Argument $beaconArgs
    $beaconTrigger = New-ScheduledTaskTrigger -AtLogOn
    Register-ScheduledTask -TaskName 'BootibleBeacon' -Force -RunLevel Highest -Action $beaconAction -Trigger $beaconTrigger | Out-Null
    Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',"$BootibleRoot\\beacon.ps1"
    Write-Bootible 'beacon started'
  } catch { Write-Bootible "  beacon failed: $_" }
}
Complete-BootibleStep ${psQuote(PREPARE.id)} ${psQuote(PREPARE.label)}

Write-Bootible 'bootible onboard starting'

${steps}

${appBlock}

${reapply}

${finalCheckpoint}

Write-Bootible 'bootible onboard complete'
'done' | Set-Content "$BootibleRoot\\status.txt"
"bootible configured $(Get-Date -Format o)" | Set-Content "$BootibleRoot\\receipt.txt"
Write-BootibleEnd 'done'
${removeSelf}`;

  return {
    script,
    steps: [
      PREPARE,
      ...onboardSteps,
      ...(appBlock ? [APPS] : []),
      ...(reapply ? [GAME_SETTINGS] : []),
      ...(finalCheckpoint ? [RESTORE_AFTER] : []),
    ],
  };
}

/**
 * The onboard run as PowerShell, cut into steps: the commands before the first
 * module are the first restore point; each module is its own step, from its
 * "running" event to the event that settles it. A module skipped or failed while
 * the script was built ran no commands, so it is reported as it settled.
 */
function stepScript(
  recorded: Recorded[],
  run: (cmd: string[]) => string,
): { body: string; steps: BootstrapStep[] } {
  const parts: string[] = [];
  const steps: BootstrapStep[] = [];
  let open: { step: BootstrapStep; lines: string[] } | null = null;
  let loose: string[] = [];
  const flushLoose = (): void => {
    if (loose.length === 0) return;
    if (steps.length === 0) {
      // Commands before any module: turning System Restore on, the first point.
      steps.push(RESTORE_BEFORE);
      parts.push(psStepBlock(RESTORE_BEFORE.id, RESTORE_BEFORE.label, loose.join("\n")));
    } else {
      parts.push(loose.join("\n"));
    }
    loose = [];
  };
  for (const r of recorded) {
    if ("cmd" in r) {
      (open ? open.lines : loose).push(run(r.cmd));
      continue;
    }
    const { event } = r;
    const step = { id: `module:${event.moduleId}`, label: event.name };
    if (event.status === "running") {
      flushLoose();
      open = { step, lines: [] };
      continue;
    }
    steps.push(step);
    if (event.status === "applied") {
      parts.push(psStepBlock(step.id, step.label, (open?.lines ?? []).join("\n")));
    } else {
      const settled = event.status === "failed" ? "failed" : "skipped";
      parts.push(
        [...(open?.lines ?? []), psSettledStep(step.id, step.label, settled, event.detail)].join(
          "\n",
        ),
      );
    }
    open = null;
  }
  flushLoose();
  return { body: parts.join("\n"), steps };
}
