import { describe, expect, it } from "vitest";
import {
  hasResult,
  parseRunRecord,
  pidAlive,
  type RunRecord,
  serializeRunRecord,
} from "./run-record";

const record: RunRecord = {
  writer: "deck-reimage",
  kind: "deck-reimage",
  context: "deck-write",
  label: "Writing the SteamOS USB drive (Test Stick 32 GB)",
  disk: { number: 3, name: "Test Stick", sizeGb: 32 },
  eraseFromPct: 47,
  progressFile: "C:\\Temp\\bootible-run-aa.ndjson",
  cancelFile: "C:\\Temp\\bootible-run-aa.cancel",
  lockFile: "C:\\Temp\\bootible-run-aa.lock",
  runnerPath: "C:\\Temp\\bootible-run-aa.ps1",
};

describe("run record", () => {
  it("reads back what it wrote", () => {
    expect(parseRunRecord(serializeRunRecord(record))).toEqual(record);
  });

  it("refuses text that is not JSON", () => {
    expect(parseRunRecord("not json")).toBeNull();
    expect(parseRunRecord("null")).toBeNull();
  });

  it.each([
    ["an unknown writer", { writer: "format-c" }],
    ["an unknown job kind", { kind: "android-apply" }],
    ["a missing label", { label: "" }],
    ["a disk number that is not a whole number", { disk: { number: 1.5, name: "x", sizeGb: 1 } }],
    ["a missing lock file", { lockFile: undefined }],
  ])("refuses %s", (_name, change) => {
    expect(parseRunRecord(JSON.stringify({ ...record, ...change }))).toBeNull();
  });

  it("drops fields it does not know", () => {
    const parsed = parseRunRecord(JSON.stringify({ ...record, extra: "x" }));
    expect(parsed).toEqual(record);
  });
});

describe("hasResult", () => {
  const line = (pct: number, status: string): string =>
    `${JSON.stringify({ pct, message: "m", status })}\r\n`;

  it("is false while the write only reports progress", () => {
    expect(hasResult("")).toBe(false);
    expect(hasResult(line(1, "running") + line(55, "running"))).toBe(false);
  });

  it.each(["done", "error", "cancelled"])("is true once the write reports %s", (status) => {
    expect(hasResult(line(55, "running") + line(100, status))).toBe(true);
  });

  it("does not take waiting for the person as the end", () => {
    expect(hasResult(`${JSON.stringify({ pct: 46, message: "m", status: "waiting" })}\n`)).toBe(
      false,
    );
  });

  it("reads a last line that has no line end yet", () => {
    expect(hasResult(JSON.stringify({ pct: 100, message: "m", status: "done" }))).toBe(true);
  });
});

describe("pidAlive", () => {
  const failing = (code: string) => () => {
    throw Object.assign(new Error(code), { code });
  };
  it("is alive when the process answers, or is root's and refuses", () => {
    expect(pidAlive(1, () => true)).toBe(true);
    expect(pidAlive(1, failing("EPERM"))).toBe(true);
  });
  it("is gone when there is no such process", () => {
    expect(pidAlive(1, failing("ESRCH"))).toBe(false);
  });
  it("finds this test's own process", () => {
    expect(pidAlive(process.pid)).toBe(true);
  });
});
