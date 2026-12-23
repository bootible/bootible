# Helpers shared by the elevated media writers (prepare-usb.ps1 and
# prepare-deck-usb.ps1). Dot-sourced: it only defines functions, so it can be
# loaded and tested without elevation (tests/WriterCommon.Tests.ps1).
#
# ASCII only: Windows PowerShell 5.1 reads a script with no BOM as ANSI.

# What a writer throws when the app has asked it to stop. The app's monitor
# (writer-monitor.ts) knows the same string.
$script:BootibleCancelSentinel = "BOOTIBLE_CANCELLED"

# The largest file FAT32 can hold: 4 GB less one byte.
$script:Fat32MaxFileBytes = [long]4294967295

# One string that tells a disk from every other. The app builds the same string
# when it lists the drives (DISK_ID_PS in usb.ts) and passes it as -ExpectDiskId.
function Get-DiskIdentity($Disk) {
    return "$($Disk.UniqueId)|$($Disk.SerialNumber)|$($Disk.FriendlyName)|$($Disk.Size)"
}

# Stop unless the disk at this number is a USB disk and, when the app named one,
# the very drive the person confirmed. Windows hands a freed disk number to the
# next drive plugged in, so this runs straight before the erase.
function Assert-ExpectedDisk {
    param([int]$Number, [string]$ExpectId)
    $now = Get-Disk -Number $Number -ErrorAction SilentlyContinue
    if (-not $now) { throw "Disk $Number is no longer connected. Nothing was erased." }
    if ($now.BusType -ne "USB") { throw "Disk $Number is $($now.BusType), not USB. Nothing was erased." }
    if ($ExpectId -and (Get-DiskIdentity $now) -ne $ExpectId) {
        throw "The drive at disk $Number is not the one that was chosen. Nothing was erased."
    }
    return $now
}

function Test-CancelRequested {
    param([string]$CancelFile)
    return [bool]($CancelFile -and (Test-Path -LiteralPath $CancelFile))
}

# Build one Windows command line from arguments. An argument with a space is
# quoted, and backslashes before the closing quote are doubled, because a single
# one there would escape the quote ("C:\my dir\" reads as an unfinished string).
function Join-NativeArguments {
    param([string[]]$ArgumentList)
    $parts = foreach ($arg in $ArgumentList) {
        if ($arg -eq "") {
            '""'
        } elseif ($arg -notmatch '[\s"]') {
            $arg
        } else {
            $escaped = $arg -replace '(\\*)"', '$1$1\"'
            $escaped = $escaped -replace '(\\+)$', '$1$1'
            '"' + $escaped + '"'
        }
    }
    return ($parts -join " ")
}

# Run a program and wait for it, looking for the cancel file while it runs. On a
# cancel the program and its children are ended and the cancel sentinel is
# thrown. Otherwise returns the program's exit code.
#
# robocopy and dism can run for many minutes; without this a cancel was only seen
# after they returned, and never if they did not return at all.
function Invoke-CancellableProcess {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$ArgumentList = @(),
        [string]$CancelFile,
        [int]$PollMs = 500
    )
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $FilePath
    $info.Arguments = Join-NativeArguments $ArgumentList
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $process = [System.Diagnostics.Process]::Start($info)
    try {
        while (-not $process.WaitForExit($PollMs)) {
            if (Test-CancelRequested $CancelFile) {
                # /T ends the children too (dism starts DismHost.exe). Started as
                # a process, not with "&": under Windows PowerShell 5.1 a native
                # command's error output becomes a terminating error.
                $kill = New-Object System.Diagnostics.ProcessStartInfo
                $kill.FileName = "taskkill.exe"
                $kill.Arguments = "/PID $($process.Id) /T /F"
                $kill.UseShellExecute = $false
                $kill.CreateNoWindow = $true
                $killer = [System.Diagnostics.Process]::Start($kill)
                $killer.WaitForExit(10000) | Out-Null
                $killer.Dispose()
                $process.WaitForExit(10000) | Out-Null
                throw $script:BootibleCancelSentinel
            }
        }
        return $process.ExitCode
    } finally {
        $process.Dispose()
    }
}

# robocopy's exit code is a set of flags; 8 and above mean files were not copied.
function Test-RobocopyFailed {
    param([int]$ExitCode)
    return ($ExitCode -ge 8)
}

# Decide how the Windows image in an ISO's "sources" folder reaches a FAT32 stick:
#   wim          install.wim: split onto the stick (it is over 4 GB on current ISOs)
#   esd-copy     install.esd that fits: copied as it is, Windows Setup reads it
#   esd-convert  install.esd over the limit: converted to a wim first, then split
# Media Creation Tool ISOs carry install.esd; Microsoft's direct downloads carry
# install.wim. Throws when the folder holds neither, before anything is erased.
function Get-InstallImagePlan {
    param(
        [Parameter(Mandatory)][string]$SourcesDir,
        [long]$MaxFileBytes = $script:Fat32MaxFileBytes
    )
    $wim = Join-Path $SourcesDir "install.wim"
    $esd = Join-Path $SourcesDir "install.esd"
    if (Test-Path -LiteralPath $wim) {
        return @{ Kind = "wim"; Path = $wim; Size = (Get-Item -LiteralPath $wim).Length }
    }
    if (Test-Path -LiteralPath $esd) {
        $size = (Get-Item -LiteralPath $esd).Length
        $kind = if ($size -le $MaxFileBytes) { "esd-copy" } else { "esd-convert" }
        return @{ Kind = $kind; Path = $esd; Size = $size }
    }
    throw "This file is not a Windows install ISO: it has no sources\install.wim or sources\install.esd. Choose a different ISO."
}

# The layout the app decided for this stick: a media plan from
# packages/core/src/media-plan.ts, without the file text (the app stages the
# files in -BundleDir). Read before anything is erased. Throws when the plan is
# missing or names a stick, table or file system this script cannot write.
function Read-MediaPlan {
    param(
        [string]$PlanFile,
        [Parameter(Mandatory)][string]$Media,
        [Parameter(Mandatory)][string]$Table
    )
    if (-not $PlanFile -or -not (Test-Path -LiteralPath $PlanFile)) {
        throw "The app did not give the writer a plan for this USB drive, so nothing was written. Try again, and if it happens again, reinstall bootible."
    }
    $plan = Get-Content -LiteralPath $PlanFile -Raw | ConvertFrom-Json
    $problem = $null
    if ($plan.media -ne $Media) { $problem = "it is for '$($plan.media)', not '$Media'" }
    elseif ($plan.table -ne $Table) { $problem = "its partition table '$($plan.table)' is not '$Table'" }
    elseif (-not $script:FileSystemNames.ContainsKey([string]$plan.partition.filesystem)) {
        $problem = "its file system '$($plan.partition.filesystem)' is not one Windows can make here"
    }
    elseif ([string]$plan.partition.label -notmatch '^[A-Z0-9_]{1,11}$') {
        $problem = "its drive label '$($plan.partition.label)' is not 1 to 11 capital letters, digits or underscores"
    }
    if ($problem) { throw "The plan for this USB drive can't be written, so nothing was written: $problem." }
    return $plan
}

# Windows' name for each file system a media plan can name.
$script:FileSystemNames = @{ fat32 = "FAT32"; exfat = "exFAT" }

function Get-PlanFileSystem($Plan) { $script:FileSystemNames[[string]$Plan.partition.filesystem] }
