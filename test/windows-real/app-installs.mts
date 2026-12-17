// The apps that come from a GitHub release or are a website, installed for real on
// a GitHub Windows runner by the setup script's own blocks, then looked for by the
// app's own Verify: Quiver Launcher, Decomp Buddy, RecompLauncher and Amazon Luna.
//
//   npx tsx test/windows-real/app-installs.mts
//
// Run from the repository root. A download GitHub refuses is "not checked", never a
// failure: a failure means the installer, its silent switch or the check is wrong.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { getSelectedGithubReleases, getSelectedWebApps } from "../../packages/core/src/apps.ts";
import { generateGithubReleaseInstall } from "../../packages/core/src/github-install.ts";
import { generateWindowsWebApps } from "../../packages/core/src/web-app.ts";
import { windowsVerifyChecks } from "../../packages/core/src/windows-verify.ts";

const APPS = ["quiver", "decompbuddy", "recomplauncher", "luna"];
const ROOT = "C:\\bootible-apps";

// It installs apps, so it runs only on a throwaway runner.
if (process.env.GITHUB_ACTIONS !== "true") {
  console.error("app-installs.mts installs apps; it runs only on a GitHub runner.");
  process.exit(2);
}

/** Run Windows PowerShell 5.1 code from a file, as the setup script runs. */
function ps(name: string, code: string): string {
  const file = `${ROOT}\\${name}.ps1`;
  writeFileSync(file, `\uFEFF${code}`, "utf8");
  const r = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 15 * 60_000 },
  );
  return `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
}

mkdirSync(ROOT, { recursive: true });
const log = `${ROOT}\\apps.log`;
writeFileSync(log, "");
ps(
  "install",
  `$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
function Write-Bootible([string]$Line) { Add-Content -LiteralPath '${log}' -Value $Line -Encoding utf8 }
${generateGithubReleaseInstall(getSelectedGithubReleases(APPS), `'${ROOT}'`)}
${generateWindowsWebApps(getSelectedWebApps(APPS))}`,
);
const lines = readFileSync(log, "utf8").replace(/^\uFEFF/, "");
console.log(lines);

const checks = windowsVerifyChecks({
  schema: 1,
  os: "windows",
  path: "strip",
  config: { device: "rog-ally", modules: ["apps"], settings: { selected_apps: APPS } },
} as Parameters<typeof windowsVerifyChecks>[0]);

const rows: string[] = [];
let failed = false;
for (const id of APPS) {
  const check = checks.find((c) => c.id.startsWith("apps:") && c.id.endsWith(`:${id}`));
  const found = check ? ps(`check-${id}`, `& {\n${check.body}\n}`) : "Verify has no check for it";
  const refused = lines.includes(`${id} download failed`);
  const result = found === "True" ? "passed" : refused ? "not checked" : "failed";
  if (result === "failed") failed = true;
  rows.push(`| ${check?.label ?? id} | ${result} | ${found.replace(/\s+/g, " ").slice(0, 200)} |`);
}
const summary = `## Apps from GitHub and the web\n\n| App | Result | Verify said |\n| --- | --- | --- |\n${rows.join("\n")}\n`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (failed) process.exit(1);
