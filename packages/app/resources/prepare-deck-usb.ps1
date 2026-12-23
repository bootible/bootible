<#
.SYNOPSIS
    Write a Steam Deck / SteamOS install USB: flash the (already-decompressed)
    recovery image to the stick, then append a small exFAT "BOOTIBLE" partition
    carrying the bootible payload (provision.sh + config.json + README).

.DESCRIPTION
    Mirrors prepare-usb.ps1 (Windows) for the Linux/Deck carrier validated on real
    hardware (see docs/v2/linux). The app fetches the recovery image from the open
    CDN index (steamdeck-images.steamos.cloud/recovery/) as a .img.zip and unzips
    it natively (Windows handles zip), then passes the raw .img here via -ImagePath.
    This script:
      1. confirms the target USB,
      2. takes it offline + raw-writes the .img (block-level, like dd),
      3. rewrites the GPT on the same handle so it spans the whole disk and
         carries a "BOOTIBLE" entry in the free space (deck-gpt.ps1),
      4. formats that partition exFAT,
      5. copies the payload bundle onto it.

    Run elevated. Destructive — it erases the chosen disk.

.PARAMETER ImagePath
    Path to the decompressed SteamOS recovery .img (the app decompresses .img.bz2).

.PARAMETER ImageSavePath
    With -ImageUrl: where the decompressed .img is kept so the app can use it
    again. Without it the image stays in Temp. The file only appears there once
    it is complete.

.PARAMETER DiskNumber
    Target USB disk number (Get-Disk). If omitted, USB disks are listed + prompted.

.PARAMETER PlanFile
    The stick's media plan from the app (packages/core/src/media-plan.ts): the
    image's sector size and the BOOTIBLE drive's file system and label. Required.
.PARAMETER BundleDir
    Folder with the bootible payload (the `bootible/` dir from buildDeckBundle).

.PARAMETER ProgressFile
    When set, append one NDJSON {pct,message,status} per step for the app to tail.

