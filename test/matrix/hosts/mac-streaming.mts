// Installs Sunshine and Moonlight with the app's own code, from their makers'
// latest releases, into a scratch Applications folder on a Mac runner.
//   npx tsx test/matrix/hosts/mac-streaming.mts
//
// A release that can't be downloaded says nothing about bootible, so that is
// reported as not checked. GITHUB_TOKEN, when set, only avoids the runner's
// shared rate limit on GitHub's API.
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installMacApp, type MacInstallDeps, MOONLIGHT, SUNSHINE } from "../../../packages/app/src/main/mac-apps.ts";

const applications = join(mkdtempSync(join(tmpdir(), "streaming-")), "Applications");
mkdirSync(applications);
const token = process.env.GITHUB_TOKEN;
const deps: MacInstallDeps = {
  arch: process.arch,
  applications: [applications],
  fetch: (url, init) =>
    fetch(url, {
      ...init,
      headers: {
        ...(init?.headers as Record<string, string>),
        ...(token && String(url).startsWith("https://api.github.com/") ? { Authorization: `Bearer ${token}` } : {}),
      },
    }),
  run: (cmd, args, signal) =>
    new Promise((resolve, reject) => {
      execFile(cmd, args, { encoding: "utf8", signal }, (error, stdout, stderr) => {
        console.log(`  ${cmd} ${args[0]}: ${error ? `failed. ${stderr.trim()}` : "ok"}`);
        if (error) reject(error);
        else resolve(stdout);
      });
    }),
};

let failed = 0;
for (const app of [SUNSHINE, MOONLIGHT]) {
  console.log(`${app.name}:`);
  try {
    const first = await installMacApp(app, new AbortController().signal, deps);
    const again = await installMacApp(app, new AbortController().signal, deps);
    const installed = join(applications, `${app.name}.app`);
    const signed = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=2", installed], { encoding: "utf8" }).stderr;
    console.log(signed.split("\n").filter((l) => /^(Identifier|Authority|TeamIdentifier)/.test(l)).join("\n"));
    if (first !== "installed" || again !== "already-installed" || !existsSync(installed)) {
      throw new Error(`installed: ${first}, then ${again}`);
    }
    console.log(`${app.name} passed`);
  } catch (error) {
    const said = (error as Error).message;
    if (/^Download failed|fetch failed/.test(said)) {
      console.log(`${app.name} not checked: ${said}`);
      continue;
    }
    failed++;
    console.error(`${app.name} failed: ${said}`);
  }
}
process.exit(failed > 0 ? 1 : 0);
