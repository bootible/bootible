import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ApplyProgress,
  formatProgressLine,
  generateStepReporting,
  psStepBlock,
} from "@bootible/core";
import { describe, expect, it } from "vitest";
import {
  APPLY_DECLINED,
  APPLY_NO_START,
  APPLY_STOPPED,
  buildApplyRunner,
  createApplyMonitor,
} from "./apply-monitor";

const LOG = "C:\\Users\\me\\AppData\\Roaming\\bootible\\logs\\apply.log";

function monitor() {
  const events: ApplyProgress[] = [];
  const m = createApplyMonitor({ emit: (e) => events.push(e), logPath: LOG });
  return { m, events };
}

const step = (id: string, status: "running" | "ok" | "skipped" | "failed", detail?: string) =>
  formatProgressLine({
    type: "step",
    step: { id, label: `Step ${id}`, status, ...(detail ? { detail } : {}) },
  });
const started = formatProgressLine({ type: "started" });
const done = formatProgressLine({ type: "end", status: "done" });

describe("buildApplyRunner", () => {
  const runner = buildApplyRunner({
    bootstrapPath: "C:\\Users\\O'Brien\\AppData\\Local\\Temp\\bootible-apply\\bootstrap-1.ps1",
    logPath: "C:\\Users\\O'Brien\\logs\\apply.log",
  });

  it("turns progress lines on and sends every output stream to the log", () => {
    expect(runner).toContain("$BootibleProgress = $true");
    expect(runner).toContain(
      "& 'C:\\Users\\O''Brien\\AppData\\Local\\Temp\\bootible-apply\\bootstrap-1.ps1' *>&1",
    );
    expect(runner).toContain("$bootibleRunLog = 'C:\\Users\\O''Brien\\logs\\apply.log'");
  });

  it("says it started before the setup runs, and reports a setup that threw", () => {
    expect(runner.indexOf(started)).toBeGreaterThan(-1);
    expect(runner.indexOf(started)).toBeLessThan(runner.indexOf("*>&1"));
    expect(runner).toContain("status = 'failed'");
  });
});

describe("createApplyMonitor", () => {
  it("passes steps on as they arrive and log lines in batches", () => {
    const { m, events } = monitor();
    m.feed(`${started}\r\n${step("a", "running")}\r\nsome output\r\nmore out`);
    expect(m.started).toBe(true);
    expect(events).toEqual([
      { type: "started" },
      { type: "step", step: { id: "a", label: "Step a", status: "running" } },
      { type: "log", lines: ["some output"] },
    ]);
    m.feed(`put\r\n${step("a", "ok")}\r\n${done}\r\n`);
    expect(events.slice(3)).toEqual([
      { type: "step", step: { id: "a", label: "Step a", status: "ok" } },
      { type: "log", lines: ["more output"] },
    ]);
    expect(m.finish(0, "")).toEqual({ status: "done", logPath: LOG });
  });

  it("splits a long burst of output into batches", () => {
    const { m, events } = monitor();
    m.feed(`${Array.from({ length: 450 }, (_, i) => `line ${i}`).join("\n")}\n`);
    expect(events.map((e) => (e.type === "log" ? e.lines.length : 0))).toEqual([200, 200, 50]);
  });

  it("a declined permission prompt: the launcher fails before anything started", () => {
    const { m } = monitor();
    expect(
      m.finish(
        1,
        "Start-Process : This command cannot be run due to the error: The operation was canceled by the user.",
      ),
    ).toEqual({
      status: "declined",
      message: APPLY_DECLINED,
      detail:
        "Start-Process : This command cannot be run due to the error: The operation was canceled by the user.",
      logPath: LOG,
    });
  });

  it("a launcher that never started is not called a declined prompt", () => {
    const { m } = monitor();
    expect(m.finish(null, "spawn powershell ENOENT")).toMatchObject({
      status: "failed",
      message: APPLY_NO_START,
    });
    const { m: quiet } = monitor();
    expect(quiet.finish(0, "")).toMatchObject({ status: "failed", message: APPLY_NO_START });
  });

  it("a setup that stopped part-way (no end line) failed, whatever the exit code", () => {
    const { m } = monitor();
    m.feed(`${started}\n${step("a", "running")}\n`);
    expect(m.finish(0, "")).toEqual({ status: "failed", message: APPLY_STOPPED, logPath: LOG });
  });

  it("a setup that threw keeps what it said, behind the message", () => {
    const { m } = monitor();
    m.feed(
      `${started}\n${formatProgressLine({ type: "end", status: "failed", detail: "Out of memory" })}`,
    );
    expect(m.finish(0, "")).toEqual({
      status: "failed",
      message: APPLY_STOPPED,
      detail: "Out of memory",
      logPath: LOG,
    });
  });

  it("finished with failed steps is still done: the steps say which failed", () => {
    const { m, events } = monitor();
    m.feed(`${started}\n${step("a", "running")}\n${step("a", "failed", "exit code 5")}\n${done}`);
    expect(m.finish(0, "")).toEqual({ status: "done", logPath: LOG });
    expect(events).toContainEqual({
      type: "step",
      step: { id: "a", label: "Step a", status: "failed", detail: "exit code 5" },
    });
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

describe.skipIf(!PS)("the runner (PowerShell)", () => {
  // The real runner script around a stand-in setup that changes nothing: it
  // prints log lines, an error, a native command's stderr and its progress
  // lines. Run as this user, not elevated (the launcher's part is apply.test.ts).
  it("keeps every line the setup prints, and its progress lines, in the log file", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-runner-"));
    const bootstrapPath = join(dir, "bootstrap.ps1");
    const logPath = join(dir, "apply.log");
    writeFileSync(
      bootstrapPath,
      `\uFEFF${[
        'function Write-Bootible($m) { $script:BootibleLastLine = "$m"; "[log] $m" }',
        generateStepReporting(),
        psStepBlock("one", "Café step", "Write-Bootible 'working'"),
        psStepBlock(
          "two",
          "Second",
          "Write-Bootible 'cmd /c exit 3'\ncmd /c 'echo to-stderr 1>&2'\nWrite-Error 'a PowerShell error'\nWrite-BootibleProblem '  exit code 3'",
        ),
        "Write-BootibleEnd 'done'",
      ].join("\r\n")}`,
      "utf8",
    );
    const runnerPath = join(dir, "runner.ps1");
    writeFileSync(runnerPath, `\uFEFF${buildApplyRunner({ bootstrapPath, logPath })}`, "utf8");
    writeFileSync(logPath, "");
    const r = spawnSync(
      PS as string,
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", runnerPath],
      {
        encoding: "utf8",
        timeout: 60000,
        windowsHide: true,
      },
    );
    // Nothing reaches the console: it all went to the file.
    expect(r.stdout.trim()).toBe("");

    const { m, events } = monitor();
    m.feed(readFileSync(logPath, "utf8"));
    expect(m.finish(0, "")).toMatchObject({ status: "done" });
    const steps = events.flatMap((e) => (e.type === "step" ? [e.step] : []));
    expect(steps).toEqual([
      { id: "one", label: "Café step", status: "running" },
      { id: "one", label: "Café step", status: "ok" },
      { id: "two", label: "Second", status: "running" },
      { id: "two", label: "Second", status: "failed", detail: "cmd /c exit 3\nexit code 3" },
    ]);
    const log = events.flatMap((e) => (e.type === "log" ? e.lines : []));
    expect(log).toContain("[log] working");
    expect(log.join("\n")).toContain("to-stderr");
    expect(log.join("\n")).toContain("a PowerShell error");
  }, 60000);
});