.EXAMPLE
    .\prepare-deck-usb.ps1 -ImagePath C:\temp\steamdeck-recovery.img -DiskNumber 5 -BundleDir C:\temp\bundle
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = "High")]
param(
    # Either a local decompressed .img (ImagePath) OR a .img.zip URL (ImageUrl,
    # downloaded + unzipped here). The app passes -ImageUrl from resolveDeckImage.
    [string]$ImagePath,
    [string]$ImageUrl,
    [string]$ImageSavePath,
    [int]$DiskNumber = -1,
    # The drive the person confirmed (Get-DiskIdentity). Another drive at that
    # number is refused.
    [string]$ExpectDiskId,
    [string]$BundleDir = $PSScriptRoot,
    [string]$PlanFile,
    [string]$ProgressFile,
    # When this file appears, stop at the next safe point (see Stop-IfCancelled).
    [string]$CancelFile,
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false

# GPT surgery (relocate the backup header to the disk end + add BOOTIBLE).
. (Join-Path $PSScriptRoot "deck-gpt.ps1")
# The cancel check and its sentinel.
. (Join-Path $PSScriptRoot "writer-common.ps1")

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Warn($msg) { Write-Host "  ! $msg" -ForegroundColor Yellow }

# Emit a progress line the app tails (NDJSON, UTF-8 no BOM) + echo to console.
function Send-Progress {
    param([int]$Pct, [string]$Message, [string]$Status = "running")
    Write-Step $Message
    if ($ProgressFile) {
        $line = @{ pct = $Pct; message = $Message; status = $Status } | ConvertTo-Json -Compress
        [System.IO.File]::AppendAllText($ProgressFile, $line + [Environment]::NewLine)
    }
}

# Cooperative cancel. The bootible app can't stop this elevated process itself, so
# it creates the -CancelFile. It is looked for between steps, on each download
# tick and between blocks of the raw write, never in the middle of a format or
# the partition table update. It throws a sentinel that the handler below
# reports as "cancelled" instead of "error".
$script:DriveErased = $false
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

trap {
    if ($_.Exception.Message -eq $script:BootibleCancelSentinel) {
        Send-Cancelled
    } else {
        Send-Progress 100 "Failed: $($_.Exception.Message)" "error"
    }
    break
}

# --- 0. Acquire the image (download + native unzip) when only a URL is given ----
$mediaPlan = Read-MediaPlan -PlanFile $PlanFile -Media "deck-reimage-usb" -Table "base-gpt-extended"
$imageSectorSize = [int]$mediaPlan.base.sectorSize

if (-not $ImagePath) {
    if (-not $ImageUrl) { throw "Provide -ImagePath or -ImageUrl." }
    $zip = if ($ImageSavePath) { "$ImageSavePath.zip" } else { Join-Path $env:TEMP "bootible-steamos.img.zip" }
    New-Item -ItemType Directory -Force -Path (Split-Path $zip -Parent) | Out-Null
    Remove-Item $zip -Force -ErrorAction SilentlyContinue
    Send-Progress 2 "Downloading SteamOS recovery image (several GB)..."
    $job = Start-BitsTransfer -Source $ImageUrl -Destination $zip -Asynchronous -DisplayName "bootible-deck-img"
    try {
        while ($job.JobState -eq "Connecting" -or $job.JobState -eq "Transferring") {
            Stop-IfCancelled
            $total = [double]$job.BytesTotal
            # Until BITS knows the size it reports the largest UInt64, which read as
            # "0 / 17179869184 GB" on a real download. Say nothing until it knows.
            if ($total -gt 0 -and $job.BytesTotal -ne [UInt64]::MaxValue) {
                $done = [double]$job.BytesTransferred
                $pct = [int](2 + ($done / $total) * 36)   # download → 2..38
                Send-Progress $pct ("Downloading image -- {0} / {1} GB" -f [math]::Round($done / 1GB, 1), [math]::Round($total / 1GB, 1))
            }
            Start-Sleep -Seconds 2
        }
        if ($job.JobState -ne "Transferred") { throw "Image download did not complete (state: $($job.JobState))." }
        Complete-BitsTransfer -BitsJob $job
    }
    catch { Remove-BitsTransfer -BitsJob $job -ErrorAction SilentlyContinue; throw }

    Stop-IfCancelled
    Send-Progress 39 "Decompressing the image (zip)..."
    $imgDir = if ($ImageSavePath) { "$ImageSavePath.extract" } else { Join-Path $env:TEMP "bootible-steamos-img" }
    Remove-Item $imgDir -Recurse -Force -ErrorAction SilentlyContinue
    Expand-Archive -Path $zip -DestinationPath $imgDir -Force   # native, no bz2 dep
    $ImagePath = (Get-ChildItem $imgDir -Filter *.img -Recurse | Select-Object -First 1).FullName
    Remove-Item $zip -Force -ErrorAction SilentlyContinue
    if (-not $ImagePath) { throw "No .img found in the downloaded archive." }
    if ($ImageSavePath) {
        # Kept for next time. A rename within one folder, so the kept file is
        # either whole or not there.
        Move-Item -LiteralPath $ImagePath -Destination $ImageSavePath -Force
        Remove-Item $imgDir -Recurse -Force -ErrorAction SilentlyContinue
        $ImagePath = $ImageSavePath
    }
    Send-Progress 46 ("Image ready: {0}" -f (Split-Path $ImagePath -Leaf))
}

# --- 1. Resolve target disk ----------------------------------------------------
if (-not (Test-Path $ImagePath)) { throw "Image not found: $ImagePath" }

if ($DiskNumber -lt 0) {
    $usb = Get-Disk | Where-Object { $_.BusType -eq "USB" }
    if (-not $usb) { throw "No USB disks found. Insert the stick and retry." }
    $usb | Format-Table Number, FriendlyName, @{n = "SizeGB"; e = { [math]::Round($_.Size / 1GB, 1) } }, BusType
    $DiskNumber = [int](Read-Host "Enter the target USB disk Number")
}

$disk = Assert-ExpectedDisk -Number $DiskNumber -ExpectId $ExpectDiskId
$sizeGb = [math]::Round($disk.Size / 1GB, 1)
# The recovery image's GPT is laid out for 512-byte sectors; a 4Kn stick can't boot it.
$sectorSize = [int]$disk.LogicalSectorSize
if ($sectorSize -ne $imageSectorSize) { throw "Disk $DiskNumber uses $sectorSize-byte sectors; the SteamOS image needs $imageSectorSize-byte sectors." }
$diskSectors = [uint64]([uint64]$disk.Size / $sectorSize)
if (-not $Force -and -not $PSCmdlet.ShouldProcess("Disk $DiskNumber ($($disk.FriendlyName), $sizeGb GB)", "ERASE and write SteamOS")) {
    throw "Cancelled."
}

# --- 2. Flash the recovery image (raw, block-level) ----------------------------
# Last chance to stop with the drive untouched. After this the drive is erased;
# a cancel during the raw write stops it between blocks, brings the disk back
# online and reports the drive as unfinished.
Stop-IfCancelled
$disk = Assert-ExpectedDisk -Number $DiskNumber -ExpectId $ExpectDiskId
$script:DriveErased = $true
Send-Progress 47 "Preparing disk $DiskNumber ($($disk.FriendlyName), $sizeGb GB)"
# Clear any existing layout so no volume locks the raw handle while we write the
# image's own partition table over it. Clear-Disk removes the partitions (and thus
# the mounted volumes), which is what actually frees the physical-drive handle.
Clear-Disk -Number $DiskNumber -RemoveData -RemoveOEM -Confirm:$false -ErrorAction SilentlyContinue
# Taking the disk offline is belt-and-suspenders for fixed / USB-HDD disks, but
# REMOVABLE flash media rejects it ("Not Supported -- Removable media cannot be set
# to offline"). Clear-Disk already dropped its volumes, so tolerate the failure and
# flash anyway rather than aborting the whole reimage.
Set-Disk -Number $DiskNumber -IsOffline $true -ErrorAction SilentlyContinue
Set-Disk -Number $DiskNumber -IsReadOnly $false -ErrorAction SilentlyContinue
# Belt-and-suspenders for removable media: dismount any volume Windows re-mounted
# between Clear-Disk and here, so the exclusive physical-drive handle can't be
# blocked by a lingering volume lock.
Get-Partition -DiskNumber $DiskNumber -ErrorAction SilentlyContinue |
    Get-Volume -ErrorAction SilentlyContinue |
    Where-Object { $_.DriveLetter } |
    ForEach-Object { & cmd /c "mountvol $($_.DriveLetter): /p" 2>$null }

$imgLen = (Get-Item $ImagePath).Length
Send-Progress 48 ("Flashing recovery image ({0} GB) -- this takes a while" -f [math]::Round($imgLen / 1GB, 1))

$src = [System.IO.File]::OpenRead($ImagePath)
$dev = New-Object System.IO.FileStream("\\.\PhysicalDrive$DiskNumber", [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
try {
    $buf = New-Object byte[] (4 * 1024 * 1024)
    $written = [long]0
    $lastPct = -1
    $stopped = $false
    while (($n = $src.Read($buf, 0, $buf.Length)) -gt 0) {
        # Between 4 MB blocks, so a cancel takes effect in about a second and not
        # after the whole image. The streams are closed in the finally below.
        if (Test-CancelRequested $CancelFile) { $stopped = $true; break }
        $dev.Write($buf, 0, $n)
        $written += $n
        # map the flash onto the 48..80 band of the overall bar
        $pct = [int](48 + ($written / $imgLen) * 32)
        if ($pct -ne $lastPct) {
            $lastPct = $pct
            Send-Progress $pct ("Flashing recovery image -- {0} / {1} GB" -f [math]::Round($written / 1GB, 1), [math]::Round($imgLen / 1GB, 1))
        }
    }
    $dev.Flush()

    if (-not $stopped) {
        # --- 3. Make the GPT span the disk + add the BOOTIBLE entry -------------
        # The image's GPT describes a disk the size of the IMAGE (backup header at
        # its end). Left like that, Windows sees a corrupt table and New-Partition
        # would re-initialise it, wiping SteamOS. Fix it on this raw handle before
        # Windows rescans, so Windows only ever formats a partition that already
        # exists.
        Send-Progress 82 "Extending the partition table to the whole disk"
        $plan = Invoke-GptRelocation -Stream $dev -DiskSectors $diskSectors -SectorSize $sectorSize -Label $mediaPlan.partition.label
    }
}
finally {
    $dev.Dispose(); $src.Dispose()
}
if ($stopped) {
    # Do not leave the disk offline: the next write has to be able to find it.
    Set-Disk -Number $DiskNumber -IsOffline $false -ErrorAction SilentlyContinue
    throw $script:BootibleCancelSentinel
}

# --- 4. Let Windows pick up the table + format the BOOTIBLE partition ----------
# Only matters if the offline toggle above actually took (fixed / USB-HDD); on
# removable media it was a no-op, so tolerate the "Not Supported" here too.
Set-Disk -Number $DiskNumber -IsOffline $false -ErrorAction SilentlyContinue
Update-Disk -Number $DiskNumber
Stop-IfCancelled
Send-Progress 86 "Formatting the $($mediaPlan.partition.label) payload partition ($(Get-PlanFileSystem $mediaPlan))"
$offset = [uint64]$plan.PartitionStartLba * $sectorSize
$part = $null
for ($i = 0; $i -lt 10 -and -not $part; $i++) {
    $part = Get-Partition -DiskNumber $DiskNumber -ErrorAction SilentlyContinue | Where-Object { [uint64]$_.Offset -eq $offset }
    if (-not $part) { Start-Sleep -Seconds 1; Update-Disk -Number $DiskNumber }
}
if (-not $part) { throw "Windows did not see the BOOTIBLE partition after the GPT update." }
# exFAT is readable by SteamOS recovery + installed SteamOS (validated).
Format-Volume -Partition $part -FileSystem (Get-PlanFileSystem $mediaPlan) -NewFileSystemLabel $mediaPlan.partition.label -Confirm:$false | Out-Null
if (-not $part.DriveLetter -or $part.DriveLetter -eq [char]0) {
    $part | Add-PartitionAccessPath -AssignDriveLetter
    $part = Get-Partition -DiskNumber $DiskNumber -PartitionNumber $part.PartitionNumber
}
$drive = "$($part.DriveLetter):"

# --- 5. Copy the payload bundle ------------------------------------------------
Stop-IfCancelled
Send-Progress 92 "Copying the bootible payload"
$payload = if (Test-Path (Join-Path $BundleDir "bootible")) { $BundleDir } else { $BundleDir }
Copy-Item -Path (Join-Path $payload "*") -Destination "$drive\" -Recurse -Force

Send-Progress 100 "Done. Boot the Deck from this USB (Volume Down + Power), run Wipe Device & Install SteamOS, then follow BOOTIBLE\bootible\README.txt." "done"
