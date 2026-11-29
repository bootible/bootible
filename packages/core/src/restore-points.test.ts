import { describe, expect, it } from "vitest";
import { getCheckpointCommand, getEnableRestoreCommands } from "./restore-points";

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
