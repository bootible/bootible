import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  generateAppInstallerUpdate,
  generateTwoPassInstall,
  generateWingetSourceRepair,
  getWingetInstallCommands,
} from "./winget";

describe("generateWingetSourceRepair", () => {
  it("registers the winget source package only when it's missing", () => {
    const block = generateWingetSourceRepair("Write-Strip");
    expect(block).toContain("Get-AppxPackage Microsoft.Winget.Source");
    expect(block).toContain("cdn.winget.microsoft.com/cache/source.msix");
    expect(block).toContain("Add-AppxPackage");
    expect(block).toMatch(/if \(-not \(Get-AppxPackage Microsoft\.Winget\.Source/);
    expect(block).toContain("Write-Strip");
  });

  it("never aborts the script when the repair itself fails", () => {
    expect(generateWingetSourceRepair("Write-Bootible")).toMatch(/try \{[\s\S]*\} catch \{/);
  });
});

describe("generateAppInstallerUpdate", () => {
  it("DISM-provisions the latest App Installer for the Store source", () => {
    const block = generateAppInstallerUpdate("Write-Strip");
    expect(block).toContain("aka.ms/getwinget");
    expect(block).toContain("Add-AppxProvisionedPackage");
    expect(block).not.toContain("winget show");
  });

  // Seen on a real Ally: the update failed and left 216 MB in the temp folder.
  it("removes the downloaded bundle whether or not the update worked", () => {
    const block = generateAppInstallerUpdate("Write-Strip");
    expect(block).toMatch(/finally \{[\s\S]*Remove-Item -LiteralPath \$wgTmp/);
  });

  it("given a Store app to ask for, updates only when the Store source does not answer", () => {
    const block = generateAppInstallerUpdate("Write-Strip", "9PFHDD62MXS1");
    const probe = block.indexOf("winget show --id '9PFHDD62MXS1' --source msstore");
    expect(probe).toBeGreaterThan(0);
    expect(block).toMatch(/if \(\$LASTEXITCODE -eq 0\) \{[^}]*left as it is[^}]*\} else \{/);
    expect(block.indexOf("aka.ms/getwinget")).toBeGreaterThan(block.indexOf("} else {"));
  });

  // Seen on a real Ally: "winget search --id" found nothing for a Store product
  // id, so a working Store source was taken for a broken one every time.
  it("asks with show, which finds a Store app by its product id", () => {
    const block = generateAppInstallerUpdate("Write-Strip", "9NT1R1C2HH7J");
    expect(block).toContain("& winget show --id '9NT1R1C2HH7J' --source msstore");
    expect(block).not.toContain("winget search");
  });
});

describe("generateTwoPassInstall", () => {
  it("emits an elevated pass + defers admin-rejecting installs to next sign-in", () => {
    const block = generateTwoPassInstall(getWingetInstallCommands(["Spotify.Spotify"]), "$Root");
    expect(block).toContain("Spotify.Spotify");
    expect(block).toContain("$bootRetry"); // collects failures
    expect(block).toContain("RunOnce"); // deferred to next interactive logon
    expect(block).toContain("user-installs.ps1");
  });
  it("runs both passes out of System32, where the GeForce NOW installer crashes", () => {
    const block = generateTwoPassInstall(getWingetInstallCommands(["NVIDIA.GeForceNow"]), "$Root");
    const elevated = block.indexOf("Push-Location $env:TEMP");
    expect(elevated).toBeGreaterThan(-1);
    expect(elevated).toBeLessThan(block.indexOf("& winget install @a"));
    expect(block.indexOf("Pop-Location")).toBeGreaterThan(block.indexOf("& winget install @a"));
    // The deferred script starts in System32 too (RunOnce), so it moves first.
    const deferred = block.indexOf("$rLines += 'Set-Location $env:TEMP'");
    expect(deferred).toBeGreaterThan(-1);
    expect(deferred).toBeLessThan(block.indexOf("$rLines += ('& $wg install '"));
  });
  it("makes the RunOnce key before each write to it, since a fresh profile can lack it", () => {
    const block = generateTwoPassInstall(getWingetInstallCommands(["Spotify.Spotify"]), "$Root");
    const key = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce";
    // In the setup script itself.
    const guard = block.indexOf(
      `if (-not (Test-Path '${key}')) { New-Item -Path '${key}' -Force | Out-Null }`,
    );
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(block.indexOf(`New-ItemProperty -Path '${key}'`));
    // In the queue it writes, which sets RunOnce again after a failed try.
    const queued = block.indexOf(
      `$rLines += '  if (-not (Test-Path "${key}")) { New-Item -Path "${key}" -Force | Out-Null }'`,
    );
    expect(queued).toBeGreaterThan(-1);
    expect(queued).toBeLessThan(block.indexOf(`$rLines += '  New-ItemProperty -Path "${key}"`));
  });
  it("is empty when there's nothing to install", () => {
    expect(generateTwoPassInstall([], "$Root")).toBe("");
  });
  it("watches each install so one that never ends can't hold up the rest", () => {
    // An Ally's winget sat 14 minutes after VS Code had installed.
    const block = generateTwoPassInstall(getWingetInstallCommands(["A"]), "$Root");
    const dog = block.indexOf("-EncodedCommand', $bootWatch");
    const run = block.indexOf("& winget install @a");
    expect(dog).toBeGreaterThan(-1);
    expect(dog).toBeLessThan(run);
    expect(block.indexOf("Stop-Process -Id $bootDog.Id")).toBeGreaterThan(run);
    expect(block).toContain("Start-Sleep -Seconds 1200");
    expect(block).toContain("still going after 20 minutes");
  });
  // Seen on a real Ally: Chrome failed at sign-in too (winget exit 0x8a150011),
  // was never tried again, and the queue was gone, so nothing said it had failed.
  it("queues the sign-in installs again when one fails, three tries at most", () => {
    const block = generateTwoPassInstall(getWingetInstallCommands(["A"]), "$Root");
    const perApp = block.indexOf("$rLines += ('& $wg install '");
    const again = block.indexOf("$failed.Count -gt 0 -and $try -lt 3");
    expect(again).toBeGreaterThan(perApp);
    expect(block.slice(again)).toContain("BootibleUserInstall");
    expect(block).toContain("Stopped after 3 tries. Not installed:");
    // A new queue starts its count again.
    expect(block.indexOf("Remove-Item -LiteralPath $rTries")).toBeLessThan(
      block.indexOf("Set-Content -Path $rScript"),
    );
  });
  it("does not queue a sign-in run when the launcher finishes the installs itself", () => {
    const block = generateTwoPassInstall(
      getWingetInstallCommands(["A"]),
      "$Root",
      "Write-Strip",
      "launcher",
    );
    expect(block).not.toContain("BootibleUserInstall");
    expect(block).toContain("Not installed:");
  });
  it("names no runstrip.bat in the log, which neither the kit nor bootible.dev has", () => {
    const block = generateTwoPassInstall(
      getWingetInstallCommands(["A"]),
      "$Root",
      "Write-Strip",
      "launcher",
    );
    expect(block).not.toMatch(/runstrip/i);
    expect(block).toContain(
      'Write-Strip "$($bootRetry.Count) app(s) install for your account when this window is done (no restart)"',
    );
  });
});

function powershell(): string | null {
  try {
    execFileSync("powershell", ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" });
    return "powershell";
  } catch {
    return null;
  }
}
const PS = powershell();

describe.skipIf(!PS)("generateTwoPassInstall (PowerShell)", () => {
  it("stops an install that never ends and carries on with the next one", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-wg-"));
    // A stand-in winget.exe: hangs for Hang.App, succeeds for anything else.
    const fake = join(dir, "winget.exe");
    execFileSync(PS as string, [
      "-NoProfile",
      "-Command",
      `Add-Type -OutputType ConsoleApplication -OutputAssembly '${fake}' -TypeDefinition 'public static class P { public static int Main(string[] a) { if (System.Array.IndexOf(a, "Hang.App") >= 0) System.Threading.Thread.Sleep(-1); return 0; } }'`,
    ]);
    const block = generateTwoPassInstall(
      getWingetInstallCommands(["Hang.App", "Quick.App"]),
      `'${dir}'`,
      "Write-Strip",
      "launcher",
      5,
    );
    const script = join(dir, "run.ps1");
    writeFileSync(
      script,
      [
        `$env:PATH = '${dir};' + $env:PATH`,
        `function Write-Strip($m) { Add-Content -LiteralPath '${join(dir, "log.txt")}' -Value $m }`,
        block,
        "'left running: ' + @(Get-Process -Name winget -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*bootible-wg-*' }).Count",
      ].join("\n"),
      "ascii",
    );
    const started = Date.now();
    const r = spawnSync(
      PS as string,
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script],
      {
        encoding: "utf8",
        timeout: 60000,
      },
    );
    expect(Date.now() - started).toBeLessThan(45000);
    expect(r.stdout).toContain("left running: 0");
    const log = readFileSync(join(dir, "log.txt"), "utf8");
    expect(log).toContain("install --id Hang.App");
    expect(log).toContain("still going after 5 seconds -- stopped it");
    expect(log).toContain("install --id Quick.App");
    expect(log).not.toMatch(/Quick\.App[\s\S]*(still going|deferring)/);
  }, 90000);

  it("says in one readable log which sign-in installs worked and which did not", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-wg-"));
    // A stand-in winget.exe: prints a line, fails for Fail.App, refuses Twice.App
    // once (as an elevated run is refused) and installs it the second time.
    const fake = join(dir, "winget.exe");
    const marker = join(dir, "twice.txt").replace(/\\/g, "\\\\");
    execFileSync(PS as string, [
      "-NoProfile",
      "-Command",
      `Add-Type -OutputType ConsoleApplication -OutputAssembly '${fake}' -TypeDefinition 'public static class P { public static int Main(string[] a) { System.Console.WriteLine("winget says hello"); if (System.Array.IndexOf(a, "Fail.App") >= 0) return 7; if (System.Array.IndexOf(a, "Twice.App") >= 0 && !System.IO.File.Exists("${marker}")) { System.IO.File.WriteAllText("${marker}", "x"); return 86; } return 0; } }'`,
    ]);
    const block = generateTwoPassInstall(
      getWingetInstallCommands(["Fail.App", "Twice.App"]),
      `'${dir}'`,
      "Write-Strip",
      "launcher",
    );
    const script = join(dir, "run.ps1");
    writeFileSync(
      script,
      [
        `$env:PATH = '${dir};' + $env:PATH`,
        // So the sign-in script finds the stand-in, not this PC's own winget.
        `$env:LOCALAPPDATA = '${dir}'`,
        "function Write-Strip($m) { }",
        block,
        `& '${join(dir, "user-installs.ps1")}'`,
      ].join("\n"),
      "ascii",
    );
    spawnSync(PS as string, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], {
      encoding: "utf8",
      timeout: 60000,
    });
    const raw = readFileSync(join(dir, "user-installs.log"));
    // One encoding throughout: winget's own lines used to land as UTF-16.
    expect(raw.includes(0)).toBe(false);
    const log = raw.toString("latin1");
    expect(log).toContain("winget says hello");
    expect(log).toContain("Fail.App: did not install (winget exit 7)");
    expect(log).toContain("Twice.App: installed");
    expect(log).toContain("Not installed: Fail.App");
  }, 90000);

  it("queues a failed sign-in install for two more sign-ins, then stops", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-wg-"));
    const fake = join(dir, "winget.exe");
    execFileSync(PS as string, [
      "-NoProfile",
      "-Command",
      `Add-Type -OutputType ConsoleApplication -OutputAssembly '${fake}' -TypeDefinition 'public static class P { public static int Main(string[] a) { return 7; } }'`,
    ]);
    const block = generateTwoPassInstall(getWingetInstallCommands(["Fail.App"]), `'${dir}'`);
    const queued = join(dir, "queued.txt");
    const started = join(dir, "started.txt");
    const signIn = `& '${join(dir, "user-installs.ps1")}'`;
    const script = join(dir, "run.ps1");
    writeFileSync(
      script,
      [
        `$env:PATH = '${dir};' + $env:PATH`,
        `$env:LOCALAPPDATA = '${dir}'`,
        "function Write-Strip($m) { }",
        // Stands in for the registry, so the test leaves this PC's sign-in alone.
        `function New-ItemProperty { Add-Content -LiteralPath '${queued}' -Value ($args -join ' ') }`,
        block,
        // After setup's own installs, which start their watchdog for real: stands
        // in for starting the notice, so no window opens on this PC.
        `function Start-Process { Add-Content -LiteralPath '${started}' -Value ($args -join ' '); Add-Content -LiteralPath '${started}' -Value ('failed: ' + ((Get-Content '${join(dir, "user-installs.failed")}' -ErrorAction SilentlyContinue) -join ',')) }`,
        signIn,
        `Add-Content -LiteralPath '${started}' -Value 'after try 1'`,
        signIn,
        `Add-Content -LiteralPath '${started}' -Value 'after try 2'`,
        signIn,
      ].join("\n"),
      "ascii",
    );
    spawnSync(PS as string, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], {
      encoding: "utf8",
      timeout: 60000,
    });
    const log = readFileSync(join(dir, "user-installs.log"), "latin1");
    expect(log.match(/Trying again at the next sign-in: Fail\.App/g)).toHaveLength(2);
    expect(log).toContain("Stopped after 3 tries. Not installed: Fail.App");
    // Once by setup, then once after each of the first two sign-ins.
    const queue = readFileSync(queued, "latin1").trim().split(/\r?\n/);
    expect(queue).toHaveLength(3);
    for (const line of queue) {
      expect(line).toContain("BootibleUserInstall");
      expect(line).toContain("user-installs.ps1");
    }
    // The person is told on the device once, after the last try and not before,
    // and the notice is handed the app that did not install.
    const notice = join(dir, "install-notice.ps1");
    expect(readFileSync(started, "latin1").trim().split(/\r?\n/)).toEqual([
      "after try 1",
      "after try 2",
      `-FilePath powershell.exe -WindowStyle Hidden -ArgumentList -NoProfile -ExecutionPolicy Bypass -File "${notice}"`,
      "failed: Fail.App",
    ]);
    const written = readFileSync(notice, "latin1");
    expect(written).toContain(join(dir, "user-installs.failed"));
    expect(written).toContain("bootible could not install: APPS.");
    // What the notice script works out, without showing anything.
    const text = spawnSync(
      PS as string,
      [
        "-NoProfile",
        "-Command",
        `$failed = @('Fail.App', 'Other.App'); ${written.split(/\r?\n/).find((l) => l.startsWith("$text ="))}; $text`,
      ],
      { encoding: "utf8", timeout: 30000 },
    );
    expect(text.stdout.trim()).toBe(
      'bootible could not install: Fail.App, Other.App. Open bootible on your computer and choose "Verify existing device" to check again.',
    );
  }, 90000);

  it("says nothing on the device when the sign-in installs worked", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-wg-"));
    const fake = join(dir, "winget.exe");
    const marker = join(dir, "once.txt").replace(/\\/g, "\\\\");
    // Refused once (as an elevated run is), then installs at sign-in.
    execFileSync(PS as string, [
      "-NoProfile",
      "-Command",
      `Add-Type -OutputType ConsoleApplication -OutputAssembly '${fake}' -TypeDefinition 'public static class P { public static int Main(string[] a) { if (!System.IO.File.Exists("${marker}")) { System.IO.File.WriteAllText("${marker}", "x"); return 86; } return 0; } }'`,
    ]);
    const block = generateTwoPassInstall(getWingetInstallCommands(["Later.App"]), `'${dir}'`);
    const started = join(dir, "started.txt");
    const script = join(dir, "run.ps1");
    writeFileSync(
      script,
      [
        `$env:PATH = '${dir};' + $env:PATH`,
        `$env:LOCALAPPDATA = '${dir}'`,
        "function Write-Strip($m) { }",
        "function New-ItemProperty { }",
        block,
        `function Start-Process { Add-Content -LiteralPath '${started}' -Value ($args -join ' ') }`,
        `& '${join(dir, "user-installs.ps1")}'`,
      ].join("\n"),
      "ascii",
    );
    spawnSync(PS as string, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], {
      encoding: "utf8",
      timeout: 60000,
    });
    expect(readFileSync(join(dir, "user-installs.log"), "latin1")).toContain(
      "Later.App: installed",
    );
    expect(existsSync(started)).toBe(false);
    expect(existsSync(join(dir, "user-installs.failed"))).toBe(false);
  }, 90000);
});

describe("getWingetInstallCommands", () => {
  it("builds a silent winget install per package id", () => {
    expect(getWingetInstallCommands(["Valve.Steam"])).toEqual([
      [
        "winget",
        "install",
        "--id",
        "Valve.Steam",
        "--source",
        "winget",
        "--accept-source-agreements",
        "--accept-package-agreements",
        "--silent",
      ],
    ]);
  });

  it("returns no commands for an empty list", () => {
    expect(getWingetInstallCommands([])).toEqual([]);
  });

  it("preserves order and count", () => {
    const cmds = getWingetInstallCommands(["A", "B", "C"]);
    expect(cmds).toHaveLength(3);
    expect(cmds.map((c) => c[3])).toEqual(["A", "B", "C"]);
  });
});
