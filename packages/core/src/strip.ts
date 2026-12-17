// The "Full ROG, stripped" payload. NOT a clean-install path: the user restores
// the genuine factory image (ASUS Cloud Recovery), then runs this once. It
// applies bootible's floor (power, display, windows-defaults incl. Copilot
// removal + Recall off, service trim) and a CONSERVATIVE debloat of the factory
// bloat, while explicitly keeping the ROG essentials.
//
// First run also writes a full inventory of every installed app, so the real
// restored device tells us its exact package names and we tighten the list from
// fact (same approach that nailed Copilot/Recall over SSH).

import { allyCatalog } from "./ally-modules";
import {
  getSelectedAppCommands,
  getSelectedGithubReleases,
  getSelectedMakerDownloads,
  getSelectedWebApps,
} from "./apps";
import { UNIVERSAL_FLOOR } from "./bases";
import { BEACON_PORT } from "./beacon";
import { type BootibleConfig, secretValues } from "./bootible-config";
import { writeWindowsManifestPs } from "./build-manifest";
import {
  WINDOWS_REMOVE_AFTER_USE,
  WINDOWS_REMOVE_FROM_DOWNLOAD,
  WINDOWS_REMOVE_PASSWORD,
  windowsCarriedPrompt,
} from "./carried-password";
import { catalogApp } from "./catalog";
import { generateGithubReleaseInstall } from "./github-install";
import { generateMakerDownloadInstall } from "./maker-download";
import type { ApplyContext } from "./orchestrator";
import { describeWindowsPlan, planLines } from "./plan-description";
import { generateNoQuickEdit, psQuote, psStep } from "./ps-command";
import { KEEP_GUARD, resolveRemovals } from "./removals";
import { generateCheckpoint } from "./restore-points";
import type { Exec } from "./secrets";
import {
  githubUser,
  madeOnLine,
  NOTHING_CHANGED,
  NOTHING_YET,
  PRESS_A,
  PRESS_ANY,
  PRESS_ANY_OR_BUTTON,
  PRESS_Y,
  type StandaloneOptions,
  windowsDeviceCheck,
  wrongDevice,
} from "./standalone";
import { normalizeStaticIp, type StaticIp } from "./static-ip";
import { generateStreamingServerChoice } from "./streaming-server";
import { generateWindowsWebApps } from "./web-app";
import { getWindowsDefaultsCommands, resetAtFirstSignIn, WRITTEN_AGAIN } from "./windows-defaults";
import {
  generateAppInstallerUpdate,
  generateTwoPassInstall,
  generateWingetSourceRepair,
} from "./winget";

export type { RemovalEntry } from "./removals";
export { KEEP_GUARD, REMOVAL_CATALOG, resolveRemovals } from "./removals";

function psArray(items: string[]): string {
  return `@(${items.map(psQuote).join(", ")})`;
}

/** The modules the strip kit runs: the config's own, or the universal floor
 *  when it names none (the standalone manual strip). Verify uses this too. */
export function stripModuleIds(config: BootibleConfig): string[] {
  return config.modules?.length ? config.modules : [...UNIVERSAL_FLOOR];
}

/** Build the module command set the same way the install bootstrap does, so the
 *  strip stays in sync with the app. Runs the config's selected modules (floor +
 *  the user's app-picker apps, SSH, EmuDeck, …) in CATALOG order so dependencies
 *  hold (e.g. sunshine before sunshine-creds). With no modules in the config it
 *  defaults to the universal floor — the standalone manual-strip behaviour. */
function moduleLines(
  config: BootibleConfig,
  pick: (id: string) => boolean = () => true,
  waitNote: (cmd: string[]) => string | undefined = () => undefined,
  wingetResults = false,
): string {
  const ids = new Set(stripModuleIds(config).filter(pick));
  const commands: string[][] = [];
  const rec: Exec = (cmd) => {
    commands.push(cmd);
    return "";
  };
  const device: ApplyContext["device"] = {
    id: "rog-ally",
    name: "ROG Ally",
    provisioning_models: ["on-device"],
  };
  // "apps" runs through the two-pass installer; wallpaper/lockscreen bake a
  // build-time path — the strip stages images into ~/Pictures at runtime instead.
  const handledSeparately = new Set(["apps", "wallpaper", "lockscreen"]);
  for (const mod of allyCatalog) {
    if (ids.has(mod.id) && !handledSeparately.has(mod.id)) mod.apply({ device, config }, rec);
  }
  const secrets = secretValues(config);
  return commands
    .map((cmd) => {
      const note = waitNote(cmd);
      const step = psStep(cmd, "Write-Strip", secrets, wingetResults);
      return note ? `Write-Strip ${psQuote(note)}\n${step}` : step;
    })
    .join("\n");
}

/**
 * Let Sunshine's web page work when it is opened by this device's name or
 * address. Sunshine takes changes only from a page opened as localhost, and
 * pairing is done from another device: on a real Ally the PIN was refused with
 * "CSRF Protection Error" until the device's own address was allowed. Origins
 * already in the file are kept. The new name is added too, since a rename only
 * takes effect at the next restart.
 */
