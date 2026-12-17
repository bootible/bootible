/**
 * Windows shortcuts for services that are websites, with no app to install (e.g.
 * Amazon Luna). Each opens in an Edge or Chrome window of its own, without tabs or
 * an address bar, so it behaves like an app from the Start menu.
 */
export interface WebApp {
  /** Catalog id. */
  id: string;
  /** The name the person chose it by: also the shortcut's name. */
  name: string;
  url: string;
}

/** The shortcut's path, as a PowerShell expression. The Start menu everyone on the
 *  device shares: the script can run as an administrator who is not the person
 *  using it. Verify looks in the same place. */
export function webAppShortcut(name: string): string {
  return `(Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs\\${name.replace(/'/g, "''")}.lnk')`;
}

export function generateWindowsWebApps(apps: WebApp[], logFn = "Write-Bootible"): string {
  if (apps.length === 0) return "";
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  return `# Services that are websites: a Start menu shortcut opens each in a window of its own.
$waBrowser = @(
  "\${env:ProgramFiles(x86)}\\Microsoft\\Edge\\Application\\msedge.exe",
  "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe",
  "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe"
) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
${apps
  .map(
    (
      a,
    ) => `if (-not $waBrowser) { ${logFn} ${q(`${a.name} was not added: it opens in Edge or Chrome, and neither is here`)} } else {
  try {
    $waLink = (New-Object -ComObject WScript.Shell).CreateShortcut(${webAppShortcut(a.name)})
    $waLink.TargetPath = $waBrowser
    $waLink.Arguments = ${q(`--app=${a.url}`)}
    $waLink.Save()
    ${logFn} ${q(`${a.name} added to the Start menu`)}
  } catch { ${logFn} "${a.name.replace(/[`$"]/g, "")} was not added: $_" }
}`,
  )
  .join("\n")}`;
}
