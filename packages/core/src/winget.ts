/** How long one app install may run before setup stops it and moves on. */
const INSTALL_LIMIT_SECONDS = 1200;

/**
 * Emit a PowerShell two-pass installer for a set of `winget install` command
 * arrays. Pass 1 runs each elevated (machine-scope apps land). Any that exit
 * non-zero — notably user-scope installers like Spotify, which reject an admin
 * context (winget exit 86) — are retried DE-ELEVATED via a one-shot scheduled
 * task at medium integrity in the logged-in user's session. Self-correcting: no
 * per-app scope metadata needed. `rootExpr` is a PS expression for the bootible
 * dir (e.g. "$Root"); `logFn` is the script's logger (Write-Strip / Write-Bootible).
 */
export function generateTwoPassInstall(
  commands: string[][],
  rootExpr: string,
  logFn = "Write-Strip",
  // "launcher": runstrip.bat runs user-installs.ps1 in its non-elevated session
  // straight after the elevated strip (no reboot). "runonce": the bootstrap runs
  // at first logon with no such sibling, so defer to RunOnce at next sign-in.
  deferVia: "launcher" | "runonce" = "runonce",
  limitSeconds = INSTALL_LIMIT_SECONDS,
  // Also log an install that worked, and one that had nothing to do. Without
  // it the log reads the same whether an app installed or was already there.
  logResults = false,
): string {
  if (commands.length === 0) return "";
  const results = logResults
    ? `\n  elseif ($bootExit -eq -1978335189) { ${logFn} "  already installed" }\n  else { ${logFn} "  installed" }`
    : "";
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  // Run beside each install; if it is still going at the limit, stop winget and
  // the installer it started. BOOTIBLE_PARENT becomes the script's own $PID.
  const watchdog = [
    `Start-Sleep -Seconds ${limitSeconds}`,
    "foreach ($w in @(Get-CimInstance Win32_Process -Filter 'ParentProcessId=BOOTIBLE_PARENT' | Where-Object { $_.Name -eq 'winget.exe' })) {",
    "  Get-CimInstance Win32_Process -Filter ('ParentProcessId=' + $w.ProcessId) | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
    "  Stop-Process -Id $w.ProcessId -Force -ErrorAction SilentlyContinue",
    "}",
  ].join("\n");
  const limitText =
    limitSeconds % 60 === 0 ? `${limitSeconds / 60} minutes` : `${limitSeconds} seconds`;
  // Drop the leading 'winget','install' — keep the args for splatting.
  const arrays = commands.map((c) => `  ,@(${c.slice(2).map(q).join(", ")})`).join("\n");
  return `# App installs: elevated first (machine-scope land). Anything that rejects an
# admin context (user-scope installers like Spotify, winget exit 0x8a150046) is
# written to user-installs.ps1 and run NON-elevated — by runstrip.bat in this
# session (no reboot), or via RunOnce at next sign-in for the first-logon bootstrap.
$bootInstalls = @(
${arrays}
)
$bootOk = @(0, -1978335189) # success + "already installed" (0x8a15002b)
$bootRetry = @()
# A first-logon script starts in System32, and an installer inherits that
# working folder; NVIDIA's GeForce NOW installer crashes there (0xC0000005).
Push-Location $env:TEMP
# One install must not hold up the rest: an Ally's winget sat 14 minutes after
# VS Code had installed. A hidden watchdog stops it at the limit.
$bootWatch = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes(${q(watchdog)}.Replace('BOOTIBLE_PARENT', [string]$PID)))
foreach ($a in $bootInstalls) {
  ${logFn} "install $($a -join ' ')"
  $bootStart = Get-Date
  $bootDog = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile', '-NonInteractive', '-EncodedCommand', $bootWatch -WindowStyle Hidden -PassThru
  & winget install @a
  $bootExit = $LASTEXITCODE
  Stop-Process -Id $bootDog.Id -Force -ErrorAction SilentlyContinue
  if (((Get-Date) - $bootStart).TotalSeconds -ge ${limitSeconds}) { ${logFn} "  still going after ${limitText} -- stopped it; trying again at the next sign-in"; $bootRetry += ,$a }
  elseif ($bootOk -notcontains $bootExit) { ${logFn} "  elevated exit $bootExit -- deferring to next sign-in"; $bootRetry += ,$a }${results}
}
Pop-Location
if ($bootRetry.Count -gt 0) {
  $rRoot = ${rootExpr}
  $rScript = Join-Path $rRoot 'user-installs.ps1'
  $rLog = Join-Path $rRoot 'user-installs.log'
  $rLines = @()
  # RunOnce starts this in System32 too.
  $rLines += 'Set-Location $env:TEMP'
  # The bare 'winget' App Execution Alias doesn't resolve in every context, so
  # resolve its real path; log each result for diagnosis.
  $rLines += '$wg = "$env:LOCALAPPDATA\\Microsoft\\WindowsApps\\winget.exe"'
  $rLines += 'if (-not (Test-Path $wg)) { $wg = (Get-Command winget.exe -ErrorAction SilentlyContinue).Source }'
  $rLines += ('"bootible user-scope installs $(Get-Date -Format o) as $(whoami)" | Set-Content "' + $rLog + '"')
  foreach ($a in $bootRetry) {
    $rLines += ('& $wg install ' + ($a -join ' ') + ' *>> "' + $rLog + '"')
    $rLines += ('"' + $a[1] + ' exit $LASTEXITCODE" | Add-Content "' + $rLog + '"')
  }
  # Sweep desktop icons these installers dumped (against the pre-install snapshot).
  $rLines += '$keep = @(Get-Content "$env:SystemDrive\\bootible\\desktop-keep.txt" -ErrorAction SilentlyContinue)'
  $rLines += 'foreach ($d in @("$env:PUBLIC\\Desktop","$env:USERPROFILE\\Desktop")) { Get-ChildItem "$d\\*.lnk" -ErrorAction SilentlyContinue | Where-Object { $keep -notcontains $_.FullName } | Remove-Item -Force -ErrorAction SilentlyContinue }'
  Set-Content -Path $rScript -Value $rLines -Encoding ascii
${
  deferVia === "runonce"
    ? `  $runCmd = 'powershell -NoProfile -ExecutionPolicy Bypass -File "' + $rScript + '"'
  New-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' -Name 'BootibleUserInstall' -Value $runCmd -PropertyType String -Force | Out-Null
  ${logFn} "$($bootRetry.Count) user-scope app(s) will finish installing at your next sign-in (sign out/in or reboot)"`
    : `  ${logFn} "$($bootRetry.Count) user-scope app(s) queued -- runstrip.bat finishes them in your session (no reboot)"`
}
}`;
}

