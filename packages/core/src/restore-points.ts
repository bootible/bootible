// Windows System Restore command builders. The executor's runner actually
// invokes these on the device. System Restore captures registry/services/
// drivers — it does NOT reliably undo winget app installs, so the durable
// "reuse" path is: roll back to the fresh point, then re-apply the saved config.

/**
 * Enable System Restore on a drive and uncap the checkpoint frequency. Windows
 * throttles to one restore point per 1440 minutes by default; without clearing
 * `SystemRestorePointCreationFrequency` the post-config checkpoint (created
 * minutes after the fresh one) is silently skipped. Each checkpoint also lifts
 * the limit for itself and puts it back afterwards (see generateCheckpoint).
 */
export function getEnableRestoreCommands(drive = "C:\\"): string[][] {
  return [
    ["powershell", "-Command", `Enable-ComputerRestore -Drive "${drive}"`],
    [
      "reg",
      "add",
      "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore",
      "/v",
      "SystemRestorePointCreationFrequency",
      "/t",
      "REG_DWORD",
      "/d",
      "0",
      "/f",
    ],
  ];
}

/** How long a restore point may take before setup gives up on it. */
const CHECKPOINT_LIMIT_MS = 600000;

/**
 * One PowerShell statement that makes a named restore point without letting it
 * stall the script. Checkpoint-Computer can wait forever: on a real Ally it sat
 * 40 minutes after Windows' updater made a restore point beside ours, and only
 * stopping the process freed it. So it runs in its own process, which is
 * stopped after the limit; the statement then throws for the caller's catch to
 * log. The once-a-day limit is lifted only while this point is made — left
 * lifted, Windows Update and app installers each take a restore point too.
 */
export function generateCheckpoint(
  description: string,
  type: "MODIFY_SETTINGS" | "APPLICATION_INSTALL" = "MODIFY_SETTINGS",
): string {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  // Single quotes only: Windows PowerShell 5.1 mangles an argument's embedded ".
  const inner = `Checkpoint-Computer -Description ${q(description)} -RestorePointType ${q(type)}`;
  const stuck = q(
    `no restore point after ${CHECKPOINT_LIMIT_MS / 60000} minutes (System Restore is stuck); carrying on without it`,
  );
  const run = [
    `$rp = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile', '-NonInteractive', '-Command', ${q(inner)} -WindowStyle Hidden -PassThru`,
    // Read the handle now, or ExitCode comes back empty once the process ends.
    "$null = $rp.Handle",
    `if (-not $rp.WaitForExit(${CHECKPOINT_LIMIT_MS})) { Stop-Process -Id $rp.Id -Force -ErrorAction SilentlyContinue; throw ${stuck} }`,
    'if ($rp.ExitCode) { throw "Checkpoint-Computer exited $($rp.ExitCode)" }',
  ].join("; ");
  return [
    "$srKey = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore'",
    "New-ItemProperty -Path $srKey -Name 'SystemRestorePointCreationFrequency' -Value 0 -PropertyType DWord -Force | Out-Null",
    `try { ${run} } finally { Remove-ItemProperty -Path $srKey -Name 'SystemRestorePointCreationFrequency' -ErrorAction SilentlyContinue }`,
  ].join("; ");
}

/** The startup task that makes a restore point setup couldn't make in time. */
export const DEFERRED_RESTORE_TASK = "BootibleRestorePoint";

/** The script the startup task runs: make the point, log it, remove itself. */
export function deferredRestoreScript(description: string): string {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const laterTry = [
    `try { ${generateCheckpoint(description)}`,
    `Add-Content -LiteralPath (Join-Path $PSScriptRoot 'bootstrap.log') -Value "[$(Get-Date -Format o)] restore point ${description} made after the restart"`,
    `Unregister-ScheduledTask -TaskName ${q(DEFERRED_RESTORE_TASK)} -Confirm:$false`,
    // By name, not $PSCommandPath: the bootstrap's own self-removal uses that.
    "Remove-Item -LiteralPath (Join-Path $PSScriptRoot 'restore-point.ps1') -Force",
  ].join("; ");
  // `try {...} ; catch` doesn't parse, so the catch joins with a space.
  const laterCatch = `catch { Add-Content -LiteralPath (Join-Path $PSScriptRoot 'bootstrap.log') -Value "[$(Get-Date -Format o)] restore point ${description} not made yet: $_ (trying again at the next restart)" }`;
  return `${laterTry} } ${laterCatch}`;
}

/**
 * Make a named restore point now, or have Windows make it after the next
 * restart. Windows Update installs a run of drivers at first boot, each with its
 * own restore point; on a real Ally one of those snapshots timed out and left
 * the System, WMI and Search VSS writers "Waiting for completion" until a
 * restart, so a restore point half an hour later never came. A restart clears
 * them. So this waits up to two minutes for the writers to settle, makes the
 * point if they do, and otherwise (or if the point still doesn't come) writes
 * `<root>\restore-point.ps1` and a SYSTEM startup task that runs it; the task
 * and script remove themselves once the point is made.
 */
export function generateCheckpointOrDefer(description: string, root: string, log: string): string {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  return [
    // vssadmin itself can hang when VSS is in a bad state, so it runs as a job.
    "function Test-BootibleVssBusy { $j = Start-Job { vssadmin list writers 2>&1 }; if (-not (Wait-Job $j -Timeout 60)) { Remove-Job $j -Force; return $true }; $o = Receive-Job $j; Remove-Job $j -Force; @($o | Select-String '\\[(\\d+)\\]' | Where-Object { $_.Matches[0].Groups[1].Value -ne '1' }).Count -gt 0 }",
    "try {",
    "  for ($i = 0; $i -lt 12 -and (Test-BootibleVssBusy); $i++) { Start-Sleep -Seconds 10 }",
    "  if (Test-BootibleVssBusy) { throw 'System Restore is still busy with Windows Update' }",
    `  ${log} ${q(`making restore point '${description}'`)}`,
    `  ${generateCheckpoint(description)}`,
    "} catch {",
    `  ${log} "  restore point ${description} not made now ($_); Windows will make it after the next restart"`,
    `  $rpScript = Join-Path ${root} 'restore-point.ps1'`,
    `  Set-Content -LiteralPath $rpScript -Value ${q(deferredRestoreScript(description))} -Encoding ASCII`,
    "  $rpAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ' + $rpScript)",
    "  $rpTrigger = New-ScheduledTaskTrigger -AtStartup",
    // Give Windows Update's own start-up work a head start.
    "  $rpTrigger.Delay = 'PT3M'",
    "  $rpUser = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest",
    // A task's default is to start only on mains power, and a handheld boots on
    // battery: on an Ally the task never ran.
    "  $rpSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)",
    `  try { Register-ScheduledTask -TaskName ${q(DEFERRED_RESTORE_TASK)} -Action $rpAction -Trigger $rpTrigger -Principal $rpUser -Settings $rpSettings -Force | Out-Null } catch { ${log} "  couldn't schedule it: $_" }`,
    "}",
  ].join("\n");
}

/** Build a time-limited `Checkpoint-Computer` command for a named restore point. */
export function getCheckpointCommand(
  description: string,
  type: "MODIFY_SETTINGS" | "APPLICATION_INSTALL" = "MODIFY_SETTINGS",
): string[] {
  return ["powershell", "-Command", generateCheckpoint(description, type)];
}
