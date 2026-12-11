import {
  getSelectedAppCommands,
  getSelectedGithubReleases,
  getSelectedMakerDownloads,
} from "./apps";
import { type BootibleConfig, secretValues } from "./bootible-config";
import { type WindowsBuildManifest, writeWindowsManifestPs } from "./build-manifest";
import { generateGithubReleaseInstall } from "./github-install";
import { generateMakerDownloadInstall } from "./maker-download";
import { onboard, POST_CONFIG_RESTORE_POINT } from "./onboard";
import type { Executor } from "./orchestrator";
import { generateNoQuickEdit, psStep } from "./ps-command";
import type { DeviceEntry } from "./registry";
import { generateCheckpointOrDefer } from "./restore-points";
import type { Exec } from "./secrets";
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

/**
 * Bake the full onboard run into a self-contained PowerShell script. Every
 * module emits command arrays, so we collect them at build time (on the
 * desktop) and emit them as plain PowerShell — the Ally runs this at first
 * logon with no Node/CLI dependency. This is the payload the autounattend's
 * FirstLogonCommand invokes.
 */
export function generateBootstrapScript(opts: BootstrapOptions): string {
  const commands: string[][] = [];
  const recordingExec: Exec = (cmd) => {
    commands.push(cmd);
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
  });

  const secrets = secretValues(opts.config);
  // The "configured" restore point is taken last, after the app installs: taken
  // mid-setup it raced the restore points Windows' updater and app installers
  // make, and System Restore got stuck on a real Ally.
  const postIdx = commands.findIndex((c) => {
    const line = c.join(" ");
    return line.includes("Checkpoint-Computer") && line.includes(POST_CONFIG_RESTORE_POINT);
  });
  const postCheckpoint = postIdx >= 0 ? commands.splice(postIdx, 1) : [];
  const steps = commands.map((cmd) => psStep(cmd, "Write-Bootible", secrets)).join("\n");
  // If System Restore is stuck, the point is made after the next restart.
  const finalCheckpoint = postCheckpoint.length
    ? generateCheckpointOrDefer(POST_CONFIG_RESTORE_POINT, "$BootibleRoot", "Write-Bootible")
    : "";
  // Windows rewrites HKCU\System\GameConfigStore with its defaults a few minutes
  // into the first sign-in (seen on an Ally: written 07:51, reset 07:55), so
  // those settings are written again once the app installs are done.
  const gameConfig = commands.filter(
    (c) => c[0] === "reg" && c[1] === "add" && /^HKCU\\System\\GameConfigStore/i.test(c[2] ?? ""),
  );
  const reapply = gameConfig.length
    ? `Write-Bootible 'writing the game settings again (Windows resets them during the first sign-in)'\n${gameConfig.map((c) => psStep(c, "Write-Bootible", secrets)).join("\n")}`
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
  const appBlock = [
    needsStoreUpdate ? generateAppInstallerUpdate("Write-Bootible") : "",
    generateTwoPassInstall(appInstalls, "$BootibleRoot", "Write-Bootible", "runonce"),
    generateGithubReleaseInstall(
      getSelectedGithubReleases(selectedAppSlugs),
      "$BootibleRoot",
      "Write-Bootible",
    ),
    generateMakerDownloadInstall(getSelectedMakerDownloads(selectedAppSlugs), "Write-Bootible"),
  ]
    .filter(Boolean)
    .join("\n\n");

  const manifestLine = opts.manifest
    ? `try { ${writeWindowsManifestPs({ schema: 1, os: "windows", ...opts.manifest, config: opts.config }, "$BootibleRoot")} } catch { Write-Bootible "  build.json failed: $_" }\n`
    : "";

  return `# bootible bootstrap — generated, self-contained plain PowerShell.
# No separate runtime or CLI required. Runs once at first logon via the
# autounattend FirstLogonCommand.
$ErrorActionPreference = 'Continue'
$BootibleRoot = "$env:SystemDrive\\bootible"
$BootibleLog = "$BootibleRoot\\bootstrap.log"
New-Item -ItemType Directory -Force -Path $BootibleRoot | Out-Null
function Write-Bootible($m) { "[$(Get-Date -Format o)] $m" | Tee-Object -FilePath $BootibleLog -Append }
${generateNoQuickEdit()}
${manifestLine}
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
else { Write-Bootible 'winget did not become available; app installs may fail' }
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

Write-Bootible 'bootible onboard starting'

${steps}

${appBlock}

${reapply}

${finalCheckpoint}

Write-Bootible 'bootible onboard complete'
'done' | Set-Content "$BootibleRoot\\status.txt"
"bootible configured $(Get-Date -Format o)" | Set-Content "$BootibleRoot\\receipt.txt"
${removeSelf}`;
}