/**
 * Emit a PowerShell block that registers winget's source index package
 * (`Microsoft.Winget.Source`) for the current user when it's missing. A fresh
 * Windows image — and any non-interactive logon (SSH, a first-logon command) —
 * can lack it, and then every `winget install` fails with 0x8a15000f "Data
 * required by the source is missing" even though winget itself runs. Cheap and
 * idempotent: it only downloads when the package isn't there, and a failure is
 * logged rather than aborting the script.
 */
export function generateWingetSourceRepair(logFn = "Write-Strip"): string {
  return `# winget's source index package can be missing on a fresh image (installs then
# fail with 0x8a15000f "Data required by the source is missing") — register it.
if (-not (Get-AppxPackage Microsoft.Winget.Source -ErrorAction SilentlyContinue)) {
  try {
    Add-AppxPackage -Path 'https://cdn.winget.microsoft.com/cache/source.msix' -ErrorAction Stop
    ${logFn} 'winget source registered'
  } catch { ${logFn} "  winget source registration failed: $_" }
}`;
}

/**
 * Emit a PowerShell block that updates App Installer (winget) to the latest from
 * https://aka.ms/getwinget via DISM provisioning. A factory image ships an old
 * winget whose pinned Store cert can be stale (msstore error 0x8a15005e); this
 * fixes the Store source. Run elevated, before any msstore installs. ~216 MB, so
 * callers should gate it on "an msstore app is actually selected".
 *
 * `probeId` is a Store app id. Given one, the block first asks the Store source
 * for it and updates only when that fails: on a device already in use the
 * source usually works, and the update then costs minutes for nothing (a real
 * Ally sat silent for nearly five, and the update failed with 0xc1570118).
 */
export function generateAppInstallerUpdate(logFn = "Write-Strip", probeId?: string): string {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const update = `${logFn} 'updating App Installer (winget) so the Microsoft Store source works. This can take a few minutes...'
$wgTmp = Join-Path $env:TEMP 'bootible-winget.msixbundle'
$wgProgress = $ProgressPreference
try {
  # Windows PowerShell 5.1 draws a progress bar that slows a download this size many times over.
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -Uri 'https://aka.ms/getwinget' -OutFile $wgTmp -UseBasicParsing
  Add-AppxProvisionedPackage -Online -PackagePath $wgTmp -SkipLicense -ErrorAction Stop | Out-Null
  ${logFn} "App Installer updated ($(winget --version 2>$null))"
} catch { ${logFn} "  App Installer update failed (Store apps may not install): $_" }
finally {
  $ProgressPreference = $wgProgress
  Remove-Item -LiteralPath $wgTmp -Force -ErrorAction SilentlyContinue
}`;
  const header = `# Store apps need a current App Installer — the factory winget's pinned cert can
# be stale (msstore error 0x8a15005e). Update it before installing Store apps.`;
  if (!probeId) return `${header}\n${update}`;
  return `${header}
# Only when the Store source does not answer: ask it for one of the chosen apps.
# "show", not "search --id": on a real Ally the search found nothing for a Store
# product id (exit 0x8a150014) while the source worked and the install went through.
& winget show --id ${q(probeId)} --source msstore --accept-source-agreements | Out-Null
if ($LASTEXITCODE -eq 0) {
  ${logFn} 'Microsoft Store source works; App Installer left as it is'
} else {
${update
  .split("\n")
  .map((line) => `  ${line}`)
  .join("\n")}
}`;
}

/**
 * Build silent `winget install` command arrays for a set of package ids —
 * ported from the v1 Install-WingetPackage helper (config/rog-ally/lib). The
 * executor's injected runner decides whether they actually run.
 */
export function getWingetInstallCommands(packageIds: string[]): string[][] {
  return packageIds.map((id) => [
    "winget",
    "install",
    "--id",
    id,
    // Pin to the winget source so a misconfigured/SSL-inspected msstore source
    // (corp networks: cert-pinning error 0x8a15005e) can't spam errors or fail
    // the install. Store-only apps opt back in with their own --source msstore.
    "--source",
    "winget",
    "--accept-source-agreements",
    "--accept-package-agreements",
    "--silent",
  ]);
}
