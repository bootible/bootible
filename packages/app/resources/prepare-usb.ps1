#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Build a bootible zero-touch install USB for the ROG Ally.

.DESCRIPTION
    Resolves a Windows 11 ISO (an existing one, or downloaded from Microsoft via
    Fido), fetches the MediaTek MT7922 WiFi driver, formats a USB stick you
    select, lays down the Windows installer, and copies the bootible bundle
    (autounattend.xml + bootstrap + config + WiFi) onto it.

    The ISO may carry install.wim (Microsoft's direct download) or install.esd
    (the Media Creation Tool). An install.esd over FAT32's 4 GB file limit is
    converted to a wim first, which takes a while and needs free disk space.

    SAFETY: this ERASES the chosen USB. It only ever lists removable USB disks,
    never auto-picks, and requires you to type ERASE to confirm. Supports
    -WhatIf to print the plan without touching anything.

    HARDWARE-GATED: this performs real disk + media operations that can only be
    validated by building a stick and booting an Ally -- it is not unit-tested.

    KNOWN FOLLOW-UP: Windows 11 25H2's "ConX" setup path can drop oobeSystem
    passes from answer files. If you hit that, build with Rufus 4.14 (handles it)
    or inject winpeshl.ini into boot.wim -- not yet automated here.

.PARAMETER BundleDir
    Folder the app wrote the bundle into (autounattend.xml + sources/$OEM$/...).

.PARAMETER IsoPath
    Path to an existing Windows 11 ISO. If omitted, Fido downloads one.

.PARAMETER IsoSavePath
    Where a downloaded ISO is kept so the app can use it again. Without it the
    download goes to Temp. The file only appears there once the download is
    complete.

.PARAMETER DriverPath
    Folder containing the extracted MT7922 driver (.inf/.sys). If omitted, the
    Microsoft Update Catalog is searched (best-effort) by DriverQuery.

.PARAMETER DiskNumber
    Target USB disk number. If omitted, you're shown the list and prompted.

.PARAMETER PlanFile
    The stick's media plan from the app (packages/core/src/media-plan.ts): the
    file system, label and size cap of the BOOTIBLE drive, the size of the
    install image's parts and where the WiFi driver goes. Required.

.PARAMETER ProgressFile
    When set, append one NDJSON progress object per step ({pct,message,status})
    so the bootible app can render a live progress bar while this runs hidden
    and elevated. Without it, the script just prints to the console.

.EXAMPLE
    .\prepare-usb.ps1 -BundleDir C:\temp\bundle -IsoPath D:\Win11.iso
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = "High")]
param(
    [string]$BundleDir = $PSScriptRoot,
    [string]$IsoPath,
    [string]$IsoSavePath,
    [string]$DriverPath,
    [int]$DiskNumber = -1,
    [string]$PlanFile,
    [string]$DriverQuery = "MediaTek Wi-Fi 6E MT7922",
    [string]$ProgressFile,
    # When this file appears, stop at the next safe point (see Stop-IfCancelled).
    [string]$CancelFile,
    [string]$IsoRel = "Latest",
    [string]$IsoEd = "Home/Pro",
    [string]$IsoLang = "English (United Kingdom)",
    [string]$IsoArch = "x64",
    [switch]$Force
)

$ErrorActionPreference = "Stop"
# robocopy/dism/format return non-zero success codes; don't let PS 7.4+ treat
# those native exit codes as terminating errors.
$PSNativeCommandUseErrorActionPreference = $false

# Cancel-aware process runner, robocopy exit codes, the install image plan.
. (Join-Path $PSScriptRoot "writer-common.ps1")

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Warn($msg) { Write-Host "  ! $msg" -ForegroundColor Yellow }

# Emit a progress line the app tails (when -ProgressFile is set) and echo to the
# console. status is "running" | "done" | "error".
function Send-Progress {
    param([int]$Pct, [string]$Message, [string]$Status = "running")
    Write-Step $Message
    if ($ProgressFile) {
        $line = @{ pct = $Pct; message = $Message; status = $Status } | ConvertTo-Json -Compress
        # AppendAllText writes UTF-8 with NO BOM on every PowerShell version -- so
        # the app never sees a BOM-corrupted first line (Win PowerShell 5.1's
        # Add-Content -Encoding utf8 prepends one).
        [System.IO.File]::AppendAllText($ProgressFile, $line + [Environment]::NewLine)
    }
}