function sunshineOrigins(config: BootibleConfig): string {
  if (!stripModuleIds(config).includes("sunshine")) return "";
  const settings = config.settings ?? {};
  const fixed = [
    settings.computer_name as string | undefined,
    normalizeStaticIp(settings.static_ip as Partial<StaticIp> | undefined)?.ip,
  ].filter((v): v is string => !!v);
  const names = ["$env:COMPUTERNAME", ...fixed.map(psQuote)].join(", ");
  return `# Sunshine's web page takes changes only when opened as localhost. Pairing is
# done from another device, by this one's name or address, so allow those too.
$bootSunConf = 'C:\\Program Files\\Sunshine\\config\\sunshine.conf'
if (Test-Path 'C:\\Program Files\\Sunshine\\sunshine.exe') {
  try {
    $bootSunOld = @(Get-Content -LiteralPath $bootSunConf -ErrorAction SilentlyContinue)
    $bootSunKey = '^\\s*csrf_allowed_origins\\s*='
    $bootSunOrigins = @($bootSunOld | Where-Object { $_ -match $bootSunKey } | ForEach-Object { ($_ -replace '^[^=]*=', '') -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $bootSunOrigins += @(${names}) | ForEach-Object { 'https://' + $_.ToLower() }
    $bootSunOrigins += @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.PrefixOrigin -ne 'WellKnown' } | ForEach-Object { 'https://' + $_.IPAddress })
    $bootSunOrigins = @($bootSunOrigins | Select-Object -Unique)
    $bootSunNew = @($bootSunOld | Where-Object { $_ -notmatch $bootSunKey }) + ('csrf_allowed_origins = ' + ($bootSunOrigins -join ','))
    New-Item -ItemType Directory -Force -Path (Split-Path $bootSunConf) | Out-Null
    [IO.File]::WriteAllLines($bootSunConf, [string[]]$bootSunNew, (New-Object Text.UTF8Encoding $false))
    Restart-Service SunshineService -ErrorAction SilentlyContinue
    Write-Strip "Sunshine's web page allowed from: $($bootSunOrigins -join ', ')"
  } catch { Write-Strip "  couldn't set the addresses Sunshine's web page is allowed from: $_" }
} else { Write-Strip "Sunshine's allowed addresses skipped: Sunshine is not installed" }`;
}

/** The game settings, written a second time once everything else is done: an Ally
 *  set up from the factory image ended with Windows' own value back. */
function gameSettingsAgain(config: BootibleConfig): string {
  if (!stripModuleIds(config).includes("windows-defaults")) return "";
  const writes = getWindowsDefaultsCommands().filter(resetAtFirstSignIn);
  const steps = writes.map((cmd) => psStep(cmd, "Write-Strip", []));
  return `Write-Strip ${psQuote(WRITTEN_AGAIN)}\n${steps.join("\n")}\n\n`;
}

/** Said before a step that can sit silent for minutes, so the window does not
 *  look stuck. Seen on a real Ally: turning Recall off took 2 min 40 s. */
function slowStepNote(cmd: string[]): string | undefined {
  return cmd.some((part) => part.includes("-FeatureName Recall"))
    ? "Turning Recall off. This can take a few minutes..."
    : undefined;
}

/** A double-tappable launcher for the strip script. `.bat` RUNS on double-click
 *  (touch-friendly) — unlike a `.ps1`, which Windows opens in an editor. It just
 *  invokes strip-rog.ps1 sitting next to it, which then self-elevates (one UAC
 *  prompt). Ship this beside strip-rog.ps1 on the USB. */
export function generateStripLauncher(): string {
  return [
    "@echo off",
    "REM bootible -- double-tap to strip a factory-restored ROG Ally.",
    "REM (1) the strip runs ELEVATED (one UAC prompt). (2) any user-scope app",
    "REM installs (Spotify, GeForce NOW, ...) then finish in THIS non-elevated",
    "REM session -- no staging, no reboot. Tip: double-tap it; don't launch it",
    "REM from an already-elevated prompt, or the user-scope step would be admin too.",
    'del "%SystemDrive%\\bootible\\user-installs.ps1" 2>nul',
    'del "%SystemDrive%\\bootible\\strip.done" 2>nul',
    'del "%SystemDrive%\\bootible\\restart-needed.txt" 2>nul',
    'set "PS=%~dp0bootible.ps1"',
    `if not exist "%PS%" for /f "delims=" %%f in ('dir /b /a-d "%~dp0bootible*.ps1" 2^>nul ^| findstr /v /b /c:"._"') do set "PS=%~dp0%%f"`,
    "echo Running the strip in an elevated window -- watch that window. Leave THIS window open.",
    // No -Wait: Start-Process -Verb RunAs -Wait can return immediately across the UAC
    // boundary, so we launch, then POLL for the strip.done marker the strip writes when
    // it finishes — otherwise 'if exist user-installs.ps1' races the strip and the
    // user-scope installs get skipped (they don't exist yet at launch time).
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',\\"%PS%\\",'-FromLauncher'"`,
    "echo.",
    "echo Waiting for the strip to finish (this can take a while)...",
    "set /a _bt=0",
    ":bootible_wait",
    'if exist "%SystemDrive%\\bootible\\strip.done" goto bootible_ready',
    "set /a _bt+=1",
    "if %_bt% GEQ 900 goto bootible_ready",
    "timeout /t 5 >nul",
    "goto bootible_wait",
    ":bootible_ready",
    'if exist "%SystemDrive%\\bootible\\user-installs.ps1" (',
    "  echo.",
    "  echo Finishing user-scope app installs in this session ^(no reboot needed^)...",
    '  powershell -NoProfile -ExecutionPolicy Bypass -File "%SystemDrive%\\bootible\\user-installs.ps1"',
    ")",
    'if exist "%SystemDrive%\\bootible\\restart-needed.txt" (',
    "  echo.",
    "  echo bootible prep complete. RESTART the device to finish -- it gets its new name then.",
    "  pause",
    "  goto :eof",
    ")",
    "echo.",
    "echo bootible prep complete -- closing...",
    "timeout /t 6 >nul",
    "",
  ].join("\r\n");
}

