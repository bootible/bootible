#Requires -Modules Pester

BeforeAll {
    $script:Resources = Join-Path $PSScriptRoot "../packages/app/resources"
    . (Join-Path $script:Resources "writer-common.ps1")
}

Describe "Join-NativeArguments" {
    It "leaves plain arguments alone" {
        Join-NativeArguments @("I:\", "H:\", "/E", "/R:2") | Should -Be "I:\ H:\ /E /R:2"
    }

    It "quotes an argument with a space" {
        Join-NativeArguments @("C:\my dir\bundle", "H:") | Should -Be '"C:\my dir\bundle" H:'
    }

    It "doubles a backslash that would escape the closing quote" {
        Join-NativeArguments @("C:\my dir\") | Should -Be '"C:\my dir\\"'
    }

    It "keeps an empty argument" {
        Join-NativeArguments @("a", "", "b") | Should -Be 'a "" b'
    }
}

Describe "Test-RobocopyFailed" {
    It "treats <code> as success" -ForEach @(
        @{ code = 0 }, @{ code = 1 }, @{ code = 3 }, @{ code = 7 }
    ) {
        Test-RobocopyFailed $code | Should -BeFalse
    }

    It "treats <code> as a failure" -ForEach @(
        @{ code = 8 }, @{ code = 9 }, @{ code = 16 }
    ) {
        Test-RobocopyFailed $code | Should -BeTrue
    }
}

Describe "Get-InstallImagePlan" {
    BeforeEach {
        $script:Sources = Join-Path $TestDrive ("sources-" + [Guid]::NewGuid().ToString("N"))
        New-Item -ItemType Directory -Path $script:Sources | Out-Null
    }

    It "splits an install.wim" {
        Set-Content -LiteralPath (Join-Path $script:Sources "install.wim") -Value "wim"
        $plan = Get-InstallImagePlan -SourcesDir $script:Sources
        $plan.Kind | Should -Be "wim"
        $plan.Path | Should -Be (Join-Path $script:Sources "install.wim")
    }

    It "copies an install.esd that fits on FAT32" {
        Set-Content -LiteralPath (Join-Path $script:Sources "install.esd") -Value "12345"
        (Get-InstallImagePlan -SourcesDir $script:Sources -MaxFileBytes 100).Kind | Should -Be "esd-copy"
    }

    It "converts an install.esd that is over the FAT32 limit" {
        Set-Content -LiteralPath (Join-Path $script:Sources "install.esd") -Value ("x" * 200)
        $plan = Get-InstallImagePlan -SourcesDir $script:Sources -MaxFileBytes 100
        $plan.Kind | Should -Be "esd-convert"
        $plan.Size | Should -BeGreaterThan 100
    }

    It "prefers install.wim when both are there" {
        Set-Content -LiteralPath (Join-Path $script:Sources "install.wim") -Value "wim"
        Set-Content -LiteralPath (Join-Path $script:Sources "install.esd") -Value "esd"
        (Get-InstallImagePlan -SourcesDir $script:Sources).Kind | Should -Be "wim"
    }

    It "refuses a folder with no Windows image" {
        { Get-InstallImagePlan -SourcesDir $script:Sources } | Should -Throw "*not a Windows install ISO*"
    }

    It "uses the real FAT32 limit by default" {
        $script:Fat32MaxFileBytes | Should -Be 4294967295
    }
}

Describe "Invoke-CancellableProcess" -Skip:(-not $IsWindows -and $PSVersionTable.PSVersion.Major -ge 6) {
    It "returns the program's exit code" {
        Invoke-CancellableProcess -FilePath "cmd.exe" -ArgumentList @("/c", "exit 3") | Should -Be 3
    }

    It "runs to the end when no cancel is asked for" {
        $cancel = Join-Path $TestDrive "never.cancel"
        Invoke-CancellableProcess -FilePath "cmd.exe" -ArgumentList @("/c", "exit 0") -CancelFile $cancel | Should -Be 0
    }

    It "ends a running program when the cancel file appears, and throws the sentinel" {
        $cancel = Join-Path $TestDrive "stop.cancel"
        Set-Content -LiteralPath $cancel -Value ""
        $watch = [System.Diagnostics.Stopwatch]::StartNew()
        # ping waits about a minute; the cancel must cut that short.
        { Invoke-CancellableProcess -FilePath "ping.exe" -ArgumentList @("-n", "60", "127.0.0.1") -CancelFile $cancel -PollMs 200 } |
            Should -Throw "BOOTIBLE_CANCELLED"
        $watch.Elapsed.TotalSeconds | Should -BeLessThan 20
    }
}

Describe "the writer scripts" {
    It "<name> parses without errors" -ForEach @(
        @{ name = "prepare-usb.ps1" }, @{ name = "prepare-deck-usb.ps1" }, @{ name = "writer-common.ps1" }
    ) {
        $errors = $null
        [System.Management.Automation.Language.Parser]::ParseFile(
            (Join-Path $script:Resources $name), [ref]$null, [ref]$errors) | Out-Null
        $errors | Should -BeNullOrEmpty
    }

    It "<name> loads the shared helpers" -ForEach @(
        @{ name = "prepare-usb.ps1" }, @{ name = "prepare-deck-usb.ps1" }
    ) {
        Get-Content -Raw (Join-Path $script:Resources $name) | Should -Match 'writer-common\.ps1'
    }

    It "prepare-usb.ps1 never calls robocopy or dism without a cancel check" {
        $text = Get-Content -Raw (Join-Path $script:Resources "prepare-usb.ps1")
        # Every use goes through Invoke-CancellableProcess: no bare "robocopy " or
        # "& dism.exe" call is left.
        $text | Should -Not -Match '(?m)^\s*robocopy\s'
        $text | Should -Not -Match '&\s*dism\.exe'
    }

    It "prepare-usb.ps1 limits robocopy's retries" {
        $text = Get-Content -Raw (Join-Path $script:Resources "prepare-usb.ps1")
        ([regex]::Matches($text, '"robocopy\.exe"')).Count | Should -BeGreaterThan 0
        ([regex]::Matches($text, '/R:2')).Count | Should -Be ([regex]::Matches($text, '"robocopy\.exe"')).Count
    }

    It "prepare-deck-usb.ps1 looks for a cancel while it flashes" {
        $text = Get-Content -Raw (Join-Path $script:Resources "prepare-deck-usb.ps1")
        $loop = [regex]::Match($text, '(?s)while \(\(\$n = \$src\.Read.*?\$dev\.Flush\(\)').Value
        $loop | Should -Match 'Test-CancelRequested'
    }

    It "every .ps1 the writers load is shipped with the app" {
        $yml = Get-Content -Raw (Join-Path $PSScriptRoot "../packages/app/electron-builder.yml")
        $yml | Should -Match 'resources/writer-common\.ps1'
    }

    It "<name> reads its plan before it downloads or erases anything" -ForEach @(
        @{ name = "prepare-usb.ps1"; download = '$iso = Resolve-WindowsIso'; erase = '$usb = Format-UsbDisk $disk' },
        @{ name = "prepare-deck-usb.ps1"; download = '$job = Start-BitsTransfer'; erase = 'Clear-Disk -Number $DiskNumber' }
    ) {
        $text = Get-Content -Raw (Join-Path $script:Resources $name)
        $read = $text.IndexOf('Read-MediaPlan -PlanFile $PlanFile')
        $read | Should -BeGreaterThan 0
        # The main block's own calls, not the function definitions above it.
        $read | Should -BeLessThan $text.IndexOf($download)
        $read | Should -BeLessThan $text.IndexOf($erase)
    }

    It "<name> takes no layout value from anywhere but its plan" -ForEach @(
        @{ name = "prepare-usb.ps1" }, @{ name = "prepare-deck-usb.ps1" }
    ) {
        $text = Get-Content -Raw (Join-Path $script:Resources $name)
        $text | Should -Not -Match '-FileSystem (FAT32|exFAT)'
        $text | Should -Not -Match '-NewFileSystemLabel "'
        $text | Should -Not -Match '/FileSize:\d'
        $text | Should -Not -Match '32GB\)'
    }
}

Describe "Read-MediaPlan" {
    BeforeAll {
        # The same shape mediaPlanLayoutJson writes (packages/core/src/media-plan.ts).
        function New-PlanFile([hashtable]$Change = @{}) {
            $partition = [ordered]@{ label = "BOOTIBLE"; filesystem = "fat32"; gptType = "basic-data"; maxBytes = 34359738368 }
            $plan = [ordered]@{
                media = "rog-ally-usb"; base = $null; table = "new-gpt"; partition = $partition
                windowsInstaller = @{ splitMb = 3800 }; wifiDriver = @{ into = '$WinPEDriver$/WiFi' }; fileCount = 4
            }
            foreach ($k in $Change.Keys) {
                if ($k -like "partition.*") { $partition[$k.Substring(10)] = $Change[$k] } else { $plan[$k] = $Change[$k] }
            }
            $path = Join-Path $TestDrive ("plan-" + [Guid]::NewGuid().ToString("N") + ".json")
            $plan | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $path
            return $path
        }
    }

    It "reads the layout the app wrote" {
        $plan = Read-MediaPlan -PlanFile (New-PlanFile) -Media "rog-ally-usb" -Table "new-gpt"
        $plan.partition.label | Should -Be "BOOTIBLE"
        [int64]$plan.partition.maxBytes | Should -Be 34359738368
        $plan.windowsInstaller.splitMb | Should -Be 3800
        Get-PlanFileSystem $plan | Should -Be "FAT32"
    }

    It "names exFAT the way Windows does" {
        $plan = Read-MediaPlan -PlanFile (New-PlanFile @{ "partition.filesystem" = "exfat" }) -Media "rog-ally-usb" -Table "new-gpt"
        Get-PlanFileSystem $plan | Should -Be "exFAT"
    }

    It "refuses when there is no plan" {
        { Read-MediaPlan -PlanFile "" -Media "rog-ally-usb" -Table "new-gpt" } | Should -Throw "*did not give the writer a plan*"
        { Read-MediaPlan -PlanFile (Join-Path $TestDrive "missing.json") -Media "rog-ally-usb" -Table "new-gpt" } | Should -Throw "*did not give the writer a plan*"
    }

    It "refuses a plan for another stick" {
        { Read-MediaPlan -PlanFile (New-PlanFile) -Media "deck-reimage-usb" -Table "new-gpt" } | Should -Throw "*for 'rog-ally-usb', not 'deck-reimage-usb'*"
    }

    It "refuses a partition table the script does not make" {
        { Read-MediaPlan -PlanFile (New-PlanFile @{ table = "keep" }) -Media "rog-ally-usb" -Table "new-gpt" } | Should -Throw "*partition table 'keep'*"
    }

    It "refuses a file system Windows can't make here" {
        { Read-MediaPlan -PlanFile (New-PlanFile @{ "partition.filesystem" = "ext4" }) -Media "rog-ally-usb" -Table "new-gpt" } | Should -Throw "*file system 'ext4'*"
    }

    It "refuses a label that is not a FAT label" {
        { Read-MediaPlan -PlanFile (New-PlanFile @{ "partition.label" = "bootible stick" }) -Media "rog-ally-usb" -Table "new-gpt" } | Should -Throw "*drive label*"
    }
}