# Cooperative cancel. The bootible app can't stop this elevated process itself, so
# it creates the -CancelFile. It is looked for between steps, on each download
# tick, and while robocopy or dism runs (Invoke-CancellableProcess ends them).
# The format is the one step that is never interrupted. A cancel throws a
# sentinel that the handler below reports as "cancelled" instead of "error".
$script:DriveErased = $false
$script:ConvertedImageDir = $null
function Stop-IfCancelled {
    if (Test-CancelRequested $CancelFile) { throw $script:BootibleCancelSentinel }
}
function Send-Cancelled {
    if ($script:DriveErased) {
        Send-Progress 0 "Cancelled. The USB drive was erased and is not finished, so write it again before you use it." "cancelled"
    } else {
        Send-Progress 0 "Cancelled. The USB drive was not changed." "cancelled"
    }
}

# --- 1. Windows ISO -------------------------------------------------------
function Resolve-WindowsIso {
    if ($IsoPath -and (Test-Path $IsoPath)) {
        Write-Step "Using provided ISO: $IsoPath"
        return (Resolve-Path $IsoPath).Path
    }
    Send-Progress 3 "Asking Microsoft for a download link (Fido): $IsoRel $IsoEd $IsoLang $IsoArch"
    $fido = Join-Path $env:TEMP ("bootible-fido-{0}.ps1" -f [guid]::NewGuid().ToString("N").Substring(0, 12))
    Invoke-WebRequest "https://github.com/pbatard/Fido/raw/master/Fido.ps1" -OutFile $fido
    # Fido prints a genuine microsoft.com download URL for the chosen edition.
    # Capture ALL streams (*>&1) -- Fido reports errors via Write-Host, which 2>&1
    # misses, so the failure reason would otherwise come back empty.
    # Fido matches -Lang as a regex against each name and takes the first hit, so
    # "Portuguese" would pick "Brazilian Portuguese". Anchor it to the whole name
    # (Fido escapes the parentheses itself).
    try {
        $fidoOut = & $fido -Win "11" -Rel $IsoRel -Ed $IsoEd -Lang "^$IsoLang$" -Arch $IsoArch -GetUrl *>&1
    } finally {
        Remove-Item $fido -Force -ErrorAction SilentlyContinue
    }
    $url = $fidoOut | Where-Object { "$_" -match "^https" } | Select-Object -First 1
    if (-not $url) {
        $reason = (($fidoOut | Out-String).Trim() -replace '\s*\r?\n\s*', ' ').TrimEnd('.')
        # The app matches on this opening and writes the message people see, with
        # a button to Microsoft's download page. What follows the colon is Fido's
        # own text and is shown under "Show details".
        throw "Couldn't get a download link from Microsoft: $reason"
    }
    $url = "$url"
    $iso = if ($IsoSavePath) { $IsoSavePath } else { Join-Path $env:TEMP "Win11.iso" }
    New-Item -ItemType Directory -Force -Path (Split-Path $iso -Parent) | Out-Null
    # Anything already at that path is not a finished download the app chose to use.
    Remove-Item $iso -Force -ErrorAction SilentlyContinue

    # Download asynchronously so we can report live progress (BytesTransferred /
    # BytesTotal) as it runs, mapped onto the 4..40 band of the overall bar.
    Send-Progress 4 "Downloading the Windows 11 ISO (several GB)..."
    $job = Start-BitsTransfer -Source $url -Destination $iso -Asynchronous -DisplayName "bootible-iso"
    try {
        while ($job.JobState -eq "Connecting" -or $job.JobState -eq "Transferring") {
            Stop-IfCancelled
            $total = [double]$job.BytesTotal
            # Until BITS knows the size it reports the largest UInt64, which read as
            # "0 / 17179869184 GB" on a real download. Say nothing until it knows.
            if ($total -gt 0 -and $job.BytesTotal -ne [UInt64]::MaxValue) {
                $done = [double]$job.BytesTransferred
                $pct = [int](4 + ($done / $total) * 36)
                $gb = [math]::Round($done / 1GB, 1)
                $tgb = [math]::Round($total / 1GB, 1)
                Send-Progress $pct "Downloading Windows 11 ISO -- $gb / $tgb GB"
            }
            Start-Sleep -Seconds 2
        }
        if ($job.JobState -ne "Transferred") {
            throw "ISO download did not complete (state: $($job.JobState); $($job.ErrorDescription))."
        }
        Complete-BitsTransfer -BitsJob $job
    } catch {
        Remove-BitsTransfer -BitsJob $job -ErrorAction SilentlyContinue
        throw
    }
    return $iso
}

