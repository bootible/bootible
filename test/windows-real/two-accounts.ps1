<#
.SYNOPSIS
    Dolphin and 8BitDo installed by a second administrator, on a Windows runner.

.DESCRIPTION
    On a handheld whose person is not an administrator, a different
    administrator approves the Windows permission prompt, and the elevated
    setup script runs as that administrator, in the person's own session.
    Dolphin and 8BitDo Ultimate Software unpack an archive into a programs
    folder, so the question is whose folder.

    This makes a second local administrator with a password made here, which
    is never printed or written down, and runs the setup script's block for
    those two apps as that account in this job's own session: a process
    started with Start-Process -Credential elevates itself with -Verb RunAs. The person is the account this job runs as, which owns the
    desktop here. Then it checks:

    - each program is in the person's programs folder and not the approver's;
    - the person has a Start menu shortcut to it;
    - the person's own account (not the Administrators group) may run it and
      change its folder, so a standard user could run it and it can update itself.

    Anything the runner does not give it (no desktop in this session, the
    second account not starting, a maker's site refusing the runner) is a skip
    with the reason, never a failure: a failure means bootible put the files in
    the wrong place.

    Run it from the repository root. It writes a summary to $env:GITHUB_STEP_SUMMARY.
#>
[CmdletBinding()]
param(
    [string]$Work = (Join-Path $env:SystemDrive 'bootible-two-accounts')
)

$ErrorActionPreference = 'Stop'
$approverName = 'bootible-approver'
$summary = New-Object System.Collections.Generic.List[string]
$summary.Add('## Item 15: Dolphin and 8BitDo with a separate administrator account')
$summary.Add('')
$failed = $false

function Write-Summary {
    $text = ($summary -join "`n") + "`n"
    if ($env:GITHUB_STEP_SUMMARY) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value $text -Encoding utf8 }
    Write-Output $text
}

function Skip-Check([string]$Why) {
    $summary.Add("**Not checked:** $Why")
    Write-Output "::warning title=Two-account install not checked::$Why"
    Write-Summary
    exit 0
}

