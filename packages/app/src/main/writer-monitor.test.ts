import type { UsbProgress } from "@bootible/core";
import { describe, expect, it } from "vitest";
import { MAC_PASSWORD_DECLINED, UAC_DECLINED } from "./errors";
import type { JobOutcome } from "./jobs";
import {
  buildFormatLauncher,
  buildFormatScript,
  buildLauncherCommand,
  buildRunnerScript,
  CANCEL_SENTINEL,
  createWriterMonitor,
  FORMAT_DECLINED_EXIT,
  parseProgressChunk,
  psQuote,
  type WriterHost,
} from "./writer-monitor";

describe("format launcher", () => {
  it("formats only the one drive letter it was given", () => {
    const cmd = buildFormatLauncher("e:");
    expect(cmd).toContain("Format-Volume -DriveLetter E -FileSystem exFAT");
    expect(cmd).toContain("-Verb RunAs -Wait -PassThru");
  });

  it("can't be made to run a second command through the drive letter", () => {
    const cmd = buildFormatLauncher("C; Write-Host injected") ?? "";
    expect(cmd).toContain("-DriveLetter C -FileSystem");
    expect(cmd).not.toContain("injected");
    expect(buildFormatLauncher("")).toBeNull();
    expect(buildFormatLauncher("9:")).toBeNull();
  });

  it("reports a declined prompt and a failed format through its exit code", () => {
    const cmd = buildFormatLauncher("F") ?? "";
    expect(cmd).toContain(`exit ${FORMAT_DECLINED_EXIT}`);
    expect(cmd).toContain("if ($p -and $p.ExitCode) { exit $p.ExitCode }");
    // PowerShell rejects a ';' between a try block and its catch.
    expect(cmd).toMatch(/\} catch \{/);
  });

  it("makes a short drive again at the stick's full size", () => {
    const script = buildFormatScript("E");
    expect(script).toContain("($k.Size - $p.Size) -gt 1GB");
    expect(script).toContain("New-Partition -DiskNumber $k.Number -UseMaximumSize;");
    // Formatted before it has a letter, then given its old letter back.
    expect(script.indexOf("$n | Format-Volume")).toBeLessThan(
      script.indexOf("Set-Partition -NewDriveLetter E"),
    );
  });

  it("rebuilds only the single drive of a USB stick", () => {
    const script = buildFormatScript("E");
    const guard = script.slice(script.indexOf("if ($k -and"), script.indexOf("Remove-Partition"));
    expect(guard).toContain("$k.BusType -eq 'USB'");
    expect(guard).toContain("$own.Count -eq 1");
    // A drive Windows cannot look up as a partition is formatted where it is.
    expect(script).toContain("Get-Partition -DriveLetter E -ErrorAction SilentlyContinue");
    expect(script).toMatch(/\} else \{ Format-Volume -DriveLetter E -FileSystem exFAT/);
  });

  it("counts the stick's drives as a list, so one drive counts as one", () => {
    // Windows PowerShell 5.1 gives a lone partition no Count. On a real stick the
    // guard was false for that reason and the drive stayed 32 GB.
    const script = buildFormatScript("E");
    expect(script).toContain("$own = @(if ($k) { Get-Partition -DiskNumber $k.Number |");
    expect(script).not.toMatch(/\$own = if /);
  });

  it("fails when the drive letter cannot be given back", () => {
    expect(buildFormatScript("E")).toContain(
      "catch { $n | Add-PartitionAccessPath -AssignDriveLetter; throw }",
    );
  });

  it("carries no double quote, which the elevated command line would lose", () => {
    expect(buildFormatScript("E")).not.toContain('"');
  });
});

const line = (pct: number, message: string, status = "running") =>
  `${JSON.stringify({ pct, message, status })}\r\n`;

function harness(host?: WriterHost) {
  const events: UsbProgress[] = [];
  const ends: { outcome: JobOutcome; message: string }[] = [];
  const pcts: number[] = [];
  let waits = 0;
  let now = 0;
  const monitor = createWriterMonitor({
    writer: "windows-install",
    context: "usb-write",
    host,
    eraseFromPct: 50,
    now: () => now,
    emit: (e) => events.push(e),
    onEnd: (outcome, message) => ends.push({ outcome, message }),
    onProgress: (p) => pcts.push(p),
    onWaiting: () => {
      waits++;
    },
    promptWaitMs: 1000,
    stallMs: 60_000,
  });
  return {
    monitor,
    events,
    ends,
    pcts,
    advance: (ms: number) => {
      now += ms;
    },
    last: () => events.at(-1),
    waits: () => waits,
  };
}