# --- 2. MT7922 WiFi driver -------------------------------------------------
function Resolve-Driver {
    if ($DriverPath -and (Test-Path $DriverPath)) {
        Write-Step "Using provided driver: $DriverPath"
        return (Resolve-Path $DriverPath).Path
    }
    Write-Step "Searching the Microsoft Update Catalog for: $DriverQuery"
    $dest = Join-Path $env:TEMP "bootible-mt7922"
    $script:DriverTempDir = $dest
    try {
        $search = Invoke-WebRequest "https://www.catalog.update.microsoft.com/Search.aspx?q=$([uri]::EscapeDataString($DriverQuery))" -UseBasicParsing
        $id = ([regex]::Match($search.Content, 'updateIDs=.*?"([0-9a-f-]{36})"')).Groups[1].Value
        if (-not $id) { $id = ([regex]::Match($search.Content, '([0-9a-f-]{36})_link')).Groups[1].Value }
        if (-not $id) { throw "no catalog result parsed" }
        $body = "updateIDs=[{`"size`":0,`"updateID`":`"$id`"}]"
        $dl = Invoke-WebRequest "https://www.catalog.update.microsoft.com/DownloadDialog.aspx" -Method Post -Body $body -UseBasicParsing
        $cabUrl = ([regex]::Match($dl.Content, "(https?://[^']*\.(cab|msu))")).Groups[1].Value
        if (-not $cabUrl) { throw "no download URL parsed" }
        New-Item -ItemType Directory -Force -Path $dest | Out-Null
        $cab = Join-Path $dest "driver.cab"
        Start-BitsTransfer -Source $cabUrl -Destination $cab
        & expand.exe $cab -F:* $dest | Out-Null
        return $dest
    } catch {
        throw "Could not fetch the driver from the catalog ($_). Download the MT7922 / RZ616 (PCI\VEN_14C3&DEV_0616) driver yourself and pass it with -DriverPath."
    }
}

# --- 3. Pick + confirm the USB --------------------------------------------
function Select-UsbDisk {
    $disks = Get-Disk | Where-Object { $_.BusType -eq "USB" }
    if (-not $disks) { throw "No removable USB disk found. Plug one in." }

    Write-Host ""
    Write-Host "Removable USB disks:" -ForegroundColor White
    $disks | Format-Table Number, FriendlyName,
        @{ n = "SizeGB"; e = { [math]::Round($_.Size / 1GB, 1) } }, PartitionStyle | Out-Host

    if ($DiskNumber -lt 0) { $DiskNumber = [int](Read-Host "Enter the USB disk Number to ERASE") }
    $disk = $disks | Where-Object Number -EQ $DiskNumber
    if (-not $disk) { throw "Disk $DiskNumber is not in the removable-USB list above -- refusing to touch it." }

    $label = "disk $DiskNumber ($($disk.FriendlyName), $([math]::Round($disk.Size / 1GB, 1)) GB)"
    if (-not $Force) {
        if ((Read-Host "This ERASES $label. Type ERASE to continue") -ne "ERASE") { throw "Aborted." }
    }
    return $disk
}

# --- 4. Format the USB (GPT + FAT32 for UEFI) ------------------------------
function Format-UsbDisk($disk) {
    if (-not $PSCmdlet.ShouldProcess("disk $($disk.Number) ($($disk.FriendlyName))", "ERASE and format")) {
        return $null
    }
    Write-Step "Erasing and formatting disk $($disk.Number)..."
    Clear-Disk -Number $disk.Number -RemoveData -RemoveOEM -Confirm:$false
    # Clear-Disk leaves the existing partition style in place, so the disk is
    # still "initialized" -- Initialize-Disk would then fail. Only initialize a
    # RAW disk; if it survived as MBR, convert it; if already GPT, leave it.
    $cleared = Get-Disk -Number $disk.Number
    if ($cleared.PartitionStyle -eq "RAW") {
        Initialize-Disk -Number $disk.Number -PartitionStyle GPT -Confirm:$false
    } elseif ($cleared.PartitionStyle -ne "GPT") {
        Set-Disk -Number $disk.Number -PartitionStyle GPT
    }
    # The plan's file system (FAT32, which UEFI boots) and size cap (32 GB, the
    # largest FAT32 volume Windows makes, ample for install media: install.wim is
    # split below to dodge FAT32's 4 GB file limit).
    $cap = $script:MediaPlan.partition.maxBytes
    if ($cap) {
        $part = New-Partition -DiskNumber $disk.Number -Size ([math]::Min($disk.Size, [int64]$cap)) -AssignDriveLetter
    } else {
        $part = New-Partition -DiskNumber $disk.Number -UseMaximumSize -AssignDriveLetter
    }
    Format-Volume -Partition $part -FileSystem (Get-PlanFileSystem $script:MediaPlan) -NewFileSystemLabel $script:MediaPlan.partition.label -Confirm:$false | Out-Null
    return "$($part.DriveLetter):"
}

