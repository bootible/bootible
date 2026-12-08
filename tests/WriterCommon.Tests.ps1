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
}
