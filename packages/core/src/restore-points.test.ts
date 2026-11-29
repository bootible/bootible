import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFERRED_RESTORE_TASK,
  deferredRestoreScript,
  generateCheckpointOrDefer,
  getCheckpointCommand,
  getEnableRestoreCommands,
} from "./restore-points";

describe("getEnableRestoreCommands", () => {
  it("enables system restore on the drive", () => {
    const cmds = getEnableRestoreCommands();
    expect(cmds[0]?.join(" ")).toContain("Enable-ComputerRestore");
  });

  it("uncaps the checkpoint frequency so two points can be made minutes apart", () => {
    // Windows throttles System Restore to one point per 1440 min by default;
    // without this the post-config checkpoint is silently skipped.
    const cmds = getEnableRestoreCommands();
    expect(cmds.some((c) => c.includes("SystemRestorePointCreationFrequency"))).toBe(true);
    const freq = cmds.find((c) => c.includes("SystemRestorePointCreationFrequency"));
    expect(freq?.at(-2)).toBe("0");
  });
});

describe("getCheckpointCommand", () => {
  it("builds a Checkpoint-Computer command carrying the description", () => {
    const cmd = getCheckpointCommand("Fresh Windows");
    expect(cmd[0]).toBe("powershell");
    expect(cmd.join(" ")).toContain("Checkpoint-Computer");
    expect(cmd.join(" ")).toContain("Fresh Windows");
    expect(cmd.join(" ")).toContain("MODIFY_SETTINGS");
  });

  it("gives up on a restore point System Restore never finishes, so setup carries on", () => {
    // A real Ally sat on Checkpoint-Computer for 40 minutes after Windows' own
    // updater made a restore point beside ours; nothing ever answered.
    const stmt = getCheckpointCommand("bootible configured")[2] as string;
    expect(stmt).toContain("Start-Process -FilePath 'powershell.exe'");
    expect(stmt).toContain("-PassThru");
    expect(stmt).toContain(".WaitForExit(600000)");
    expect(stmt).toMatch(/Stop-Process -Id \$rp\.Id -Force.*throw /);
  });

  it("lifts the once-a-day limit only while its own restore point is made", () => {
    // Left lifted, Windows' updater and installers (Handheld Companion) each
    // made restore points minutes after ours, and System Restore got stuck.
    const stmt = getCheckpointCommand("bootible configured")[2] as string;
    const lift = stmt.indexOf("-Name 'SystemRestorePointCreationFrequency' -Value 0");
    const run = stmt.indexOf("Start-Process");
    const restore = stmt.indexOf(
      "finally { Remove-ItemProperty -Path $srKey -Name 'SystemRestorePointCreationFrequency'",
    );
    expect(lift).toBeGreaterThan(-1);
    expect(lift).toBeLessThan(run);
    expect(restore).toBeGreaterThan(run);
  });
});

describe("generateCheckpointOrDefer", () => {
  const block = generateCheckpointOrDefer("bootible configured", "$BootibleRoot", "Write-Bootible");

  it("waits for the VSS writers to settle before making the point", () => {
    // On a real Ally, Windows Update's first-boot driver installs left three
    // writers "Waiting for completion"; a restore point then never came.
    const check = block.indexOf("Test-BootibleVssBusy)");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(block.indexOf("Checkpoint-Computer"));
    expect(block).toContain("Wait-Job $j -Timeout 60"); // vssadmin can hang too
  });

  it("hands the point to a SYSTEM startup task when it can't be made now", () => {
    const fallback = block.slice(block.indexOf("} catch {"));
    expect(fallback).toContain("restore-point.ps1");
    expect(fallback).toContain("New-ScheduledTaskTrigger -AtStartup");
    expect(fallback).toContain("-UserId 'SYSTEM'");
    expect(fallback).toContain(`-TaskName '${DEFERRED_RESTORE_TASK}'`);
    // A handheld boots on battery; the default settings never start the task.
    expect(fallback).toContain("-AllowStartIfOnBatteries -DontStopIfGoingOnBatteries");
    expect(fallback).toContain("-Settings $rpSettings");
  });

  it("has the startup task remove itself only once the point is made", () => {
    const later = deferredRestoreScript("bootible configured");
    const made = later.indexOf("-Description ''bootible configured''");
    expect(made).toBeGreaterThan(-1);
    expect(later.indexOf("Unregister-ScheduledTask")).toBeGreaterThan(made);
    expect(later.indexOf("catch {")).toBeGreaterThan(later.indexOf("Unregister-ScheduledTask"));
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

describe.skipIf(!PS)("restore point scripts (PowerShell)", () => {
  function parseErrors(script: string): string {
    const f = join(mkdtempSync(join(tmpdir(), "bootible-rp-")), "x.ps1");
    writeFileSync(f, script, "ascii");
    const r = spawnSync(
      PS as string,
      [
        "-NoProfile",
        "-Command",
        `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${f}', [ref]$null, [ref]$e); $e | ForEach-Object { $_.Message }`,
      ],
      { encoding: "utf8" },
    );
    return r.stdout.trim();
  }

  it("parses in Windows PowerShell, both the setup block and the startup script", () => {
    const block = generateCheckpointOrDefer("bootible configured", "$BootibleRoot", "Write-Bootible");
    expect(parseErrors(block)).toBe("");
    expect(parseErrors(deferredRestoreScript("bootible configured"))).toBe("");
  });

  it("writes the startup script to disk exactly as generated", () => {
    // The block embeds the script as a quoted string; what lands on disk must
    // be the script itself, quotes and $ intact.
    const dir = mkdtempSync(join(tmpdir(), "bootible-rp-"));
    const block = generateCheckpointOrDefer("bootible configured", `'${dir}'`, "Write-Output");
    const setContent = block.split("\n").find((l) => l.includes("Set-Content")) as string;
    const f = join(dir, "run.ps1");
    writeFileSync(
      f,
      `$rpScript = Join-Path '${dir}' 'restore-point.ps1'\n${setContent.trim()}\nGet-Content -Raw $rpScript`,
      "ascii",
    );
    const r = spawnSync(PS as string, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", f], {
      encoding: "utf8",
    });
    expect(r.stdout.trim()).toBe(deferredRestoreScript("bootible configured"));
  });
});
