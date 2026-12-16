import { describe, expect, it, vi } from "vitest";
import type { Job } from "./jobs";
import { REOPEN_BUSY, type ReopenDeps, reopenApp } from "./reopen";

const deps = (over: Partial<ReopenDeps> = {}) => ({
  jobs: { active: () => [] },
  platform: "darwin" as NodeJS.Platform,
  packaged: true,
  exe: "/Applications/bootible.app/Contents/MacOS/bootible",
  relaunch: vi.fn(),
  quit: vi.fn(),
  ...over,
});

describe("reopenApp", () => {
  it("opens the app again the way Finder does on a Mac, then quits", () => {
    const d = deps();
    expect(reopenApp(d)).toEqual({ ok: true });
    expect(d.relaunch).toHaveBeenCalledWith({
      execPath: "/usr/bin/open",
      args: ["-n", "/Applications/bootible.app"],
    });
    expect(d.quit).toHaveBeenCalledOnce();
  });

  it("starts itself again where there is no app bundle to open", () => {
    for (const over of [{ packaged: false }, { platform: "linux" as const }]) {
      const d = deps(over);
      expect(reopenApp(d)).toEqual({ ok: true });
      expect(d.relaunch).toHaveBeenCalledWith();
      expect(d.quit).toHaveBeenCalledOnce();
    }
  });

  it("stays open while something is running, and says so", () => {
    const d = deps({ jobs: { active: () => [{} as Job] } });
    expect(reopenApp(d)).toEqual({ ok: false, error: { message: REOPEN_BUSY } });
    expect(d.relaunch).not.toHaveBeenCalled();
    expect(d.quit).not.toHaveBeenCalled();
  });
});
