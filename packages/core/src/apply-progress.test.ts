import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createProgressReader,
  formatProgressLine,
  generateStepReporting,
  PROGRESS_PREFIX,
  type ProgressRead,
  psSettledStep,
  psStepBlock,
  readLine,
} from "./apply-progress";

const step = (id: string, status: string, detail?: string) =>
  `${PROGRESS_PREFIX}${JSON.stringify({ type: "step", id, label: `Step ${id}`, status, ...(detail ? { detail } : {}) })}`;

const progress = (reads: ProgressRead[]) =>
  reads.flatMap((r) => (r.kind === "progress" ? [r.line] : []));
const logs = (reads: ProgressRead[]) => reads.flatMap((r) => (r.kind === "log" ? [r.text] : []));

describe("readLine", () => {
  it("reads a step, the start and the end", () => {
    expect(progress(readLine(step("power", "running")))).toEqual([
      { type: "step", step: { id: "power", label: "Step power", status: "running" } },
    ]);
    expect(progress(readLine(step("ssh", "skipped", "no SSH public key provided")))).toEqual([
      {
        type: "step",
        step: {
          id: "ssh",
          label: "Step ssh",
          status: "skipped",
          detail: "no SSH public key provided",
        },
      },
    ]);
    expect(progress(readLine(`${PROGRESS_PREFIX}{"type":"started"}`))).toEqual([
      { type: "started" },
    ]);
    expect(progress(readLine(`${PROGRESS_PREFIX}{"type":"end","status":"done"}`))).toEqual([
      { type: "end", status: "done" },
    ]);
    expect(
      progress(readLine(`${PROGRESS_PREFIX}{"type":"end","status":"failed","detail":"boom"}`)),
    ).toEqual([{ type: "end", status: "failed", detail: "boom" }]);
  });

  it("passes everything else through as log lines, and drops blank ones", () => {
    expect(readLine("[2026-12-13T09:00:00] powercfg /setactive x")).toEqual([
      { kind: "log", text: "[2026-12-13T09:00:00] powercfg /setactive x" },
    ]);
    expect(readLine("   ")).toEqual([]);
    expect(readLine("\r")).toEqual([]);
  });

  it("keeps a malformed or unknown progress line as a log line, never drops it", () => {
    for (const bad of [
      `${PROGRESS_PREFIX}{"type":"step","id":"a","label":"A","status":"runn`,
      `${PROGRESS_PREFIX}not json`,
      `${PROGRESS_PREFIX}{"type":"step","id":"a","label":"A","status":"would-run"}`,
      `${PROGRESS_PREFIX}{"type":"step","label":"A","status":"ok"}`,
      `${PROGRESS_PREFIX}{"type":"end","status":"maybe"}`,
      `${PROGRESS_PREFIX}{"type":"something-new"}`,
      `${PROGRESS_PREFIX}42`,
      `${PROGRESS_PREFIX}null`,
    ]) {
      expect(readLine(bad)).toEqual([{ kind: "log", text: bad }]);
    }
  });

  it("finds a progress line that error text landed in front of on the same line", () => {
    const reads = readLine(`reg.exe : ERROR: Access is denied.${step("power", "ok")}`);
    expect(logs(reads)).toEqual(["reg.exe : ERROR: Access is denied."]);
    expect(progress(reads)).toEqual([
      { type: "step", step: { id: "power", label: "Step power", status: "ok" } },
    ]);
  });

  it("ignores a byte-order mark and a carriage return", () => {
    expect(progress(readLine(`﻿${step("a", "ok")}\r`))).toHaveLength(1);
  });
});

describe("createProgressReader", () => {
  it("holds a line split across reads until it ends, then reads it once", () => {
    const reader = createProgressReader();
    const line = step("power", "running");
    expect(reader.feed(line.slice(0, 20))).toEqual([]);
    expect(reader.feed(line.slice(20, 40))).toEqual([]);
    const reads = reader.feed(`${line.slice(40)}\r\nnext line\r\n`);
    expect(progress(reads)).toHaveLength(1);
    expect(logs(reads)).toEqual(["next line"]);
  });

  it("keeps stdout, stderr and progress lines in the order they arrived", () => {
    const reader = createProgressReader();
    const reads = reader.feed(
      [
        step("a", "running"),
        "winget: Found Steam [Valve.Steam]",
        "ERROR: The system was unable to find the specified registry key or value.",
        step("a", "failed", "exit code 1"),
        "",
      ].join("\r\n"),
    );
    expect(reads.map((r) => (r.kind === "log" ? r.text : r.line.type))).toEqual([
      "step",
      "winget: Found Steam [Valve.Steam]",
      "ERROR: The system was unable to find the specified registry key or value.",
      "step",
    ]);
  });

  it("reads a last line with no line break when the output ends", () => {
    const reader = createProgressReader();
    expect(reader.feed(`${PROGRESS_PREFIX}{"type":"end","status":"done"}`)).toEqual([]);
    expect(progress(reader.flush())).toEqual([{ type: "end", status: "done" }]);
    expect(reader.flush()).toEqual([]);
  });

  it("reads back what formatProgressLine writes", () => {
    const reader = createProgressReader();
    const lines = [
      formatProgressLine({ type: "started" }),
      formatProgressLine({
        type: "step",
        step: { id: "x", label: "Café “quoted” \\ path", status: "failed", detail: "a\nb" },
      }),
      formatProgressLine({ type: "end", status: "done" }),
    ];
    expect(progress(reader.feed(`${lines.join("\n")}\n`))).toEqual([
      { type: "started" },
      {
        type: "step",
        step: { id: "x", label: "Café “quoted” \\ path", status: "failed", detail: "a\nb" },
      },
      { type: "end", status: "done" },
    ]);
  });
});