function Get-ProfilePath([string]$Sid) {
    (Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$Sid" -ErrorAction SilentlyContinue).ProfileImagePath
}

# What a standard user with this SID may do to a file: the rights granted to the
# SID itself and to the groups every signed-in user is in, less any denied.
# Administrators is left out on purpose, since the person on a real handheld is not one.
function Get-StandardUserRight([string]$Path, [string]$Sid) {
    $who = @($Sid, 'S-1-1-0', 'S-1-5-11', 'S-1-5-32-545', 'S-1-5-4')
    $allow = 0; $deny = 0
    foreach ($rule in (Get-Acl -LiteralPath $Path).Access) {
        try { $ruleSid = $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } catch { continue }
        if ($who -notcontains $ruleSid) { continue }
        if ($rule.AccessControlType -eq 'Allow') { $allow = $allow -bor [int]$rule.FileSystemRights } else { $deny = $deny -bor [int]$rule.FileSystemRights }
    }
    [Security.AccessControl.FileSystemRights]($allow -band (-bnot $deny))
}

function Test-Right([Security.AccessControl.FileSystemRights]$Have, [Security.AccessControl.FileSystemRights]$Need) {
    ([int]$Have -band [int]$Need) -eq [int]$Need
}

# --- The person: this job's account, and the desktop in its session -----------
$person = [Security.Principal.WindowsIdentity]::GetCurrent()
$personSid = $person.User.Value
$session = (Get-Process -Id $PID).SessionId
$desk = Get-CimInstance Win32_Process -Filter "Name='explorer.exe' AND SessionId=$session" | Select-Object -First 1
if (-not $desk) { Skip-Check "this runner has no desktop (explorer.exe) in session $session, where the job runs, so an approver's prompt in the person's session can't be copied here." }
$deskSid = (Invoke-CimMethod -InputObject $desk -MethodName GetOwnerSid).Sid
if ($deskSid -ne $personSid) { Skip-Check "the desktop in session $session belongs to $deskSid, not to the job's account $($person.Name)." }
$personProfile = Get-ProfilePath $personSid
$summary.Add("- The person: ``$($person.Name)``, who owns the desktop in session $session (profile ``$personProfile``).")

# --- The approver: a second local administrator ---------------------------------
# The password is made here as a SecureString and never leaves this process.
$password = New-Object Security.SecureString
$chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!#%+-='
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
foreach ($b in $bytes) { $password.AppendChar($chars[$b % $chars.Length]) }
foreach ($c in 'aZ7!'.ToCharArray()) { $password.AppendChar($c) }
$password.MakeReadOnly()

Remove-LocalUser -Name $approverName -ErrorAction SilentlyContinue
$approver = New-LocalUser -Name $approverName -Password $password -PasswordNeverExpires -AccountNeverExpires -Description 'bootible CI: approves the permission prompt'
Add-LocalGroupMember -SID 'S-1-5-32-544' -Member $approverName
$approverSid = $approver.SID.Value
$credential = New-Object Management.Automation.PSCredential ".\$approverName", $password

try {
    # --- The block, made by core, run as the approver -----------------------------
    Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path $Work | Out-Null
    # The approver writes its log here.
    & icacls.exe $Work /grant '*S-1-1-0:(OI)(CI)M' | Out-Null
    $script = Join-Path $Work 'maker-block.ps1'
    $log = Join-Path $Work 'maker-block.log'
    $appsFile = Join-Path $Work 'apps.json'
    & npx tsx test/windows-real/maker-block.mts $script $log $appsFile
    if ($LASTEXITCODE -ne 0) { throw "maker-block.mts failed ($LASTEXITCODE)" }
    $apps = Get-Content -LiteralPath $appsFile -Raw | ConvertFrom-Json

    # On a handheld the approver's name and password go into the permission
    # prompt, and the script runs elevated as the approver. Here a process is
    # started as the approver (Start-Process -Credential, through the Secondary
    # Logon service), which gets the approver's filtered token, and it elevates
    # itself with -Verb RunAs. Nobody is there to press Yes, so the runner's
    # prompt for administrators is set to elevate without asking, and put back after.
    $launcher = Join-Path $Work 'elevate.ps1'
    Set-Content -LiteralPath $launcher -Encoding ascii -Value @(
        ('$p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList ''-NoProfile'', ''-ExecutionPolicy'', ''Bypass'', ''-File'', ''"' + $script + '"''')
        'exit $p.ExitCode'
    )
    $uacKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
    $uac = Get-ItemProperty -LiteralPath $uacKey
    $consentWas = $uac.ConsentPromptBehaviorAdmin
    $summary.Add("- The runner's User Account Control: EnableLUA $($uac.EnableLUA), ConsentPromptBehaviorAdmin $consentWas (0 for the run).")
    Set-ItemProperty -LiteralPath $uacKey -Name ConsentPromptBehaviorAdmin -Value 0
    Set-Service -Name seclogon -StartupType Manual
    Start-Service -Name seclogon
    try {
        $run = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
            -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$launcher`"" `
            -Credential $credential -LoadUserProfile -WorkingDirectory $Work -WindowStyle Hidden -Wait -PassThru
    } catch {
        Skip-Check "Windows would not start a process as the second administrator: $($_.Exception.Message)"
    } finally {
        if ($null -ne $consentWas) { Set-ItemProperty -LiteralPath $uacKey -Name ConsentPromptBehaviorAdmin -Value $consentWas }
    }
    $lines = @(Get-Content -LiteralPath $log -ErrorAction SilentlyContinue)
    Write-Output '--- the block''s log ---'
    $lines | ForEach-Object { Write-Output "  $_" }
    if (-not ($lines -match '^ran as ')) { Skip-Check "the script run as the second administrator left no log (exit $($run.ExitCode))." }
    $ranAs = ($lines -match '^ran as ')[0].Substring(7)
    $elevated = ($lines -match '^elevated ')[0].Substring(9)
    $ranSession = ($lines -match '^session ')[0].Substring(8)
    if ($ranAs -notmatch [regex]::Escape($approverName)) { Skip-Check "the script ran as $ranAs, not as the second administrator." }
    if ($ranSession -ne "$session") { Skip-Check "the second administrator's process ran in session $ranSession, not the person's session $session." }
    if ($elevated -ne 'True') { Skip-Check "the second administrator's process was not elevated, so it is not the process a handheld runs after the permission prompt." }
    $summary.Add("- The approver: ``$ranAs``, a second local administrator, in the same session. Its process was elevated: **$elevated**.")
    $approverProfile = Get-ProfilePath $approverSid
    if (-not ($lines -contains 'block finished')) { $summary.Add("- The block did not finish (exit $($run.ExitCode)).") }
    $summary.Add('')

    # --- Where each app went -------------------------------------------------------
    $summary.Add('| App | In the person''s folder | In the approver''s folder | Person''s Start menu shortcut | Person may run it / update it | Result |')
    $summary.Add('|---|---|---|---|---|---|')
    $personMenu = Join-Path $personProfile 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs'
    $shell = New-Object -ComObject WScript.Shell
    $checked = 0
    foreach ($app in $apps) {
        $notInstalled = $lines | Where-Object { $_ -like "  $($app.name) did not install: *" } | Select-Object -First 1
        if ($notInstalled) {
            $why = $notInstalled.Trim()
            # The maker's site, not bootible's choice of folder: the weekly
            # maker-pages workflow watches for these.
            if ($why -match 'page names no download|would not unpack|is not in the download|\((4|5)\d\d\)|remote server|Unable to connect|timed out|could not be resolved|underlying connection') {
                $summary.Add("| $($app.name) | - | - | - | - | not checked: $why |")
                continue
            }
            $summary.Add("| $($app.name) | - | - | - | - | **failed**: $why |")
            $failed = $true
            continue
        }
        $mine = Join-Path $personProfile "AppData\Local\Programs\$($app.folder)\$($app.exe)"
        $theirs = if ($approverProfile) { Join-Path $approverProfile "AppData\Local\Programs\$($app.folder)\$($app.exe)" } else { $null }
        $inMine = Test-Path -LiteralPath $mine
        $inTheirs = [bool]($theirs -and (Test-Path -LiteralPath $theirs))
        $link = Join-Path $personMenu "$($app.folder).lnk"
        $linkOk = $false
        if (Test-Path -LiteralPath $link) {
            $lnk = $shell.CreateShortcut($link)
            $linkOk = ($lnk.TargetPath -eq $mine) -and (Test-Path -LiteralPath $lnk.TargetPath)
        }
        $rights = 'no'
        $rightsOk = $false
        if ($inMine) {
            $exeRight = Get-StandardUserRight $mine $personSid
            $dirRight = Get-StandardUserRight (Split-Path $mine -Parent) $personSid
            $rightsOk = (Test-Right $exeRight 'ReadAndExecute') -and (Test-Right $dirRight 'Modify')
            $rights = "run: $(Test-Right $exeRight 'ReadAndExecute'), change: $(Test-Right $dirRight 'Modify')"
        }
        $ok = $inMine -and -not $inTheirs -and $linkOk -and $rightsOk
        if (-not $ok) { $failed = $true }
        $where = if ($inTheirs) { "yes: ``$theirs``" } else { 'no' }
        $summary.Add("| $($app.name) | $inMine | $where | $linkOk | $rights | $(if ($ok) { 'passed' } else { '**failed**' }) |")
        $checked++
    }
    $summary.Add('')
    if ($checked -eq 0 -and -not $failed) { Skip-Check 'neither app downloaded from its maker''s site on this runner, so where they unpack was not seen.' }
    if ($failed) {
        $summary.Add('**Failed:** an app unpacked by the second administrator is not where the person who uses the handheld can run it.')
        Write-Output '::error title=Two-account install::An app unpacked by the second administrator is not where the person can run it. See the job summary.'
    } else {
        $summary.Add('**Passed:** the apps went to the person''s folder, with their shortcuts, and not the approver''s.')
    }
} finally {
    Remove-LocalUser -Name $approverName -ErrorAction SilentlyContinue
    Get-CimInstance Win32_UserProfile -Filter "SID='$approverSid'" -ErrorAction SilentlyContinue | Remove-CimInstance -ErrorAction SilentlyContinue
}

Write-Summary
if ($failed) { exit 1 }