describe("parseProgressChunk", () => {
  it("returns whole lines and holds back a line still being written", () => {
    const text = `${line(2, "a")}${line(4, "b")}{"pct":5,"mess`;
    const { events, rest } = parseProgressChunk(text);
    expect(events.map((e) => e.pct)).toEqual([2, 4]);
    expect(rest).toBe('{"pct":5,"mess');
  });

  it("skips junk, a BOM and lines of the wrong shape", () => {
    const text = `\uFEFF${line(1, "ok")}not json\n{"pct":"x","message":"m","status":"running"}\n{"pct":1,"message":"m","status":"weird"}\n`;
    expect(parseProgressChunk(text).events).toEqual([{ pct: 1, message: "ok", status: "running" }]);
  });
});

describe("writer monitor", () => {
  it("streams running lines, then done, and reports progress to the job", () => {
    const h = harness();
    h.monitor.feed(line(1, "Permission granted. Starting"));
    h.monitor.feed(line(42, "Resolving the WiFi driver..."));
    h.monitor.feed(line(100, "Done. Boot from E:", "done"));
    expect(h.events.map((e) => e.status)).toEqual(["running", "running", "done"]);
    expect(h.events.every((e) => e.writer === "windows-install")).toBe(true);
    expect(h.pcts).toEqual([1, 42, 100]);
    expect(h.ends).toEqual([{ outcome: "done", message: "Done. Boot from E:" }]);
    expect(h.monitor.ended).toBe(true);
  });

  it("joins a line split across two reads", () => {
    const h = harness();
    const whole = line(7, "Downloading");
    h.monitor.feed(whole.slice(0, 10));
    expect(h.events).toHaveLength(0);
    h.monitor.feed(whole.slice(10));
    expect(h.last()?.message).toBe("Downloading");
  });

  it("reports a declined admin prompt when the launcher fails before any line", () => {
    const h = harness();
    h.monitor.launcherExited(1, "Start-Process : The operation was canceled by the user.\r\n");
    expect(h.last()).toEqual({
      pct: 0,
      status: "error",
      message: UAC_DECLINED,
      detail: "Start-Process : The operation was canceled by the user.",
      writer: "windows-install",
    });
    expect(h.ends[0]?.outcome).toBe("failed");
  });

  it("reports a writer that ran but never said anything", () => {
    const h = harness();
    h.monitor.launcherExited(0, "");
    expect(h.last()?.status).toBe("error");
    expect(h.last()?.message).toMatch(/couldn't start, so nothing was written/);
  });

  it("reports a writer that died part-way", () => {
    const h = harness();
    h.monitor.feed(line(60, "Copying Windows media"));
    h.monitor.launcherExited(0, "");
    expect(h.last()?.status).toBe("error");
    expect(h.last()?.pct).toBe(60);
    expect(h.last()?.message).toMatch(/stopped before it finished/);
  });

  it("does nothing on launcher exit once the writer has reported its result", () => {
    const h = harness();
    h.monitor.feed(line(100, "Done.", "done"));
    h.monitor.launcherExited(0, "");
    expect(h.ends).toHaveLength(1);
    expect(h.events).toHaveLength(1);
  });

  it("maps a script error to user copy and keeps the raw text as detail", () => {
    const h = harness();
    h.monitor.feed(line(1, "start"));
    h.monitor.feed(line(100, "Failed: Access to the path 'E:\\' is denied.", "error"));
    expect(h.last()?.status).toBe("error");
    expect(h.last()?.message).toMatch(/Windows blocked access/);
    expect(h.last()?.detail).toBe("Access to the path 'E:\\' is denied.");
    // A second error line (the runner's own catch) is ignored.
    h.monitor.feed(line(0, "again", "error"));
    expect(h.ends).toHaveLength(1);
  });

  it("nudges about the permission prompt once, and keeps waiting", () => {
    const h = harness();
    h.advance(999);
    h.monitor.tick();
    expect(h.events).toHaveLength(0);
    h.advance(1);
    h.monitor.tick();
    h.monitor.tick();
    expect(h.events).toHaveLength(1);
    expect(h.last()?.status).toBe("stalled");
    expect(h.last()?.message).toMatch(/waiting for Windows permission/);
    expect(h.monitor.ended).toBe(false);
  });

  it("warns once when progress stalls, and again only after progress resumed", () => {
    const h = harness();
    h.monitor.feed(line(55, "Copying Windows media"));
    h.advance(60_000);
    h.monitor.tick();
    h.monitor.tick();
    expect(h.events.filter((e) => e.status === "stalled")).toHaveLength(1);
    expect(h.last()?.pct).toBe(55);
    expect(h.monitor.ended).toBe(false);
    h.monitor.feed(line(88, "Staging the WiFi driver"));
    expect(h.last()?.status).toBe("running");
    h.advance(60_000);
    h.monitor.tick();
    expect(h.events.filter((e) => e.status === "stalled")).toHaveLength(2);
  });

  it("names the Mac's password prompt on a Mac", () => {
    const waiting = harness("mac");
    waiting.advance(1000);
    waiting.monitor.tick();
    expect(waiting.last()?.message).toMatch(/waiting for your Mac's password/);

    const declined = harness("mac");
    declined.monitor.launcherExited(1, "execution error: User canceled. (-128)");
    expect(declined.last()?.message).toBe(MAC_PASSWORD_DECLINED);

    const cancelled = harness("mac");
    cancelled.monitor.requestCancel();
    expect(cancelled.last()?.message).toMatch(/macOS password prompt is still open, choose Cancel/);
  });

  it("cancel before the writer started ends at once and says nothing was written", () => {
    const h = harness();
    const r = h.monitor.requestCancel();
    expect(r.ok).toBe(true);
    expect(h.last()?.status).toBe("cancelled");
    expect(h.last()?.message).toMatch(/Nothing was written/);
    expect(h.ends[0]?.outcome).toBe("cancelled");
    // A late launcher exit changes nothing.
    h.monitor.launcherExited(1, "killed");
    expect(h.ends).toHaveLength(1);
  });

  it("cancel before the erase says the drive is untouched; the writer's own line ends it", () => {
    const h = harness();
    h.monitor.feed(line(12, "Downloading Windows 11 ISO"));
    const r = h.monitor.requestCancel();
    expect(r.message).toMatch(/Nothing on the USB drive has been changed/);
    expect(h.last()?.status).toBe("cancelling");
    expect(h.monitor.ended).toBe(false);
    h.monitor.feed(line(12, "Cancelled. The USB drive was not changed.", "cancelled"));
    expect(h.last()).toMatchObject({ status: "cancelled", pct: 12 });
    expect(h.ends[0]?.outcome).toBe("cancelled");
  });

  it("on Linux, a cancel while the password prompt is open says to close it", () => {
    const h = harness("linux");
    h.monitor.feed(line(46, "Waiting for your password. Enter it in the prompt that opened."));
    expect(h.monitor.requestCancel().message).toBe(
      "Stopping. This can take a minute. Nothing on the USB drive has been changed yet. If a password prompt is still open, close it.",
    );
  });

  it("passes on that the writer waits for the person, and never calls that a stall", () => {
    const h = harness("linux");
    h.monitor.feed(line(46, "Ready to write", "waiting"));
    expect(h.last()).toMatchObject({ pct: 46, message: "Ready to write", status: "waiting" });
    expect(h.waits()).toBe(1);
    h.advance(3_600_000);
    h.monitor.tick();
    expect(h.last()?.status).toBe("waiting");
    // Going on again, a write that then stops moving is a stall as before.
    h.monitor.feed(line(46, "Waiting for your password."));
    h.advance(120_000);
    h.monitor.tick();
    expect(h.last()?.status).toBe("stalled");
  });

  it("cancel after the erase says so, and later steps stay 'cancelling'", () => {
    const h = harness();
    h.monitor.feed(line(55, "Copying Windows media"));
    expect(h.monitor.requestCancel().message).toMatch(/already been erased/);
    h.advance(120_000);
    h.monitor.tick(); // no stall nag while stopping
    expect(h.last()?.status).toBe("cancelling");
    h.monitor.feed(line(88, "Staging the WiFi driver"));
    expect(h.last()).toMatchObject({ status: "cancelling", pct: 88 });
  });

  it("updates the stop message if the writer reaches the erase before the flag is seen", () => {
    const h = harness();
    h.monitor.feed(line(46, "Selecting the USB disk"));
    expect(h.monitor.requestCancel().message).toMatch(/Nothing on the USB drive/);
    h.monitor.feed(line(50, "Erasing and formatting the USB"));
    expect(h.last()?.message).toMatch(/already been erased/);
  });

  it("a write that finishes before the cancel is honoured is reported as done", () => {
    const h = harness();
    h.monitor.feed(line(95, "Copying the bootible bundle"));
    h.monitor.requestCancel();
    h.monitor.feed(line(100, "Done.", "done"));
    expect(h.ends).toEqual([{ outcome: "done", message: "Done." }]);
  });

  it("launcher exit while stopping counts as cancelled", () => {
    const h = harness();
    h.monitor.feed(line(10, "Downloading"));
    h.monitor.requestCancel();
    h.monitor.launcherExited(0, "");
    expect(h.ends[0]?.outcome).toBe("cancelled");
  });

  it("refuses to cancel a finished write", () => {
    const h = harness();
    h.monitor.feed(line(100, "Done.", "done"));
    expect(h.monitor.requestCancel().ok).toBe(false);
  });
});

describe("runner script", () => {
  const script = buildRunnerScript({
    call: `${psQuote("C:\\res\\prepare-usb.ps1")} -DiskNumber 3 -Force`,
    progressFile: "C:\\Users\\O'Neil\\Temp\\p.ndjson",
    cancelFile: "C:\\Temp\\run.cancel",
    lockFile: "C:\\Temp\\run.lock",
  });

  it("holds the lock file open from before the writer runs until the end", () => {
    const take = script.indexOf(
      "[System.IO.File]::Open($lockFile, 'OpenOrCreate', 'ReadWrite', 'None')",
    );
    const call = script.indexOf("& 'C:\\res\\prepare-usb.ps1'");
    const release = script.indexOf("$lock.Dispose()");
    expect(take).toBeGreaterThan(-1);
    expect(call).toBeGreaterThan(take);
    expect(release).toBeGreaterThan(call);
    expect(script).toContain("$lockFile = 'C:\\Temp\\run.lock'");
  });

  it("checks the cancel flag before it runs the writer", () => {
    const check = script.indexOf("Test-Path -LiteralPath $cancelFile");
    const call = script.indexOf("& 'C:\\res\\prepare-usb.ps1'");
    expect(check).toBeGreaterThan(-1);
    expect(call).toBeGreaterThan(check);
    expect(script).toContain("exit 0");
  });

  it("passes the cancel file to the writer and quotes paths", () => {
    expect(script).toContain("-DiskNumber 3 -Force -CancelFile $cancelFile");
    expect(script).toContain("$progressFile = 'C:\\Users\\O''Neil\\Temp\\p.ndjson'");
  });

  it("reports failures, but not the cancel sentinel, as errors", () => {
    expect(script).toContain(`if ($_.Exception.Message -ne '${CANCEL_SENTINEL}')`);
    expect(script).toContain("Write-RunnerLine 0 $_.Exception.Message 'error'");
  });

  it("is plain ASCII, so it reads the same with or without a BOM", () => {
    expect([...script].every((c) => c.charCodeAt(0) < 128)).toBe(true);
  });
});

describe("launcher command", () => {
  it("elevates, hides the window and waits for the runner", () => {
    const cmd = buildLauncherCommand("C:\\Temp\\bootible-run-ab12.ps1");
    expect(cmd).toContain("-Verb RunAs");
    expect(cmd).toContain("-Wait");
    expect(cmd).toContain("-WindowStyle Hidden");
    expect(cmd).toContain('-File "C:\\Temp\\bootible-run-ab12.ps1"');
  });

  it("doubles a single quote in the path so it can't end the PowerShell string", () => {
    expect(buildLauncherCommand("C:\\Users\\O'Neil\\run.ps1")).toContain(
      "-File \"C:\\Users\\O''Neil\\run.ps1\"",
    );
  });
});