/** The restore-and-run guide that ships beside the strip kit. */
export function generateStripReadme(): string {
  return [
    "bootible -- Full ROG strip kit",
    "==============================",
    "",
    'Turns a factory-restored ROG / Xbox Ally into "OG, but debloated + your apps".',
    "Two steps:",
    "",
    "1) RESTORE the factory image (ASUS Cloud Recovery)",
    "   - Power on, tap F12 at the ROG logo (or Settings -> Recovery -> Advanced",
    "     startup -> UEFI firmware settings) to enter the BIOS.",
    "   - Make sure the BIOS clock is correct -- a wrong time blocks Cloud Recovery.",
    "   - Press the Y button (or F7 -> Advanced) -> ASUS Cloud Recovery.",
    "   - Connect Wi-Fi, agree, and when it asks to back up your files -> Cancel",
    "     (you want a fresh machine), then OK to reset. ~1-3 hours, unattended.",
    "",
    "2) STRIP + SET UP (this kit)",
    "   - Copy this whole folder onto the restored Ally (or run it from the USB).",
    "   - Double-tap bootible.bat -> tap Yes on the UAC prompt.",
    "   - It debloats, applies bootible's tuning, installs your chosen apps, sets",
    "     up SSH, and applies your wallpaper/lock screen. Done.",
    "",
    "Files:",
    "  bootible.bat   -- double-tap this (touch-friendly launcher)",
    "  bootible.ps1   -- the actual strip + setup script",
    "  wallpapers/    -- your background / lock screen images (if you picked any)",
    "",
  ].join("\r\n");
}

