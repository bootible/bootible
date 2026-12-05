#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Build a bootible zero-touch install USB for the ROG Ally.

.DESCRIPTION
    Resolves a Windows 11 ISO (an existing one, or downloaded from Microsoft via
    Fido), fetches the MediaTek MT7922 WiFi driver, formats a USB stick you
    select, lays down the Windows installer, and copies the bootible bundle
    (autounattend.xml + bootstrap + config + WiFi) onto it.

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

.PARAMETER DriverPath
    Folder containing the extracted MT7922 driver (.inf/.sys). If omitted, the
    Microsoft Update Catalog is searched (best-effort) by DriverQuery.

.PARAMETER DiskNumber
    Target USB disk number. If omitted, you're shown the list and prompted.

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
    [string]$DriverPath,
    [int]$DiskNumber = -1,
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
# it creates the -CancelFile; this checks for it ONLY at points where stopping
# leaves nothing half-done (between steps, and on each download tick) -- never in
# the middle of a format, a copy or a raw write. It throws a sentinel that the
# handler below reports as "cancelled" instead of "error".
$script:DriveErased = $false
function Stop-IfCancelled {
    if ($CancelFile -and (Test-Path -LiteralPath $CancelFile)) { throw "BOOTIBLE_CANCELLED" }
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
    $fido = Join-Path $env:TEMP "Fido.ps1"
    Invoke-WebRequest "https://github.com/pbatard/Fido/raw/master/Fido.ps1" -OutFile $fido
    # Fido prints a genuine microsoft.com download URL for the chosen edition.
    # Capture ALL streams (*>&1) -- Fido reports errors via Write-Host, which 2>&1
    # misses, so the failure reason would otherwise come back empty.
    # Fido matches -Lang as a regex against each name and takes the first hit, so
    # "Portuguese" would pick "Brazilian Portuguese". Anchor it to the whole name
    # (Fido escapes the parentheses itself).
    $fidoOut = & $fido -Win "11" -Rel $IsoRel -Ed $IsoEd -Lang "^$IsoLang$" -Arch $IsoArch -GetUrl *>&1
    $url = $fidoOut | Where-Object { "$_" -match "^https" } | Select-Object -First 1
    if (-not $url) {
        $reason = (($fidoOut | Out-String).Trim() -replace '\s*\r?\n\s*', ' ').TrimEnd('.')
        # Only blame Microsoft's anti-bot for its own errors: Sentinel, or the
        # 715-123130 "unable to complete your request" ban page.
        $hint = if ($reason -match 'Sentinel|715-123130|unable to complete your request') {
            "Microsoft's anti-bot is rejecting automated downloads, and it can block an IP for a while. Wait and retry, or download a Windows 11 ISO yourself and use 'Use a local ISO instead'."
        } else {
            "Pick a different Windows language and retry, or download a Windows 11 ISO yourself and use 'Use a local ISO instead'."
        }
        throw "Couldn't get a download link from Microsoft: $reason. $hint"
    }
    $url = "$url"
    $iso = Join-Path $env:TEMP "Win11.iso"

    # Download asynchronously so we can report live progress (BytesTransferred /
    # BytesTotal) as it runs, mapped onto the 4..40 band of the overall bar.
    Send-Progress 4 "Downloading the Windows 11 ISO (several GB)..."
    $job = Start-BitsTransfer -Source $url -Destination $iso -Asynchronous -DisplayName "bootible-iso"
    try {
        while ($job.JobState -eq "Connecting" -or $job.JobState -eq "Transferring") {
            Stop-IfCancelled
            $total = [double]$job.BytesTotal
            if ($total -gt 0) {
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
    # FAT32 is required for UEFI boot; Windows caps FAT32 volumes at 32 GB, which
    # is ample for install media (install.wim is split below to dodge FAT32's
    # 4 GB file limit).
    $sizeBytes = [math]::Min($disk.Size, 32GB)
    $part = New-Partition -DiskNumber $disk.Number -Size $sizeBytes -AssignDriveLetter
    Format-Volume -Partition $part -FileSystem FAT32 -NewFileSystemLabel "BOOTIBLE" -Confirm:$false | Out-Null
    return "$($part.DriveLetter):"
}

# --- 5. Lay down Windows media (split install.wim onto FAT32) ---------------
function Copy-WindowsMedia($iso, $usb) {
    Write-Step "Mounting ISO and copying Windows media..."
    $mount = Mount-DiskImage -ImagePath $iso -PassThru
    try {
        $src = ($mount | Get-Volume).DriveLetter + ":"
        # everything except install.wim (too big for FAT32)
        robocopy "$src\" "$usb\" /E /XF install.wim /NFL /NDL /NJH /NJS | Out-Null
        $wim = "$src\sources\install.wim"
        if (Test-Path $wim) {
            Write-Step "Splitting install.wim under the FAT32 4 GB limit..."
            & dism.exe /Split-Image /ImageFile:"$wim" /SWMFile:"$usb\sources\install.swm" /FileSize:3800 | Out-Null
        }
    } finally {
        Dismount-DiskImage -ImagePath $iso | Out-Null
    }
}

# --- 6. Stage driver + bundle ---------------------------------------------
function Copy-Driver($driverDir, $usb) {
    Write-Step 'Staging the WiFi driver into $WinPEDriver$\WiFi\...'
    $dest = Join-Path $usb '$WinPEDriver$\WiFi'
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Copy-Item "$driverDir\*" $dest -Recurse -Force
}

function Copy-Bundle($usb) {
    Write-Step "Copying the bootible bundle..."
    # Merges autounattend.xml to the root and sources/$OEM$/... into sources\.
    robocopy "$BundleDir" "$usb" /E /NFL /NDL /NJH /NJS | Out-Null
}

# --- main ------------------------------------------------------------------
if (-not (Test-Path $BundleDir)) { throw "BundleDir not found: $BundleDir" }

try {
    Send-Progress 2 "Resolving the Windows 11 ISO..."
    $iso = Resolve-WindowsIso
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
    Copy-WindowsMedia $iso $usb
    Stop-IfCancelled
    if ($driver) {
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
    if ($_.Exception.Message -eq "BOOTIBLE_CANCELLED") {
        Send-Cancelled
        return
    }
    Send-Progress 0 $_.Exception.Message "error"
    throw
}
