import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