# --- 5. The Windows image, and getting it onto FAT32 ------------------------
# Look inside the ISO before anything is erased: say now if it is not a Windows
# install ISO, and convert an install.esd that is too big for FAT32 into a wim
# that can be split. Returns the plan from Get-InstallImagePlan, with WimPath set
# when a converted copy was made.
function Resolve-InstallImage($iso) {
    $mount = Mount-DiskImage -ImagePath $iso -PassThru
    try {
        $src = ($mount | Get-Volume).DriveLetter + ":"
        $plan = Get-InstallImagePlan -SourcesDir "$src\sources"
        if ($plan.Kind -eq "esd-convert") {
            $plan.WimPath = Convert-EsdToWim $plan.Path $plan.Size
        }
        return $plan
    } finally {
        Dismount-DiskImage -ImagePath $iso | Out-Null
    }
}

# dism cannot split an esd, so each edition in it is exported into one wim.
# The editions keep their order, so the edition the answer file picks is the same.
function Convert-EsdToWim($esd, [long]$esdSize) {
    $dir = Join-Path $env:TEMP "bootible-install-image"
    Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $script:ConvertedImageDir = $dir

    # A wim is larger than the esd it came from: ask for twice the esd's size.
    $root = [System.IO.Path]::GetPathRoot($dir)
    $free = (New-Object System.IO.DriveInfo $root).AvailableFreeSpace
    $need = 2 * $esdSize
    if ($free -lt $need) {
        $needGb = [math]::Ceiling($need / 1GB)
        $freeGb = [math]::Floor($free / 1GB)
        throw "Not enough free space on $root to prepare this ISO: $needGb GB needed, $freeGb GB free. Free some space and try again."
    }

    $count = @(Get-WindowsImage -ImagePath $esd).Count
    if ($count -lt 1) { throw "Couldn't read the Windows image in this ISO." }
    $wim = Join-Path $dir "install.wim"
    for ($i = 1; $i -le $count; $i++) {
        Stop-IfCancelled
        Send-Progress 41 "Converting the Windows image so it fits on the USB drive -- part $i of $count (this takes a while)"
        $code = Invoke-CancellableProcess -FilePath "dism.exe" -CancelFile $CancelFile -ArgumentList @(
            "/Export-Image", "/SourceImageFile:$esd", "/SourceIndex:$i",
            "/DestinationImageFile:$wim", "/Compress:max", "/CheckIntegrity")
        if ($code -ne 0) { throw "Converting the Windows image failed (dism exit code $code)." }
    }
    return $wim
}