describe("step PowerShell", () => {
  it("brackets a step's body with its running and settled lines", () => {
    const block = psStepBlock("module:power", "Power & thermals", "powercfg /x");
    expect(block.split("\n")).toEqual([
      "Start-BootibleStep 'module:power' 'Power & thermals'",
      "powercfg /x",
      "Complete-BootibleStep 'module:power' 'Power & thermals'",
    ]);
    expect(psSettledStep("module:ssh", "SSH access", "skipped", "no key")).toBe(
      "Write-BootibleStep 'module:ssh' 'SSH access' 'skipped' 'no key'",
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

/** Run the step reporting with a body, the way the setup script does, and read
 *  everything it prints. Nothing on this computer is changed. */
function runSteps(body: string, progressOn: boolean): ProgressRead[] {
  const dir = mkdtempSync(join(tmpdir(), "bootible-steps-"));
  const script = join(dir, "steps.ps1");
  writeFileSync(
    script,
    `﻿${[
      progressOn ? "$BootibleProgress = $true" : "",
      'function Write-Bootible($m) { $script:BootibleLastLine = "$m"; Write-Output "log: $m" }',
      generateStepReporting(),
      body,
    ].join("\r\n")}`,
    "utf8",
  );
  const r = spawnSync(
    PS as string,
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", `& '${script}' *>&1`],
    { encoding: "utf8", timeout: 60000 },
  );
  const reader = createProgressReader();
  return [...reader.feed(r.stdout), ...reader.flush()];
}

describe.skipIf(!PS)("step PowerShell (run)", () => {
  it("reports done, failed with the command that failed, and skipped", () => {
    const reads = runSteps(
      [
        psStepBlock("one", "First step", "Write-Bootible 'all fine'"),
        psStepBlock(
          "two",
          "Second step",
          "Write-Bootible 'reg add HKLM\\X'\nWrite-BootibleProblem '  exit code 5'\nWrite-BootibleProblem '  exit code 6'",
        ),
        psStepBlock("three", "Third: “quotes” & café", "Write-Bootible 'fine again'"),
        psSettledStep("four", "Fourth", "skipped", "no SSH public key provided"),
        "Write-BootibleEnd 'done'",
      ].join("\r\n"),
      true,
    );
    expect(progress(reads)).toEqual([
      { type: "step", step: { id: "one", label: "First step", status: "running" } },
      { type: "step", step: { id: "one", label: "First step", status: "ok" } },
      { type: "step", step: { id: "two", label: "Second step", status: "running" } },
      {
        type: "step",
        step: {
          id: "two",
          label: "Second step",
          status: "failed",
          // The first problem, with the command it came after.
          detail: "reg add HKLM\\X\nexit code 5",
        },
      },
      { type: "step", step: { id: "three", label: "Third: “quotes” & café", status: "running" } },
      // A problem in one step does not carry into the next.
      { type: "step", step: { id: "three", label: "Third: “quotes” & café", status: "ok" } },
      {
        type: "step",
        step: {
          id: "four",
          label: "Fourth",
          status: "skipped",
          detail: "no SSH public key provided",
        },
      },
      { type: "end", status: "done" },
    ]);
    expect(logs(reads)).toContain("log: all fine");
  }, 60000);

  it("prints no progress lines at first sign-in, when nothing reads them", () => {
    const reads = runSteps(
      [
        psStepBlock("one", "First step", "Write-Bootible 'all fine'"),
        "Write-BootibleEnd 'done'",
      ].join("\r\n"),
      false,
    );
    expect(progress(reads)).toEqual([]);
    expect(logs(reads)).toEqual(["log: all fine"]);
  }, 60000);
});
