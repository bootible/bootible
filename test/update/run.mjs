// The Windows update, end to end, on a CI runner: installs test build A, lets it
// find B on a feed on the runner, and checks that it downloads B, offers
// "Restart to update", and comes back as B once that is pressed. Before that it
// offers A a B signed by a different certificate, which A must refuse.
//
// Run by .github/workflows/windows-journeys.yml (job windows-update) after it has
// made two test certificates and built three installers with test/update/builder.cjs:
//   <builds>/a      version A, signed with the test certificate
//   <builds>/b      version B, signed with the test certificate
//   <builds>/other  version B, signed with the other certificate
// It installs bootible for the current user and launches it, so it is not run on
// anyone's own PC.
//
// The app is read through its own log (what it prints) and through the window,
// over the DevTools protocol, the way the accessibility walk reads it. Nothing in
// the app is changed or switched on for the test.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { launch } from "../a11y/app.mjs";

const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: this is run by the CI job windows-update.`);
  return value;
};

if (process.platform !== "win32") {
  console.log("The update test installs the Windows build. Nothing was run.");
  process.exit(0);
}
env("BOOTIBLE_CI_UPDATE_TEST");
const feedUrl = new URL(env("BOOTIBLE_CI_FEED"));
const builds = resolve(env("BOOTIBLE_CI_BUILDS"));
const out = resolve(env("BOOTIBLE_CI_ARTIFACTS"));
const A = env("BOOTIBLE_CI_VERSION_A");
const B = env("BOOTIBLE_CI_VERSION_B");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// What electron-updater gets in each phase is put here; the feed serves it.
const feedDir = join(builds, "feed");

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "pass" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
}

/** Wait for `test` to return something truthy, polling. */
async function until(test, ms, every = 1000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

function pwsh(script) {
  return execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
  }).trim();
}

/** bootible's entry in Settings, Apps for this user: its version, and the
 *  uninstaller's command, which names the folder it is installed in. */
function installed() {
  const json = pwsh(
    "Get-ChildItem HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall" +
      " | Get-ItemProperty | Where-Object { $_.DisplayName -like 'bootible*' }" +
      " | Select-Object DisplayVersion, UninstallString | ConvertTo-Json -Compress",
  );
  if (!json) return null;
  const entry = JSON.parse(json);
  return Array.isArray(entry) ? { many: entry } : entry;
}

function bootibleRunning() {
  const tasks = execFileSync("tasklist", ["/FO", "CSV", "/NH", "/FI", "IMAGENAME eq bootible.exe"], {
    encoding: "utf8",
  });
  return /bootible\.exe/i.test(tasks);
}

function stopBootible() {
  spawnSync("taskkill", ["/F", "/T", "/IM", "bootible.exe"], { stdio: "ignore" });
}

/** The installer, its blockmap and its update file of one build. electron-builder
 *  names the update file for the version's channel: ci.yml for 2.0.0-ci.N, as
 *  latest.yml is for a release. builder-debug.yml is its own notes. */
async function buildFiles(name) {
  const dir = join(builds, name);
  const files = (await readdir(dir)).filter(
    (f) =>
      (/\.yml$/.test(f) && !f.startsWith("builder-")) ||
      /^bootible-setup-.+\.exe(\.blockmap)?$/i.test(f),
  );
  return files.map((f) => join(dir, f));
}

/** Serve these builds' files on the feed, in place of whatever it held. */
async function feedServes(...names) {
  await rm(feedDir, { recursive: true, force: true });
  await mkdir(feedDir, { recursive: true });
  for (const name of names) {
    for (const file of await buildFiles(name)) {
      await cp(file, join(feedDir, file.split(/[\\/]/).pop()));
    }
  }
  return readdir(feedDir);
}

// The feed: a plain file server on the runner, as a release's files would be.
const served = [];
const server = createServer(async (req, res) => {
  const name = decodeURIComponent(new URL(req.url, feedUrl).pathname.slice(1));
  const file = join(feedDir, name);
  const ok = req.method === "GET" && /^[\w.-]+$/.test(name) && existsSync(file);
  served.push(`${req.method} ${name} ${ok ? 200 : 404}`);
  await appendFile(join(out, "feed.log"), `${req.method} ${req.url} ${ok ? 200 : 404}\n`);
  if (!ok) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200).end(await readFile(file));
});

async function run() {
  await mkdir(out, { recursive: true });
  await new Promise((r) => server.listen(Number(feedUrl.port), feedUrl.hostname, r));

  // 1. Install A, the way a person's first install runs, but silently.
  const [setupA] = (await buildFiles("a")).filter((f) => f.endsWith(".exe"));
  const install = spawnSync(setupA, ["/S"], { stdio: "inherit", timeout: 180_000 });
  check("installer A ran", install.status === 0, `exit ${install.status}`);
  const first = await until(() => {
    const entry = installed();
    return entry?.DisplayVersion === A ? entry : null;
  }, 60_000);
  check(`A (${A}) is installed`, Boolean(first), JSON.stringify(installed()));
  if (!first) return;
  // A one-click install starts the app when it finishes: not this one.
  await sleep(3000);
  stopBootible();
  const uninstaller = first.UninstallString?.match(/^"([^"]+)"/)?.[1];
  const exe = uninstaller && join(dirname(uninstaller), "bootible.exe");
  check("bootible.exe is where A was installed", Boolean(exe && existsSync(exe)), String(exe));
  if (!exe || !existsSync(exe)) return;

  // 2. A B signed by someone else is found, downloaded, and refused.
  console.log(`feed: ${(await feedServes("a", "other")).join(", ")}`);
  const refusedLog = join(out, "app-refused.log");
  let app = await launch({ exe, port: 9431, view: "platform", logTo: refusedLog });
  const refused = await until(async () => {
    const log = await readFile(refusedLog, "utf8");
    return /update refused: the installer is not signed by bootible's certificate/.test(log);
  }, 180_000);
  check(
    "a B signed with another certificate is refused",
    Boolean(refused),
    refused ? "" : "the app's log never said so: see app-refused.log",
  );
  const afterRefusal = await app.evaluate("window.bootible.appUpdate()").catch((e) => e.message);
  check(
    "after the refusal, no update is offered",
    afterRefusal?.status === "none",
    JSON.stringify(afterRefusal),
  );
  await app.close();
  stopBootible();
  await until(() => !bootibleRunning(), 30_000);

  // 3. The real B: downloaded, then offered as "Restart to update".
  console.log(`feed: ${(await feedServes("a", "b")).join(", ")}`);
  const servedBefore = served.length;
  const updateLog = join(out, "app-update.log");
  app = await launch({ exe, port: 9432, view: "platform", logTo: updateLog });
  const ready = await until(async () => {
    const state = await app.evaluate("window.bootible.appUpdate()").catch(() => null);
    return state?.status === "ready" ? state : null;
  }, 180_000);
  check(
    `A finds and downloads B (${B})`,
    ready?.version === B && ready?.busy === false,
    JSON.stringify(ready),
  );
  const downloaded = served
    .slice(servedBefore)
    .some((line) => /^GET bootible-setup-.+\.exe 200$/.test(line));
  check("B's installer came from the feed", downloaded, served.slice(servedBefore).join("; "));
  const bar = await app.evaluate(`(() => {
    const button = document.querySelector(".app-update-action");
    return { text: button?.closest("[role=status]")?.textContent ?? "", button: button?.textContent ?? "" };
  })()`);
  check(
    'the window offers "Restart to update"',
    bar.button === "Restart to update" && bar.text.includes(`bootible ${B} is ready`),
    JSON.stringify(bar),
  );
  if (!ready) {
    await app.close();
    return;
  }

  // 4. Press it: the app quits, B installs silently, and the app opens again.
  await app.evaluate(`document.querySelector(".app-update-action").click()`);
  const quit = await Promise.race([app.exited.then(() => true), sleep(60_000).then(() => false)]);
  check("the app quits to install the update", quit);
  const second = await until(() => {
    const entry = installed();
    return entry?.DisplayVersion === B ? entry : null;
  }, 180_000);
  check(`B (${B}) is installed`, Boolean(second), JSON.stringify(installed()));
  const reopened = await until(() => bootibleRunning(), 60_000);
  check("the app opens again after the update", Boolean(reopened));
  await app.close();
  stopBootible();
  await until(() => !bootibleRunning(), 30_000);

  // 5. Opened again from where A was installed, the app says it is B.
  app = await launch({ exe, port: 9433, view: "platform", logTo: join(out, "app-after.log") });
  const version = await app.evaluate("window.bootible.version").catch((e) => e.message);
  check("the installed app is B", version === B, `the app says it is ${version}`);
  await app.close();
  stopBootible();
}

try {
  await run();
} catch (error) {
  check("the test ran to the end", false, error.stack ?? String(error));
} finally {
  server.close();
  stopBootible();
}

const failed = results.filter((r) => !r.ok);
const summary = [
  "## Windows update, end to end",
  "",
  `A ${A} → B ${B}, from a feed on the runner, signed with test certificates.`,
  "",
  "| Check | Result |",
  "|---|---|",
  ...results.map((r) => `| ${r.name} | ${r.ok ? "pass" : `**FAIL** ${r.detail.replaceAll("|", "\\|")}`} |`),
  "",
].join("\n");
await writeFile(join(out, "summary.md"), summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
console.log(failed.length === 0 ? `\n${results.length} checks passed.` : `\n${failed.length} of ${results.length} checks failed.`);
process.exit(failed.length === 0 ? 0 : 1);