/** The standalone strip/tune script for a factory-restored ROG. */
export function generateStripScript(
  config: BootibleConfig,
  standalone?: StandaloneOptions,
): string {
  const removalIds = config.settings?.strip_removals as string[] | undefined;
  // Made on the web, a setup removes what was ticked and nothing else: its
  // preview lists the removals, so there is no unlisted default.
  const removals =
    standalone && !removalIds?.length ? { appx: [], win32: [] } : resolveRemovals(removalIds);
  const buildId = String(config.settings?.build_id ?? "bootible-strip").replace(/'/g, "''");
  // If the app already baked SSH keys (ssh-key module), the runtime GitHub-keys
  // prompt is redundant — skip it. Only the standalone manual strip prompts.
  const bakedSsh =
    ((config.settings?.ssh_public_keys as string[] | undefined)?.length ?? 0) > 0 ||
    !!config.modules?.includes("ssh-key");
  const selectedAppSlugs = config.modules?.includes("apps")
    ? ((config.settings?.selected_apps as string[] | undefined) ?? [])
    : [];
  const appInstalls = getSelectedAppCommands(selectedAppSlugs);
  // Default browser (only if it was also selected for install). Windows blocks the
  // clean automated set, so we queue a one-tap "Default apps" prompt (see below).
  const dbId = config.settings?.default_browser as string | undefined;
  const defaultBrowserName =
    dbId && selectedAppSlugs.includes(dbId)
      ? catalogApp(dbId)?.name?.replace(/'/g, "''")
      : undefined;
  // The device name from the profile. A clean install sets it through
  // autounattend; on this path Windows (or a cloud restore) has already named the
  // PC, so rename it here. It takes effect at the next restart.
  const computerName = (config.settings?.computer_name as string | undefined) || undefined;
  const renameBlock = computerName
    ? `# Device name from the profile (takes effect at the next restart).
$bootName = ${psQuote(computerName)}
$bootRenamed = $false
if ($env:COMPUTERNAME -ne $bootName) {
  try {
    Rename-Computer -NewName $bootName -Force -ErrorAction Stop
    $bootRenamed = $true
    Write-Strip "device name: $env:COMPUTERNAME -> $bootName (after the next restart)"
  } catch { Write-Strip "  couldn't rename the device to $($bootName): $_" }
} else { Write-Strip "device name already $bootName" }`
    : "$bootRenamed = $false";
  const storeInstall = appInstalls.find((c) => c.includes("msstore"));
  // A script made on bootible.dev runs on a device already in use, where the
  // Store source usually works: it checks before it spends minutes updating.
  const storeProbe = standalone ? storeInstall?.[storeInstall.indexOf("--id") + 1] : undefined;
  const appBlock = [
    storeInstall ? generateAppInstallerUpdate("Write-Strip", storeProbe) : "",
    generateTwoPassInstall(
      appInstalls,
      "$Root",
      "Write-Strip",
      "launcher",
      undefined,
      !!standalone,
      selectedAppSlugs
        .map((slug) => catalogApp(slug)?.winget)
        .filter((w) => w?.opensInstaller)
        .map((w) => w?.id ?? ""),
    ),
    generateGithubReleaseInstall(
      getSelectedGithubReleases(selectedAppSlugs),
      "$Root",
      "Write-Strip",
    ),
    generateMakerDownloadInstall(getSelectedMakerDownloads(selectedAppSlugs), "Write-Strip"),
    generateWindowsWebApps(getSelectedWebApps(selectedAppSlugs), "Write-Strip"),
    generateStreamingServerChoice(config, "Write-Strip"),
  ]
    .filter(Boolean)
    .join("\n\n");
  return `${standalone ? standaloneHeader(config, standalone) : LEGACY_HEADER}$Root = "$env:SystemDrive\\bootible"
$Log = "$Root\\strip.log"
New-Item -ItemType Directory -Force -Path $Root | Out-Null
${standalone ? STANDALONE_LOG : KIT_LOG}
${generateNoQuickEdit()}
${standalone ? `${STALE_CLEANUP}\n${sunshinePrompt(config, standalone.sunshinePass)}` : ""}try { ${writeWindowsManifestPs({ schema: 1, os: "windows", path: "strip", buildId: config.settings?.build_id as string | undefined, hostname: computerName, config }, "$Root")} } catch { Write-Strip "build.json failed: $_" }
${renameBlock}

# Remember the desktop shortcuts that exist BEFORE installs, so we only sweep the
# icons the app installers dump (keeps any you already had).
@(@("$env:PUBLIC\\Desktop", "$env:USERPROFILE\\Desktop") | ForEach-Object {
  Get-ChildItem "$_\\*.lnk" -ErrorAction SilentlyContinue
} | Select-Object -ExpandProperty FullName) | Set-Content "$Root\\desktop-keep.txt"
function Clear-NewDesktopShortcuts {
  $keep = @(Get-Content "$env:SystemDrive\\bootible\\desktop-keep.txt" -ErrorAction SilentlyContinue)
  foreach ($d in @("$env:PUBLIC\\Desktop", "$env:USERPROFILE\\Desktop")) {
    Get-ChildItem "$d\\*.lnk" -ErrorAction SilentlyContinue |
      Where-Object { $keep -notcontains $_.FullName } | Remove-Item -Force -ErrorAction SilentlyContinue
  }
}

${
  standalone
    ? `$ghUser = ${psQuote(githubUser(config.settings?.ssh_github_user))}`
    : bakedSsh
      ? "# SSH keys are baked in by bootible (the ssh-key module sets up OpenSSH below).\n$ghUser = ''"
      : `# Optional headless SSH: type a GitHub username to pull your public keys from
# github.com/<user>.keys and set up OpenSSH so you can ssh in afterwards.
$ghUser = Read-Host 'GitHub username for SSH access (or press Enter to skip)'`
}

Write-Strip 'bootible strip starting'
try {
  Enable-ComputerRestore -Drive "$env:SystemDrive\\" -ErrorAction SilentlyContinue
  ${generateCheckpoint(standalone ? "Before bootible setup" : "Factory ROG (pre-bootible strip)")}
  Write-Strip 'restore point taken'
} catch { Write-Strip "  restore point failed: $_" }

# ── INVENTORY: capture the real factory image so we can refine the strip list ──
Get-AppxPackage -AllUsers | Select-Object -ExpandProperty Name | Sort-Object |
  Set-Content "$Root\\inventory-appx.txt"
$uninstallKeys = @(
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
Get-ItemProperty $uninstallKeys -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName } |
  Select-Object DisplayName, Publisher | Sort-Object DisplayName -Unique |
  Format-Table -AutoSize | Out-String | Set-Content "$Root\\inventory-win32.txt"
Write-Strip 'inventory written (inventory-appx.txt / inventory-win32.txt)'

# ── winget readiness (the modules below install apps with it) ──
# winget's WindowsApps alias may not be on PATH for app installs — add it.
$env:PATH = "$env:LOCALAPPDATA\\Microsoft\\WindowsApps;$env:PATH"
${generateWingetSourceRepair("Write-Strip")}

# ── FLOOR + selected modules (tuning, debloat, and any apps you picked) ──
${standalone ? standaloneModules(config, standalone.sunshinePass) : [moduleLines(config), sunshineOrigins(config)].filter(Boolean).join("\n")}

${standalone ? "" : WALLPAPER_BLOCK}${appBlock}

# Sweep desktop icons the installers just dumped (the elevated pass).
Clear-NewDesktopShortcuts

# ── STRIP Appx (the removals you opted into) ──
$stripAppx = ${psArray(removals.appx)}
$keepGuard = ${psArray(KEEP_GUARD)}
foreach ($pat in $stripAppx) {
  Get-AppxPackage -AllUsers $pat -ErrorAction SilentlyContinue | ForEach-Object {
    $pkg = $_
    $keep = $false; foreach ($k in $keepGuard) { if ($pkg.Name -like "*$k*") { $keep = $true } }
    if ($keep) { return }
    Write-Strip "remove appx $($pkg.Name)"
    Remove-AppxPackage -AllUsers -Package $pkg.PackageFullName -ErrorAction SilentlyContinue
  }
  Get-AppxProvisionedPackage -Online -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -like $pat } |
    ForEach-Object { Remove-AppxProvisionedPackage -Online -PackageName $_.PackageName -ErrorAction SilentlyContinue }
}

# ── STRIP Win32 (factory trialware + handheld-irrelevant ASUS extras), with a
#    keep-guard so Armoury Crate / System Control / MyASUS / Dolby are untouched ──
$stripWin32 = ${psArray(removals.win32)}
# The silent uninstall command for an Uninstall entry. Many MSI entries register
# "MsiExec.exe /I{code}" -- /I is install/repair, so it is rebuilt as /x {code}.
function BootUninstallCmd($quiet, $u) {
  if ($quiet) { return $quiet }
  if (-not $u) { return $null }
  if ($u -notmatch 'msiexec') { return $u }
  if ($u -match '\\{[0-9A-Fa-f-]{36}\\}') { return "msiexec.exe /x $($Matches[0]) /quiet /norestart" }
  return "$u /quiet /norestart"
}
Get-ItemProperty $uninstallKeys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName } | ForEach-Object {
  $name = $_.DisplayName
  $keep = $false; foreach ($k in $keepGuard) { if ($name -like "*$k*") { $keep = $true } }
  if ($keep) { return }
  $hit = $false; foreach ($s in $stripWin32) { if ($name -like "*$s*") { $hit = $true } }
  if (-not $hit) { return }
  $cmd = BootUninstallCmd $_.QuietUninstallString $_.UninstallString
  if (-not $cmd) { return }
  Write-Strip "uninstall $name"
  try {
    $p = Start-Process cmd.exe -ArgumentList '/c', $cmd -Wait -WindowStyle Hidden -PassThru
    # 1605: already gone. 3010/1641: removed, finishes at the next restart.
    if ($p.ExitCode -eq 3010 -or $p.ExitCode -eq 1641) { Write-Strip "  removed; finishes at the next restart" }
    elseif ($p.ExitCode -and $p.ExitCode -ne 1605) { Write-Strip "  uninstaller exited $($p.ExitCode)" }
  } catch { Write-Strip "  failed: $_" }
}

# ── Optional headless SSH from GitHub keys ──
if ($ghUser) {
  Write-Strip "fetching SSH keys from github.com/$ghUser.keys"
  $keys = @()
  try {
    $resp = Invoke-WebRequest -Uri "https://github.com/$ghUser.keys" -UseBasicParsing -TimeoutSec 20
    $keys = ($resp.Content -split "\`n") | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^(ssh-|ecdsa-|sk-)' }
  } catch { Write-Strip "  github fetch failed: $_" }
  if ($keys.Count -gt 0) {
    & winget install --id Microsoft.OpenSSH.Preview --source winget --accept-source-agreements --accept-package-agreements --silent
    if (-not (Get-Service sshd -ErrorAction SilentlyContinue)) {
      $s = Get-ChildItem 'C:\\Program Files\\OpenSSH*' -Filter install-sshd.ps1 -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($s) { & $s.FullName }
    }
    Set-Service sshd -StartupType Automatic -ErrorAction SilentlyContinue
    Start-Service sshd -ErrorAction SilentlyContinue
    if (-not (Get-NetFirewallRule -Name bootible-sshd -ErrorAction SilentlyContinue)) {
      New-NetFirewallRule -Name bootible-sshd -DisplayName 'OpenSSH Server (bootible)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null
    }
    $akf = "$env:ProgramData\\ssh\\administrators_authorized_keys"
${standalone ? "    $keys = @(@(Get-Content $akf -ErrorAction SilentlyContinue) + $keys | Where-Object { $_ } | Select-Object -Unique)\n" : ""}    Set-Content -Path $akf -Value $keys -Encoding ascii
    icacls $akf /inheritance:r /grant 'Administrators:F' /grant 'SYSTEM:F' | Out-Null
    Write-Strip "SSH ready — authorised $($keys.Count) key(s) from github.com/$ghUser.keys (ssh $env:USERNAME@<this-ip>)"
  } else { Write-Strip "  no public keys found at github.com/$ghUser.keys" }
}

${gameSettingsAgain(config)}Write-Strip 'bootible strip complete'
if ($bootRenamed) {
  Write-Strip "Restart the device to finish: its new name, $bootName, takes effect then."
${standalone ? "" : "  # bootible.bat shows this in its own window, which stays open after this one closes.\n"}  $bootName | Set-Content "$Root\\restart-needed.txt"
}
"bootible stripped $(Get-Date -Format o)" | Set-Content "$Root\\receipt.txt"
'done' | Set-Content "$Root\\status.txt"

${standalone ? "" : beaconBlock(buildId)}${
  defaultBrowserName
    ? `# Default browser: Windows blocks setting it programmatically (hash-protected
# UserChoice), so queue a ONE-TAP prompt for the user-scope phase. The resolver
# deep-links Default apps straight to THIS browser's page (Apps > Default apps >
# <browser>, one "Set default" button) — resolving the RegisteredApplications name
# + HKLM/HKCU scope at runtime, since Firefox's carries a per-install hash.
$ubs = "$Root\\user-installs.ps1"
Add-Content -Path $ubs -Value 'Write-Host ""'
Add-Content -Path $ubs -Value 'Write-Host "Almost done: set ${defaultBrowserName} as your DEFAULT BROWSER -- click Set default in the window that opens." -ForegroundColor Yellow'
Add-Content -Path $ubs -Value '$n=$null; foreach($rk in "HKLM:\\SOFTWARE\\RegisteredApplications","HKCU:\\SOFTWARE\\RegisteredApplications"){$m=(Get-ItemProperty $rk -ErrorAction SilentlyContinue).PSObject.Properties|Where-Object{$_.Name -match "${defaultBrowserName}"}|Select-Object -First 1; if($m){$s=if($rk -like "HKCU*"){"registeredAppUser"}else{"registeredAppMachine"}; $n="$s=$($m.Name)"; break}}; if($n){Start-Process "ms-settings:defaultapps?$n"}else{Start-Process "ms-settings:defaultapps"}'
Write-Strip 'queued default-browser prompt (${defaultBrowserName})'`
    : ""
}
${standalone ? STANDALONE_TAIL : LEGACY_TAIL}`;
}

const IS_ADMIN =
  "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltinRole]::Administrator)";

/** How a script made on bootible.dev starts. Run plainly it checks the device,
 *  shows the plan and waits for one key; only then does it ask Windows for
 *  permission and run itself again with -Apply, which is the part that works. */
function standaloneHeader(config: BootibleConfig, standalone: StandaloneOptions): string {
  const say = (text: string, colour?: string) =>
    `  Write-Host ${psQuote(text)}${colour ? ` -ForegroundColor ${colour}` : ""}`;
  const check = windowsDeviceCheck(standalone.detect);
  // A saved password is carried only where the script would otherwise ask for one.
  const carriesSaved = !!standalone.sunshinePass && wantsSunshinePrompt(config);
  const plan = planLines(describeWindowsPlan(config, { savedSunshinePass: carriesSaved }));
  const carriesSecret = secretValues(config).length > 0;
  return `# bootible setup, made on bootible.dev for one device.
# Run it as it is: it shows what it will do and waits for one key. Nothing on
# the device changes before that key.
param([switch]$Apply)
$ErrorActionPreference = 'Continue'
$Root = "$env:SystemDrive\\bootible"
$bootSelf = $PSCommandPath
${STANDALONE_ASK}
${carriesSaved ? `${WINDOWS_REMOVE_PASSWORD}\n` : ""}function Wait-BootibleClose {
  # The .cmd from bootible.dev runs a copy of this script from the temp folder.
  # Nothing needs the copy from here on, and closing the window with its X
  # instead of a key skips whatever comes after the prompt, so it goes now.
  # A script saved anywhere else is the person's own file and stays.
  $bootCopy = if ($env:TEMP) { Join-Path $env:TEMP 'bootible-setup.ps1' } else { '' }
  if ($bootSelf -and $bootSelf -eq $bootCopy) { Remove-Item -LiteralPath $bootCopy -Force -ErrorAction SilentlyContinue }
  Write-Host ''
  $bootPad = Test-BootiblePad
  if ($bootPad) { Write-Host ${psQuote(PRESS_ANY_OR_BUTTON)} } else { Write-Host ${psQuote(PRESS_ANY)} }
  [void](Read-BootibleAnswer -Pad $bootPad -Any)
}

if (-not $Apply) {
  Write-Host ''
${say(`bootible setup for ${standalone.deviceName}`, "Yellow")}
${say(madeOnLine(standalone.madeOn))}
  Write-Host ''
  if (-not $bootSelf) {
    Write-Host 'Save this script as a file, then run that file.'
    Wait-BootibleClose
    exit 1
  }
${
  check
    ? `${check
        .split("\n")
        .map((line) => `  ${line}`)
        .join("\n")}
  if (-not $bootIsDevice) {
${say(wrongDevice(standalone.deviceName), "Yellow")}
${say(NOTHING_CHANGED)}
    Wait-BootibleClose
    exit 1
  }
`
    : ""
}${plan.length > 0 ? `${say("This script will:")}\n${plan.map((line) => say(line)).join("\n")}` : say("This script has nothing to do: nothing was chosen.")}
  Write-Host ''
${say(NOTHING_YET)}
  $bootPad = Test-BootiblePad
  if ($bootPad) { Write-Host ${psQuote(PRESS_A)} } else { Write-Host ${psQuote(PRESS_Y)} }
  if (-not (Read-BootibleAnswer -Pad $bootPad)) { Write-Host ${psQuote(NOTHING_CHANGED)}; Wait-BootibleClose; exit 0 }

  Write-Host ''
  Write-Host 'Windows will now ask for permission. The work happens in a second window; leave this one open.'
  $bootStarted = Get-Date
  $bootProc = $null
  try {
    $bootProc = Start-Process powershell -Verb RunAs -PassThru -ErrorAction Stop -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $bootSelf + '"'), '-Apply'
  } catch {
    Write-Host ${psQuote(NOTHING_CHANGED)}
    Wait-BootibleClose
    exit 0
  }
${carriesSaved ? `${WINDOWS_REMOVE_FROM_DOWNLOAD}\n` : ""}  # Waiting on a process across the permission prompt is not dependable, so the
  # second window also leaves a marker when it has finished.
  function Test-BootibleDone { $d = Get-Item "$Root\\strip.done" -ErrorAction SilentlyContinue; return ($d -and $d.LastWriteTime -ge $bootStarted) }
  try { $bootProc.WaitForExit() } catch {
    for ($i = 0; $i -lt 900 -and -not (Test-BootibleDone); $i++) { Start-Sleep -Seconds 5 }
  }
  if (-not (Test-BootibleDone)) {
    Write-Host ''
    Write-Host "Setup stopped before it finished. What it did is in $Root\\strip.log." -ForegroundColor Yellow
    Wait-BootibleClose
    exit 1
  }
  # Apps that would not install are named here, not only in a log: on a real
  # Ally four downloads failed and this window still said setup was done.
  $bootMissed = ''
  if (Test-Path "$Root\\user-installs.ps1") {
    Write-Host ''
    Write-Host 'Finishing the apps that install for your account...'
    & powershell -NoProfile -ExecutionPolicy Bypass -File "$Root\\user-installs.ps1"
    $bootLast = [string](Get-Content "$Root\\user-installs.log" -ErrorAction SilentlyContinue | Select-Object -Last 1)
    if ($bootLast -like 'Not installed: *') { $bootMissed = $bootLast.Substring(15) }
  }
  Write-Host ''
  $bootDone = 'Setup is done.'
  $bootColour = 'Green'
  if ($bootMissed) { $bootDone = "Setup finished, but these apps did not install: $bootMissed."; $bootColour = 'Yellow' }
  if (Test-Path "$Root\\restart-needed.txt") {
    Write-Host "$bootDone Restart the device to finish: it gets its new name then." -ForegroundColor $bootColour
  } else {
    Write-Host $bootDone -ForegroundColor $bootColour
  }
  if ($bootMissed) { Write-Host "Why is in $Root\\user-installs.log. Run this setup again later to try them again." }
  Write-Host "What it did is in $Root\\strip.log."
${
  carriesSecret
    ? `  # This file holds a password you typed on bootible.dev, so it does not stay behind.
  Remove-Item -LiteralPath $bootSelf -Force -ErrorAction SilentlyContinue
  Write-Host 'This script held a password, so it has removed itself.'
`
    : ""
}  Wait-BootibleClose
  exit 0
}

# From here on: the second window, with permission.
if (-not ${IS_ADMIN}) {
  Write-Host 'Run this script as it is, without -Apply.'
  exit 1
}

`;
}

/** Leftovers of an earlier run would be taken for this run's. */
const STALE_CLEANUP = `Remove-Item "$Root\\user-installs.ps1", "$Root\\strip.done", "$Root\\restart-needed.txt" -Force -ErrorAction SilentlyContinue`;

const wantsSunshinePrompt = (config: BootibleConfig): boolean =>
  !!config.modules?.includes("sunshine-creds") &&
  !!config.settings?.sunshine_user &&
  !config.settings?.sunshine_pass &&
  config.settings?.sunshine_prompt_pass === true;

/** The Sunshine password, asked for on the device when the page was not given
 *  one. Asked first, so the rest runs without anyone watching. */
function sunshinePrompt(config: BootibleConfig, carriedPass?: string): string {
  if (!wantsSunshinePrompt(config)) return "";
  if (carriedPass) return windowsCarriedPrompt(carriedPass);
  return `$bootSunPass = ''
try {
  $bootSec = Read-Host 'Choose a Sunshine password' -AsSecureString
  $bootSunPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($bootSec))
} catch {}
`;
}

/** The chosen modules for a standalone script. Two are decided on the device:
 *  Remote Desktop by the Windows edition found there, and the Sunshine sign-in
 *  by the password typed there. */
function standaloneModules(config: BootibleConfig, carriedPass?: string): string {
  const chosen = new Set(stripModuleIds(config));
  const blocks = [moduleLines(config, (id) => id !== "remote-desktop", slowStepNote, true)];
  const origins = sunshineOrigins(config);
  if (origins) blocks.push(origins);
  if (wantsSunshinePrompt(config)) {
    const user = psQuote(String(config.settings?.sunshine_user));
    blocks.push(`if ($bootSunPass) {
  try {
    & 'C:\\Program Files\\Sunshine\\sunshine.exe' --creds ${user} $bootSunPass | Out-Null
    Restart-Service SunshineService -ErrorAction SilentlyContinue
    Write-Strip 'Sunshine sign-in set'
  } catch { Write-Strip "  Sunshine sign-in failed: $_" }
} else { Write-Strip 'Sunshine sign-in skipped: no password was given' }`);
    if (carriedPass) blocks.push(WINDOWS_REMOVE_AFTER_USE);
  }
  if (chosen.has("remote-desktop")) {
    blocks.push(`# Remote Desktop needs Windows Pro; Home has no server for it.
if (((Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion').EditionID) -like 'Core*') {
  Write-Strip 'Remote Desktop skipped: this is Windows Home'
} else {
${moduleLines(config, (id) => id === "remote-desktop")}
}`);
  }
  return blocks.join("\n");
}

/** The kit's logger. Tee-Object writes UTF-16 in Windows PowerShell 5.1. */
const KIT_LOG = `function Write-Strip($m) { "[$(Get-Date -Format o)] $m" | Tee-Object -FilePath $Log -Append }`;

/**
 * The logger of a script made on bootible.dev. Its log is the thing a person is
 * asked to send back, so it is UTF-8, which any editor and any tool reads. A
 * log an earlier run left in UTF-16 is rewritten once so the two do not mix.
 */
/** How the script takes an answer: the keyboard, and the device's own controller
 *  where Windows reports one (XInput). A handheld has no keyboard to hand, so A
 *  is yes and B is no. Exported so a test can run it with stand-in buttons. */
export const STANDALONE_ASK = `$bootPadReady = $false
try {
  Add-Type -Namespace Bootible -Name Pad -ErrorAction Stop -MemberDefinition '[DllImport("xinput1_4.dll")] public static extern uint XInputGetState(uint index, byte[] state); [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);'
  $bootPadReady = $true
} catch { }
function Get-BootiblePads {
  # One number per connected controller: the buttons held down on it right now.
  if (-not $bootPadReady) { return @() }
  $pads = @()
  foreach ($i in 0..3) {
    $state = New-Object byte[] 16
    try {
      if ([Bootible.Pad]::XInputGetState([uint32]$i, $state) -eq 0) { $pads += [int][BitConverter]::ToUInt16($state, 4) }
    } catch { return @() }
  }
  return $pads
}
function Test-BootiblePad {
  # A controller to answer with, in a window where the keyboard can be read too.
  if (@(Get-BootiblePads).Count -eq 0) { return $false }
  try { [void][Console]::KeyAvailable; return $true } catch { return $false }
}
function Test-BootibleFront {
  # A button pressed while another window is in front is meant for that window.
  try {
    $front = [Bootible.Pad]::GetForegroundWindow()
    $mine = [Bootible.Pad]::GetConsoleWindow()
    if ($front -eq [IntPtr]::Zero -or $mine -eq [IntPtr]::Zero) { return $false }
    # In Windows Terminal the console window is hidden and owned by the terminal's.
    return ($front -eq $mine) -or ($front -eq [Bootible.Pad]::GetAncestor($mine, 3))
  } catch { return $false }
}
function Get-BootibleKey {
  # The key typed since the last look, or nothing. Throws where keys cannot be polled.
  if ([Console]::KeyAvailable) { return [string][Console]::ReadKey($true).KeyChar }
  return $null
}
function Read-BootibleAnswer {
  # True for yes. With -Any, the first key or button is the answer.
  param([bool]$Pad, [switch]$Any)
  if (-not $Pad) {
    $key = ''
    try { $key = [string][Console]::ReadKey($true).KeyChar } catch { try { $key = [string](Read-Host) } catch { } }
    return $Any -or ($key -eq 'y')
  }
  $A = 0x1000
  $B = 0x2000
  # A button already down when the question appears is not an answer to it.
  $held = $A -bor $B
  while ($true) {
    $key = $null
    try { $key = Get-BootibleKey } catch {
      try { $key = [string](Read-Host) } catch { $key = '' }
      return $Any -or ($key -eq 'y')
    }
    if ($null -ne $key) {
      if ($Any -or $key -eq 'y') { return $true }
      if ($key -eq 'n' -or $key -eq [string][char]27) { return $false }
    }
    $now = 0
    foreach ($buttons in @(Get-BootiblePads)) { $now = $now -bor $buttons }
    $pressed = $now -band (-bnot $held)
    $held = $now
    if (($pressed -band ($A -bor $B)) -and (Test-BootibleFront)) {
      if ($Any -or ($pressed -band $A)) { return $true }
      return $false
    }
    Start-Sleep -Milliseconds 40
  }
}`;

export const STANDALONE_LOG = `if (Test-Path -LiteralPath $Log) {
  $bootLogHead = @(Get-Content -LiteralPath $Log -Encoding Byte -TotalCount 2)
  if ($bootLogHead.Count -eq 2 -and $bootLogHead[0] -eq 255 -and $bootLogHead[1] -eq 254) {
    $bootLogOld = @(Get-Content -LiteralPath $Log)
    Set-Content -LiteralPath $Log -Value $bootLogOld -Encoding UTF8
  }
}
function Write-Strip($m) {
  $bootLine = "[$(Get-Date -Format o)] $m"
  Add-Content -LiteralPath $Log -Value $bootLine -Encoding UTF8
  $bootLine
}`;

/** The second window ends by leaving the marker the first one waits for. */
const STANDALONE_TAIL = `'done' | Set-Content "$Root\\strip.done"
Write-Host ''
Write-Host 'This window can close now. The first window finishes up.'
Start-Sleep -Seconds 4
`;

/** How the kit's script starts: it raises itself, and bootible.bat runs it. */
const LEGACY_HEADER = `# bootible strip-rog — run ONCE on a factory-restored ROG Ally.
# Applies bootible's floor + a conservative debloat, keeping the ROG essentials.
# Generated, self-contained PowerShell — no runtime/CLI needed. Run elevated.
param([switch]$FromLauncher)
$ErrorActionPreference = 'Continue'

# Self-elevate: if not already Administrator, relaunch this same script elevated
# (one UAC prompt), so "Run with PowerShell" just works without a flash-and-close.
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltinRole]::Administrator)) {
  try {
    Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"')
  } catch { Write-Host 'Could not elevate. Right-click -> Run with PowerShell, or run from an admin terminal.' -ForegroundColor Red; Read-Host 'Press Enter to close' }
  exit
}

`;

const WALLPAPER_BLOCK = `# ── Wallpaper / lock screen: copy any images staged next to this script into the
#    user's Pictures and point Windows at them there (not C:\\bootible) ──
$pics = "$env:USERPROFILE\\Pictures"
foreach ($img in @(@('background','Desktop'), @('lockscreen','LockScreen'))) {
  $src = Get-ChildItem (Join-Path $PSScriptRoot "wallpapers\\$($img[0]).*") -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($src) {
    New-Item -ItemType Directory -Force -Path $pics | Out-Null
    $dest = Join-Path $pics $src.Name
    Copy-Item $src.FullName $dest -Force
    $k = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\PersonalizationCSP'
    & reg add $k /v "$($img[1])ImagePath" /t REG_SZ /d $dest /f | Out-Null
    & reg add $k /v "$($img[1])ImageUrl" /t REG_SZ /d $dest /f | Out-Null
    & reg add $k /v "$($img[1])ImageStatus" /t REG_DWORD /d 1 /f | Out-Null
    if ($img[0] -eq 'background') {
      # The CSP lock screen applies, but the desktop wallpaper usually needs a
      # logon — also set it per-user and push it to the live session now.
      Set-ItemProperty 'HKCU:\\Control Panel\\Desktop' -Name WallPaper -Value $dest -Force
      Set-ItemProperty 'HKCU:\\Control Panel\\Desktop' -Name WallpaperStyle -Value '10' -Force
      try {
        if (-not ('W.BootWP' -as [type])) {
          Add-Type -Name BootWP -Namespace W -MemberDefinition '[DllImport("user32.dll", SetLastError=true)] public static extern bool SystemParametersInfo(int a, int u, string p, int w);'
        }
        [void][W.BootWP]::SystemParametersInfo(20, 0, $dest, 3)
      } catch {}
    }
    Write-Strip "$($img[0]) -> $dest"
  }
}

`;

function beaconBlock(buildId: string): string {
  return `# ── Beacon: announce this device on the LAN for ~10 min so bootible can discover
#    it with no IP/Tailscale to type — just open "Find my device" on the desktop.
#    Runs detached in the background; bounded, so it isn't a permanent agent. ──
$beaconBody = @'
$ErrorActionPreference = 'SilentlyContinue'
$buildId = '${buildId}'
$port = ${BEACON_PORT}
for ($i = 0; $i -lt 120; $i++) {
  try {
    $ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1).IPAddress
    $mac = (Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' } | Select-Object -First 1).MacAddress
    $payload = @{ bootible = 1; buildId = $buildId; mac = $mac; ip = $ip; hostname = $env:COMPUTERNAME; username = $env:USERNAME; status = 'done' } | ConvertTo-Json -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
    $udp = New-Object System.Net.Sockets.UdpClient; $udp.EnableBroadcast = $true
    $endpoint = New-Object System.Net.IPEndPoint ([System.Net.IPAddress]::Broadcast), $port
    [void]$udp.Send($bytes, $bytes.Length, $endpoint); $udp.Close()
  } catch {}
  Start-Sleep -Seconds 5
}
'@
Set-Content "$Root\\beacon.ps1" -Value $beaconBody -Encoding ascii
try {
  Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',"$Root\\beacon.ps1"
  Write-Strip 'beacon broadcasting (~10 min) — open bootible "Find my device" on your computer'
} catch { Write-Strip "  beacon failed: $_" }

Write-Strip 'Review C:\\bootible\\inventory-*.txt and send them back so we can tighten the strip list.'
`;
}

const LEGACY_TAIL = `# Completion marker — bootible.bat waits for THIS before running the user-scope
# installs. Start-Process -Verb RunAs -Wait doesn't reliably wait across the UAC
# boundary (it can return immediately), so the launcher polls for this file instead
# of racing 'if exist user-installs.ps1'. Written last, after all work is done.
'done' | Set-Content "$Root\\strip.done"
# When run via bootible.bat the launcher owns the final pause (and the user-scope
# installs run after this). Only pause here for a standalone right-click run — and
# since a direct .ps1 run is elevated, it CAN'T do the user-scope installs itself
# (they'd land as admin), so tell the user how to finish them.
if (-not $FromLauncher) {
  if (Test-Path "$Root\\user-installs.ps1") {
    Write-Host ''
    Write-Host 'NOTE: user-scope apps (Spotify, GeForce NOW, ...) were NOT installed.' -ForegroundColor Yellow
    Write-Host 'Finish them in a NON-admin terminal (or just double-tap bootible.bat instead):' -ForegroundColor Yellow
    Write-Host '  powershell -ExecutionPolicy Bypass -File C:\\bootible\\user-installs.ps1'
  }
  Read-Host 'Done. Press Enter to close this window'
}
`;
