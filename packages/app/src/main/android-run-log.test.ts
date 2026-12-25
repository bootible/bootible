import { describe, expect, it } from "vitest";
import { resultLine, stepLine } from "./android-run-log";

describe("the log of a run on an Android device", () => {
  it("writes a step with its state, and its detail when it has one", () => {
    expect(stepLine({ id: "app:obtainium", label: "Install Obtainium", status: "running" })).toBe(
      "running: Install Obtainium",
    );
    expect(
      stepLine({
        id: "app:eden",
        label: "Install Eden",
        status: "failed",
        detail: "No APK found on https://example.org/",
      }),
    ).toBe("failed: Install Eden (No APK found on https://example.org/)");
  });

  it("ends with how the run went", () => {
    const base = { ok: 7, failed: 1, skipped: 30, dryRun: false, changed: [] };
    expect(resultLine(base)).toBe("Finished: 7 done, 1 failed, 30 skipped");
    expect(resultLine({ ...base, cancelled: true })).toBe("Stopped: 7 done, 1 failed, 30 skipped");
    expect(resultLine({ ...base, blocked: "Couldn't read the device." })).toBe(
      "Not started: Couldn't read the device.",
    );
  });
});
