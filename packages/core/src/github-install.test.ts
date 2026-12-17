import { describe, expect, it } from "vitest";
import { generateGithubReleaseInstall } from "./github-install";

const greenlight = {
  id: "greenlight",
  repo: "unknownskl/greenlight",
  assetPattern: "^Greenlight-Setup-.*\\.exe$",
  silentArgs: "/S",
};

describe("generateGithubReleaseInstall", () => {
  it("is empty when no GitHub-release apps are selected", () => {
    expect(generateGithubReleaseInstall([], "$Root")).toBe("");
  });

  it("resolves + downloads the matched asset from the latest release", () => {
    const s = generateGithubReleaseInstall([greenlight], "$Root");
    expect(s).toContain("'unknownskl/greenlight'"); // repo in the entry
    expect(s).toContain("api.github.com/repos/$($g.repo)/releases/latest"); // latest-release lookup
    expect(s).toContain("'^Greenlight-Setup-.*\\.exe$'"); // the asset-name pattern
    expect(s).toContain("Invoke-WebRequest");
  });

  it("falls back to the release web pages when GitHub's API turns the request away", () => {
    // A real Ally lost Greenlight to "API rate limit exceeded": GitHub allows 60
    // unauthenticated API calls an hour per address, shared by the whole LAN.
    const s = generateGithubReleaseInstall([greenlight], "$Root");
    const api = s.indexOf("api.github.com/repos/$($g.repo)/releases/latest");
    const web = s.indexOf("https://github.com/$($g.repo)/releases/latest");
    expect(web).toBeGreaterThan(api);
    expect(s).toContain("/releases/expanded_assets/");
    expect(s).toContain("/releases/download/");
  });

  it("installs elevated first, since Greenlight's installer requires admin", () => {
    // Queued for the user session, Windows refused it: "The requested operation
    // requires elevation" (its manifest asks for requireAdministrator).
    const s = generateGithubReleaseInstall([greenlight], "$Root");
    const run = s.indexOf("Start-Process -FilePath $dest -ArgumentList $g.args -Wait -PassThru");
    expect(run).toBeGreaterThan(s.indexOf("Push-Location $env:TEMP"));
    expect(run).toBeLessThan(s.indexOf("$ghLines +="));
  });

  it("logs why a queued install failed instead of dropping it", () => {
    const s = generateGithubReleaseInstall([greenlight], "$Root");
    expect(s).toMatch(/\$ghLines \+= \('try \{ .*\} catch \{ .* failed: \$_/);
  });

  it("runs the silent installer in the USER session via RunOnce (per-user installer)", () => {
    const s = generateGithubReleaseInstall([greenlight], "$Root");
    expect(s).toContain("RunOnce");
    expect(s).toContain("/S");
  });

  it("makes the RunOnce key first, since New-ItemProperty won't and a fresh profile can lack it", () => {
    // A GitHub Windows runner's profile had no RunOnce key (14 December 2026):
    // Apollo's retry was never queued, and the log still said it was.
    const s = generateGithubReleaseInstall([greenlight], "$Root");
    const guard = s.indexOf(
      "if (-not (Test-Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce')) { New-Item -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' -Force | Out-Null }",
    );
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(s.indexOf("-Name 'BootibleGithubInstall'"));
  });

  it("looks past GitHub's latest release for a project that only ships pre-releases", () => {
    // RecompLauncher marks every release a pre-release, so releases/latest
    // answers 404 in the API and sends a browser to the list (December 2026).
    const s = generateGithubReleaseInstall([{ ...greenlight, prerelease: true }], "$Root");
    expect(s).toContain("pre=$true");
    expect(s).toContain("api.github.com/repos/$($g.repo)/releases?per_page=10");
    expect(s).toContain("https://github.com/$($g.repo)/releases.atom");
    expect(generateGithubReleaseInstall([greenlight], "$Root")).toContain("pre=$false");
  });

  it("single-quote-escapes embedded values", () => {
    const s = generateGithubReleaseInstall(
      [{ id: "x", repo: "a/b", assetPattern: "it's.exe", silentArgs: "/S" }],
      "$Root",
    );
    expect(s).toContain("'it''s.exe'");
  });
});
