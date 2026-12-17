import { ENSURE_RUN_ONCE } from "./winget";

/**
 * Install Windows apps that aren't on winget or the Store, from their GitHub
 * releases (e.g. Greenlight). Emits a PowerShell block that — run elevated in the
 * device script (strip/bootstrap) — resolves each app's latest release, downloads
 * the asset matching its pattern and installs it silently, elevated. Greenlight's
 * installer requires admin (Windows refuses it in the user session), so elevated
 * comes first; an installer that fails as admin is queued for the user session at
 * the next sign-in, the same two passes the winget installs make.
 */
export interface GithubReleaseApp {
  /** App slug (used for the downloaded filename + log lines). */
  id: string;
  /** "owner/repo". */
  repo: string;
  /** Regex (string) matched against release asset names. */
  assetPattern: string;
  /** Every release is marked a pre-release, so "latest" finds none. */
  prerelease?: boolean;
  /** Silent-install args for the downloaded installer (e.g. "/S"). */
  silentArgs: string;
}

export function generateGithubReleaseInstall(
  apps: GithubReleaseApp[],
  rootExpr: string,
  logFn = "Write-Bootible",
): string {
  if (apps.length === 0) return "";
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const entries = apps
    .map(
      (a) =>
        `  @{ id=${q(a.id)}; repo=${q(a.repo)}; pattern=${q(a.assetPattern)}; pre=${a.prerelease ? "$true" : "$false"}; args=${q(a.silentArgs)} }`,
    )
    .join("\n");
  return `# GitHub-release app installs (not on winget/Store): download the latest matching
# asset and run its silent installer elevated; one that fails as admin (a per-user
# installer) runs again in the USER session at the next sign-in.
$ghApps = @(
${entries}
)
$ghRoot = ${rootExpr}
$ghLog = Join-Path $ghRoot 'github-installs.log'
$ghLines = @()
foreach ($g in $ghApps) {
  ${logFn} "fetching $($g.id) from github.com/$($g.repo)"
  try {
    try {
      # A project whose every release is a pre-release has no "latest" one.
      $rel = if ($g.pre) {
        $list = Invoke-RestMethod -Uri "https://api.github.com/repos/$($g.repo)/releases?per_page=10" -Headers @{ 'User-Agent' = 'bootible' } -UseBasicParsing
        $list | Where-Object { $_.assets.name -match $g.pattern } | Select-Object -First 1
      } else {
        Invoke-RestMethod -Uri "https://api.github.com/repos/$($g.repo)/releases/latest" -Headers @{ 'User-Agent' = 'bootible' } -UseBasicParsing
      }
      $assets = @($rel.assets | ForEach-Object { [pscustomobject]@{ name = $_.name; url = $_.browser_download_url } })
    } catch {
      # The API allows 60 unauthenticated calls an hour per address, shared by the
      # whole network; the release web pages list the same files without it.
      ${logFn} "  GitHub's API refused ($($_.Exception.Message)); reading the release page instead"
      if ($g.pre) {
        $feed = (Invoke-WebRequest -Uri "https://github.com/$($g.repo)/releases.atom" -UseBasicParsing).Content
        if ($feed -is [byte[]]) { $feed = [Text.Encoding]::UTF8.GetString($feed) }
        $tag = [regex]::Match($feed, '/releases/tag/([^"<]+)"').Groups[1].Value
      } else {
        $page = Invoke-WebRequest -Uri "https://github.com/$($g.repo)/releases/latest" -UseBasicParsing
        $final = $page.BaseResponse.ResponseUri
        if (-not $final) { $final = $page.BaseResponse.RequestMessage.RequestUri }
        $tag = ("$final" -split '/tag/')[-1]
      }
      $html = (Invoke-WebRequest -Uri "https://github.com/$($g.repo)/releases/expanded_assets/$tag" -UseBasicParsing).Content
      $assets = @([regex]::Matches($html, 'href="(/[^"]+/releases/download/[^"]+)"') | ForEach-Object {
        $p = $_.Groups[1].Value
        [pscustomobject]@{ name = ($p -split '/')[-1]; url = 'https://github.com' + $p }
      })
    }
    $asset = $assets | Where-Object { $_.name -match $g.pattern } | Select-Object -First 1
    if (-not $asset) { ${logFn} "  no asset matched $($g.pattern)"; continue }
    $dest = Join-Path $ghRoot ($g.id + '-setup.exe')
    Invoke-WebRequest -Uri $asset.url -OutFile $dest -UseBasicParsing
    # Elevated first: Greenlight's installer demands admin. Out of System32, which
    # an installer inherits as its working folder from a first-logon script.
    Push-Location $env:TEMP
    try { $code = (Start-Process -FilePath $dest -ArgumentList $g.args -Wait -PassThru).ExitCode } catch { $code = "$_" } finally { Pop-Location }
    if ($code -eq 0) { ${logFn} "  $($g.id) installed"; continue }
    ${logFn} "  $($g.id) elevated install gave $code -- trying again at the next sign-in"
    $ghLines += ('try { & "' + $dest + '" ' + $g.args + ' | Out-Null; "' + $g.id + ' exit $LASTEXITCODE" | Add-Content "' + $ghLog + '" } catch { "' + $g.id + ' failed: $_" | Add-Content "' + $ghLog + '" }')
  } catch { ${logFn} "  $($g.id) download failed: $_" }
}
if ($ghLines.Count -gt 0) {
  $ghScript = Join-Path $ghRoot 'github-installs.ps1'
  Set-Content -Path $ghScript -Value $ghLines -Encoding ascii
  $ghCmd = 'powershell -NoProfile -ExecutionPolicy Bypass -File "' + $ghScript + '"'
  ${ENSURE_RUN_ONCE}
  New-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' -Name 'BootibleGithubInstall' -Value $ghCmd -PropertyType String -Force | Out-Null
  ${logFn} "$($ghLines.Count) GitHub app(s) install at your next sign-in"
}`;
}
