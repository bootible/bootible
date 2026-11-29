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

/** Build a time-limited `Checkpoint-Computer` command for a named restore point. */
export function getCheckpointCommand(
  description: string,
  type: "MODIFY_SETTINGS" | "APPLICATION_INSTALL" = "MODIFY_SETTINGS",
): string[] {
  return ["powershell", "-Command", generateCheckpoint(description, type)];
}
