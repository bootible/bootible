import { describe, expect, it } from "vitest";
import { getSelectedWebApps } from "./apps";
import { generateWindowsWebApps } from "./web-app";

describe("generateWindowsWebApps", () => {
  it("is empty when no web app is selected", () => {
    expect(generateWindowsWebApps(getSelectedWebApps(["steam", "nope"]))).toBe("");
  });

  it("puts Luna in the shared Start menu, in a window of its own", () => {
    const s = generateWindowsWebApps(getSelectedWebApps(["luna"]));
    expect(s).toContain("Start Menu\\Programs\\Amazon Luna.lnk");
    expect(s).toContain("$env:ProgramData");
    expect(s).toContain("'--app=https://luna.amazon.com/'");
    expect(s).toContain("msedge.exe");
  });
});
