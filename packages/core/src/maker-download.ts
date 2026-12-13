import type { MakerDownload } from "./catalog";

/**
 * Install Windows apps from the maker's own site, for apps winget cannot install.
 * On a real Ally (11 December 2026) winget's listings for ES-DE, Dolphin and
 * 8BitDo Ultimate Software all pointed at downloads that were gone: ES-DE had
 * moved off GitLab, 8BitDo removes each old version, and winget only lists
 * Dolphin 5.0 from 2016.
 *
 * The block reads a page on the maker's site that names the current download,
 * takes the first link matching the app's pattern, and either runs it (an
 * installer) or unpacks it (an archive). An app already there is left as it is,
 * so a second run costs nothing.
 */
export type MakerDownloadApp = MakerDownload & {
  /** App slug: the working folder's name. */
  id: string;
  /** The name the person chose it by, for the log. */
  name: string;
};

/** Where an archive app lives, as a PowerShell expression: the signed-in
 *  person's own programs folder. These apps update themselves in place, which
 *  Program Files would refuse them. Verify looks in the same place. */
export function makerDownloadHome(folder: string): string {
  return `(Join-Path $env:LOCALAPPDATA ${psString(`Programs\\${folder}`)})`;
}

function psString(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

export function generateMakerDownloadInstall(
  apps: MakerDownloadApp[],
  logFn = "Write-Bootible",
): string {
  if (apps.length === 0) return "";
  const q = psString;
  const entries = apps
    .map((a) =>
      a.kind === "installer"
        ? `  @{ id=${q(a.id)}; name=${q(a.name)}; page=${q(a.page)}; link=${q(a.link)}; kind='installer'; args=${q(a.silentArgs)}; display=${q(a.displayName)} }`
        : `  @{ id=${q(a.id)}; name=${q(a.name)}; page=${q(a.page)}; link=${q(a.link)}; kind='archive'; folder=${q(a.folder)}; exe=${q(a.exe)} }`,
    )
    .join("\n");
  return `# Apps winget cannot install: each comes from its maker's own site. A page there
# names the current download; an installer is run, an archive is unpacked.
$mdApps = @(
${entries}
)
$mdKeys = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
# An unpacked app goes in the programs folder of the person who uses this device.
# When they are not an administrator, a different administrator approves the
# Windows permission prompt and this script runs as that administrator, whose
# folders the person cannot see. The person owns the desktop (explorer.exe) in
# this session, so for these installs the script uses their folders.
$mdOwnLocal = $env:LOCALAPPDATA
$mdOwnRoaming = $env:APPDATA
$mdSession = (Get-Process -Id $PID).SessionId
$mdDesk = Get-CimInstance Win32_Process -Filter "Name='explorer.exe' AND SessionId=$mdSession" -ErrorAction SilentlyContinue | Select-Object -First 1
$mdSid = if ($mdDesk) { (Invoke-CimMethod -InputObject $mdDesk -MethodName GetOwnerSid -ErrorAction SilentlyContinue).Sid }
if ($mdSid -and $mdSid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) {
  $mdProfile = (Get-ItemProperty -LiteralPath "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList\\$mdSid" -ErrorAction SilentlyContinue).ProfileImagePath
  if ($mdProfile -and (Test-Path -LiteralPath $mdProfile)) {
    $env:LOCALAPPDATA = Join-Path $mdProfile 'AppData\\Local'
    $env:APPDATA = Join-Path $mdProfile 'AppData\\Roaming'
    ${logFn} "apps from a maker's site go to $mdProfile, the folder of the person signed in"
  }
}
try {
  foreach ($m in $mdApps) {
    if ($m.kind -eq 'archive') {
      $mdHome = Join-Path $env:LOCALAPPDATA ('Programs\\' + $m.folder)
      $mdThere = Test-Path (Join-Path $mdHome $m.exe)
    } else {
      $mdThere = [bool](Get-ItemProperty $mdKeys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like $m.display })
    }
    if ($mdThere) { ${logFn} "$($m.name) is already installed; left as it is"; continue }
    ${logFn} "fetching $($m.name) from $(([uri]$m.page).Host)"
    $mdWork = Join-Path $env:TEMP ('bootible-' + $m.id)
    $mdProgress = $ProgressPreference
    try {
      # Windows PowerShell 5.1 draws a progress bar that slows a large download many times over.
      $ProgressPreference = 'SilentlyContinue'
      Remove-Item -LiteralPath $mdWork -Recurse -Force -ErrorAction SilentlyContinue
      New-Item -ItemType Directory -Force -Path $mdWork | Out-Null
      # Named plainly: ES-DE's site answers a caller that calls itself a browser,
      # which is what PowerShell does by default, with a challenge page.
      $mdText = (Invoke-WebRequest -Uri $m.page -UseBasicParsing -UserAgent 'bootible' -TimeoutSec 30).Content
      if ($mdText -is [byte[]]) { $mdText = [Text.Encoding]::UTF8.GetString($mdText) }
      $mdLink = [regex]::Match($mdText, $m.link)
      if (-not $mdLink.Success) { ${logFn} "  $($m.name) did not install: its page names no download"; continue }
      $mdFile = Join-Path $mdWork (($mdLink.Value -split '/')[-1])
      Invoke-WebRequest -Uri $mdLink.Value -OutFile $mdFile -UseBasicParsing -UserAgent 'bootible'
      if ($m.kind -eq 'installer') {
        # Out of System32, which an installer inherits as its working folder from a first-logon script.
        Push-Location $env:TEMP
        try { $mdCode = (Start-Process -FilePath $mdFile -ArgumentList $m.args -Wait -PassThru).ExitCode } finally { Pop-Location }
        if ($mdCode -eq 0) { ${logFn} "  $($m.name) installed" } else { ${logFn} "  $($m.name) did not install: its installer gave $mdCode" }
      } else {
        # tar.exe ships with Windows 11 and reads both .zip and .7z.
        $mdOut = Join-Path $mdWork 'unpacked'
        New-Item -ItemType Directory -Force -Path $mdOut | Out-Null
        & tar.exe -xf $mdFile -C $mdOut
        if ($LASTEXITCODE -ne 0) { ${logFn} "  $($m.name) did not install: the download would not unpack (tar gave $LASTEXITCODE)"; continue }
        # The program sits in a folder named after the version, so it is found by name.
        $mdExe = Get-ChildItem -LiteralPath $mdOut -Recurse -Filter $m.exe | Select-Object -First 1
        if (-not $mdExe) { ${logFn} "  $($m.name) did not install: $($m.exe) is not in the download"; continue }
        New-Item -ItemType Directory -Force -Path $mdHome | Out-Null
        Copy-Item -Path (Join-Path $mdExe.DirectoryName '*') -Destination $mdHome -Recurse -Force
        $mdMenu = Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'
        $mdShortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $mdMenu ($m.folder + '.lnk')))
        $mdShortcut.TargetPath = Join-Path $mdHome $m.exe
        $mdShortcut.WorkingDirectory = $mdHome
        $mdShortcut.Save()
        ${logFn} "  $($m.name) installed to $mdHome"
      }
    } catch { ${logFn} "  $($m.name) did not install: $_" }
    finally {
      $ProgressPreference = $mdProgress
      Remove-Item -LiteralPath $mdWork -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
} finally {
  $env:LOCALAPPDATA = $mdOwnLocal
  $env:APPDATA = $mdOwnRoaming
}`;
}