# --- 5b. Lay down Windows media (split the image onto FAT32) -----------------
function Copy-WindowsMedia($iso, $usb, $image) {
    Write-Step "Mounting ISO and copying Windows media..."
    $mount = Mount-DiskImage -ImagePath $iso -PassThru
    try {
        $src = ($mount | Get-Volume).DriveLetter + ":"
        # Everything except the image that is split below. Two retries, two seconds
        # apart: robocopy's own default is a million retries thirty seconds apart,
        # which on a file that can never be copied is a hang.
        $skip = @("install.wim")
        if ($image.Kind -eq "esd-convert") { $skip += "install.esd" }
        $copyArgs = @("$src\", "$usb\", "/E", "/XF") + $skip + @("/R:2", "/W:2", "/NFL", "/NDL", "/NJH", "/NJS")
        $code = Invoke-CancellableProcess -FilePath "robocopy.exe" -ArgumentList $copyArgs -CancelFile $CancelFile
        if (Test-RobocopyFailed $code) {
            throw "Copying the Windows files to the USB drive failed (robocopy exit code $code). Check the drive and try again."
        }

        $wim = $null
        if ($image.Kind -eq "wim") { $wim = "$src\sources\install.wim" }
        if ($image.Kind -eq "esd-convert") { $wim = $image.WimPath }
        if ($wim) {
            Send-Progress 70 "Splitting the Windows image onto the USB drive..."
            $code = Invoke-CancellableProcess -FilePath "dism.exe" -CancelFile $CancelFile -ArgumentList @(
                "/Split-Image", "/ImageFile:$wim", "/SWMFile:$usb\sources\install.swm", "/FileSize:$($script:MediaPlan.windowsInstaller.splitMb)")
            if ($code -ne 0) { throw "Splitting the Windows image onto the USB drive failed (dism exit code $code)." }
        }
    } finally {
        Dismount-DiskImage -ImagePath $iso | Out-Null
    }
}

# --- 6. Stage driver + bundle ---------------------------------------------
function Copy-Driver($driverDir, $usb) {
    $into = $script:MediaPlan.wifiDriver.into -replace '/', '\'
    Write-Step "Staging the WiFi driver into $into..."
    $dest = Join-Path $usb $into
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Copy-Item "$driverDir\*" $dest -Recurse -Force
}

function Copy-Bundle($usb) {
    Write-Step "Copying the bootible bundle..."
    # Merges autounattend.xml to the root and sources/$OEM$/... into sources\.
    $code = Invoke-CancellableProcess -FilePath "robocopy.exe" -CancelFile $CancelFile -ArgumentList @(
        "$BundleDir", "$usb", "/E", "/R:2", "/W:2", "/NFL", "/NDL", "/NJH", "/NJS")
    if (Test-RobocopyFailed $code) {
        throw "Copying your setup to the USB drive failed (robocopy exit code $code). Check the drive and try again."
    }
}

# --- main ------------------------------------------------------------------
if (-not (Test-Path $BundleDir)) { throw "BundleDir not found: $BundleDir" }

try {
    $script:MediaPlan = Read-MediaPlan -PlanFile $PlanFile -Media "rog-ally-usb" -Table "new-gpt"
    if (-not $script:MediaPlan.windowsInstaller) { throw "The plan for this USB drive has no Windows installer, so nothing was written." }
    Send-Progress 2 "Resolving the Windows 11 ISO..."
    $iso = Resolve-WindowsIso
    Stop-IfCancelled
    Send-Progress 41 "Checking the Windows ISO..."
    $image = Resolve-InstallImage $iso
    Stop-IfCancelled
    Send-Progress 42 "Resolving the WiFi driver..."
    # Non-fatal: if the driver can't be fetched, the install still completes --
    # WiFi just won't work during setup, so connect it after first boot.
    $driver = $null
    try {
        $driver = Resolve-Driver
    } catch {
        Send-Progress 42 "WiFi driver not fetched -- continuing without it (connect WiFi after first boot). $($_.Exception.Message)"
    }
    Stop-IfCancelled
    Send-Progress 46 "Selecting the USB disk..."
    $disk = Select-UsbDisk
    # Last chance to stop with the drive untouched.
    Stop-IfCancelled
    Send-Progress 50 "Erasing and formatting the USB..."
    $script:DriveErased = $true
    $usb = Format-UsbDisk $disk
    if (-not $usb) { Write-Warn "WhatIf: stopping before any writes."; return }

    Stop-IfCancelled
    Send-Progress 55 "Copying Windows media (this takes a few minutes)..."
    Copy-WindowsMedia $iso $usb $image
    Stop-IfCancelled
    if ($driver -and $script:MediaPlan.wifiDriver) {
        Send-Progress 88 "Staging the WiFi driver..."
        Copy-Driver $driver $usb
    } else {
        Send-Progress 88 "Skipping WiFi driver (not fetched) -- connect WiFi after first boot."
    }
    Stop-IfCancelled
    Send-Progress 95 "Copying the bootible bundle..."
    Copy-Bundle $usb

    Write-Host ""
    Send-Progress 100 "Done. Boot the Ally from $usb to wipe, install and configure it." "done"
} catch {
    if ($_.Exception.Message -eq $script:BootibleCancelSentinel) {
        Send-Cancelled
        return
    }
    Send-Progress 0 $_.Exception.Message "error"
    throw
} finally {
    # The converted image is several GB: never leave it behind.
    if ($script:ConvertedImageDir) {
        Remove-Item $script:ConvertedImageDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($script:DriverTempDir) {
        Remove-Item $script:DriverTempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
