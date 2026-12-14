// A ROG Ally setup with Apollo and Sunshine, made by core the way the app makes
// its kit (packages/app/src/main/strip-kit.ts), run end to end on a GitHub
// Windows runner. It checks hardware-tasks.md items 13 and 14 and the log line
// in item 9:
//
//   13  Apollo installs, the app's own Verify finds it, and it sits beside
//       Sunshine: its own folder and service, Sunshine's folder, settings and
//       service left alone.
//   14  The end-of-setup announce on UDP port 24474 reaches a listener, and the
//       app's beacon parser takes it as the device it just built.
//    9  The setup log names no runstrip.bat, a file neither the kit nor a script
//       made on bootible.dev has.
//
//   npx tsx test/windows-real/ally-setup.mts
//
// Run from the repository root, elevated (a runner's account is). It writes the
// job summary to $GITHUB_STEP_SUMMARY. Anything the runner can't give (no
// winget, a download refused, broadcasts not looped back) is "not checked" with
// the reason, never a failure: a failure means the setup is wrong.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  BEACON_PORT,
  buildConfig,
  buildSettings,
  generateStripLauncher,
  generateStripScript,
  parseBeacon,
  parseVerifyOutput,
  readProbedManifest,
  resolveModules,
  type UsbBuildRequest,
  type VerifyCheck,
  verifyPlan,
} from "@bootible/core";

const ROOT = "C:\\bootible";
const KIT = "C:\\bootible-prep";
const SETUP_LIMIT_MS = 45 * 60_000;
const BEACON_WAIT_MS = 60_000;

type Result = "passed" | "failed" | "not checked";
const rows: { item: string; check: string; result: Result; detail: string }[] = [];
const notes: string[] = [];
const record = (item: string, check: string, result: Result, detail = "") => {
  rows.push({ item, check, result, detail });
  const tag = result === "failed" ? "error" : result === "not checked" ? "warning" : "notice";
  console.log(`::${tag} title=${item}: ${check}::${result}${detail ? `: ${detail}` : ""}`);
};

/** Run PowerShell 5.1 code from a file (no command-line quoting) and return what it printed. */
function ps(code: string): string {
  const file = join(KIT, "probe.ps1");
  writeFileSync(file, code, "utf8");
  const r = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file],
    {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  return `${r.stdout ?? ""}`.trim();
}

/** A log written by Windows PowerShell 5.1's Tee-Object is UTF-16 with a BOM. */
function readLog(path: string): string {
  if (!existsSync(path)) return "";
  const buf = readFileSync(path);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  return buf.toString("utf8").replace(/^\uFEFF/, "");
}

// It installs apps and wipes C:\bootible, so it runs only on a throwaway runner.
if (process.env.GITHUB_ACTIONS !== "true") {
  console.error("ally-setup.mts changes the machine it runs on; it runs only on a GitHub runner.");
  process.exit(2);
}

// ── The setup, made by core as the app makes its kit ────────────────────────────
// Sunshine is the remote-access choice and Apollo comes from the app list. Razer
// Synapse is left out: its installer is Razer's own window, for a person to
// finish, and it wants Razer hardware the runner doesn't have.
const req: UsbBuildRequest = {
  modules: [],
  remoteAccess: { sunshine: true },
  selectedApps: ["apollo"],
  account: { mode: "local" },
};
const buildId = randomBytes(6).toString("hex");
const config = buildConfig({
  device: "rog-ally",
  modules: resolveModules(req),
  settings: { ...buildSettings(req), build_id: buildId },
});
rmSync(KIT, { recursive: true, force: true });
rmSync(ROOT, { recursive: true, force: true });
mkdirSync(KIT, { recursive: true });
const script = join(KIT, "bootible.ps1");
// The same byte order mark the app writes, so Windows PowerShell 5.1 reads UTF-8.
writeFileSync(script, `\uFEFF${generateStripScript(config)}`, "utf8");
writeFileSync(join(KIT, "bootible.bat"), generateStripLauncher(), "ascii");
notes.push(
  `- The setup: modules ${config.modules?.join(", ")}; apps ${req.selectedApps?.join(", ")}; build ${buildId}.`,
);

// ── The listener the app's "Find my device" would be ───────────────────────────
const beacons: { from: string; mine: boolean; buildId: string; hostname: string }[] = [];
let selfTestSeen = false;
const selfTest = `bootible-selftest-${buildId}`;
const listener = createSocket({ type: "udp4", reuseAddr: true });
listener.on("message", (buf, from) => {
  if (buf.toString("utf8") === selfTest) {
    selfTestSeen = true;
    return;
  }
  const device = parseBeacon(buf, buildId);
  if (device) {
    beacons.push({
      from: from.address,
      mine: device.mine,
      buildId: device.buildId,
      hostname: device.hostname,
    });
  }
});
const bound = await new Promise<string>((resolve) => {
  listener.once("error", (e) => resolve(e.message));
  listener.bind(BEACON_PORT, () => resolve(""));
});

// Can this runner hear its own broadcast at all? If not, a missing beacon says
// nothing about the setup.
if (!bound) {
  const sender = createSocket("udp4");
  await new Promise<void>((resolve) => sender.bind(0, () => resolve()));
  sender.setBroadcast(true);
  for (let i = 0; i < 5 && !selfTestSeen; i++) {
    sender.send(selfTest, BEACON_PORT, "255.255.255.255");
    await new Promise((r) => setTimeout(r, 500));
  }
  sender.close();
}

// ── Run it, as bootible.bat does: elevated, then the user-scope queue ──────────
console.log(`--- running ${script} ---`);
const started = Date.now();
const exit = await new Promise<number | "timeout">((resolve) => {
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-FromLauncher"],
    { stdio: ["pipe", "inherit", "inherit"], cwd: KIT },
  );
  // The kit asks for a GitHub user when no SSH key was chosen; Enter skips it.
  child.stdin.end("\r\n");
  const timer = setTimeout(() => {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
    resolve("timeout");
  }, SETUP_LIMIT_MS);
  child.on("close", (code) => {
    clearTimeout(timer);
    resolve(code ?? 1);
  });
});
const minutes = ((Date.now() - started) / 60_000).toFixed(1);
notes.push(`- The setup script ran for ${minutes} minutes and exited ${exit}.`);
const userInstalls = join(ROOT, "user-installs.ps1");
if (existsSync(userInstalls)) {
  console.log("--- user-installs.ps1, as bootible.bat runs it ---");
  spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", userInstalls], {
    stdio: "inherit",
  });
}

const log = readLog(join(ROOT, "strip.log"));
console.log("--- strip.log ---");
console.log(log);
const finished = log.includes("bootible strip complete");
const wingetMissing =
  /winget(\.exe)?' is not recognized|The term 'winget'/i.test(log) ||
  !ps("(Get-Command winget -ErrorAction SilentlyContinue).Source");

if (exit === "timeout") {
  record(
    "9, 13, 14",
    "Setup ran to the end",
    "failed",
    `still running after ${SETUP_LIMIT_MS / 60_000} minutes`,
  );
} else if (!finished) {
  record("9, 13, 14", "Setup ran to the end", "failed", "the log has no 'bootible strip complete'");
} else {
  record("9, 13, 14", "Setup ran to the end", "passed");
}

// ── Item 9: the runstrip log line ─────────────────────────────────────────────
if (!log) {
  record("9", "The log names no runstrip.bat", "failed", `no log at ${ROOT}\\strip.log`);
} else if (/runstrip/i.test(log)) {
  const line = log.split(/\r?\n/).find((l) => /runstrip/i.test(l)) ?? "";
  record("9", "The log names no runstrip.bat", "failed", line.trim());
} else {
  const queued = log.split(/\r?\n/).find((l) => l.includes("install for your account"));
  record(
    "9",
    "The log names no runstrip.bat",
    "passed",
    queued
      ? `queued line: ${queued.replace(/^\[[^\]]*\]\s*/, "")}`
      : "nothing had to finish in the person's session on this run",
  );
}

// ── Item 13: the app's own Verify, from the build.json the setup saved ─────────
const manifestText = existsSync(join(ROOT, "build.json"))
  ? readFileSync(join(ROOT, "build.json"), "utf8")
  : "";
const manifest = readProbedManifest(manifestText);
/** Verify as the app runs it, through the device's login shell (cmd by default). */
function runVerify(): VerifyCheck[] {
  if (!manifest) return [];
  const plan = verifyPlan(manifest);
  if (plan.upload) writeFileSync(plan.upload, plan.script, "ascii");
  const v = spawnSync("cmd.exe", ["/c", plan.remote], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 600_000,
  });
  return parseVerifyOutput(v.stdout ?? "");
}
const APOLLO = "apps:github:apollo";
const RUN_ONCE = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce";
const stamp = (line: string) => line.replace(/^\[[^\]]*\]\s*/, "").trim();
let checks: VerifyCheck[] = [];
if (!manifest) {
  record("13", "Verify finds Apollo", "failed", `no build manifest at ${ROOT}\\build.json`);
} else {
  checks = runVerify();
  // An installer that fails as administrator is queued for the next sign-in.
  // Verify must say so rather than call it installed; then the sign-in is played
  // here, as Windows would: the RunOnce value goes, and its command runs.
  const queued = ps(
    `(Get-ItemProperty '${RUN_ONCE}' -Name BootibleGithubInstall -ErrorAction SilentlyContinue).BootibleGithubInstall`,
  );
  if (queued) {
    const first = checks.find((c) => c.id === APOLLO);
    const why = log.split(/\r?\n/).find((l) => /apollo elevated install gave/i.test(l)) ?? "";
    record(
      "13",
      "Verify while Apollo waits for the next sign-in",
      first?.status === "skip" ? "passed" : "failed",
      `${stamp(why)}; Verify said ${first?.status ?? "nothing"}${first?.detail ? `: ${first.detail}` : ""}`,
    );
    ps(
      `Remove-ItemProperty -Path '${RUN_ONCE}' -Name BootibleGithubInstall -ErrorAction SilentlyContinue`,
    );
    console.log(`--- the next sign-in: ${queued} ---`);
    spawnSync("cmd.exe", ["/c", queued], { stdio: "inherit", timeout: 600_000 });
    const signInLog = readLog(join(ROOT, "github-installs.log"));
    notes.push(
      `- At the sign-in played after the setup, github-installs.log said: ${signInLog.trim() || "nothing"}.`,
    );
    checks = runVerify();
  }
  const apollo = checks.find((c) => c.id === APOLLO);
  const fetchLine = log
    .split(/\r?\n/)
    .find((l) => /apollo download failed|no asset matched/i.test(l));
  if (!apollo) {
    record("13", "Verify finds Apollo", "failed", "Verify has no check for Apollo");
  } else if (apollo.status === "pass") {
    record("13", "Verify finds Apollo", "passed");
  } else if (
    fetchLine &&
    /download failed/i.test(fetchLine) &&
    /\(4\d\d\)|\(5\d\d\)|remote server|Unable to connect|timed out|could not be resolved|underlying connection/i.test(
      fetchLine,
    )
  ) {
    record(
      "13",
      "Verify finds Apollo",
      "not checked",
      `GitHub refused the runner: ${stamp(fetchLine)}`,
    );
  } else {
    record(
      "13",
      "Verify finds Apollo",
      "failed",
      `${apollo.status}: ${apollo.detail}${fetchLine ? ` (log: ${stamp(fetchLine)})` : ""}`,
    );
  }
}

// Apollo and Sunshine can't run at once, so the setup lets only the chosen one
// (Sunshine, the default) start with Windows; Verify checks it.
if (checks.length) {
  const starts = checks.find((c) => c.id === "streaming:starts-with-windows");
  if (!starts) {
    record("13", "Only Sunshine starts with Windows", "failed", "Verify has no check for it");
  } else {
    const result =
      starts.status === "pass" ? "passed" : starts.status === "skip" ? "not checked" : "failed";
    record("13", starts.label, result, starts.detail);
  }
}

// ── Item 13: Apollo beside Sunshine ───────────────────────────────────────────
type Facts = {
  services: { Name: string; State: string; StartMode: string; PathName: string }[];
  entries: { DisplayName: string; DisplayVersion: string; UninstallString: string }[];
  tcp: { port: number; path: string }[];
  udp: { port: number; path: string }[];
  sunshineExe: boolean;
  sunshineConf: string[];
  configFiles: string[];
};
/** The two streaming hosts as Windows sees them: installs, services, settings
 *  and who holds each streaming port. Null when it can't be read. */
function streamingHosts(): Facts | null {
  const json = ps(`
$keys = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
$ports = 47984, 47989, 47990, 47998, 47999, 48000, 48010
function Owner($id) { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($p.Path) { $p.Path } else { "pid $id" } }
[pscustomobject]@{
  services = @(Get-CimInstance Win32_Service | Where-Object { $_.Name -match 'sunshine|apollo' -or $_.PathName -match 'sunshine|apollo' } | Select-Object Name, State, StartMode, PathName)
  entries = @(Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match '^(Sunshine|Apollo)' } | Select-Object DisplayName, DisplayVersion, UninstallString)
  tcp = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ports -contains $_.LocalPort } | ForEach-Object { [pscustomobject]@{ port = [int]$_.LocalPort; path = (Owner $_.OwningProcess) } } | Sort-Object port, path -Unique)
  udp = @(Get-NetUDPEndpoint -ErrorAction SilentlyContinue | Where-Object { $ports -contains $_.LocalPort } | ForEach-Object { [pscustomobject]@{ port = [int]$_.LocalPort; path = (Owner $_.OwningProcess) } } | Sort-Object port, path -Unique)
  sunshineExe = (Test-Path 'C:\\Program Files\\Sunshine\\sunshine.exe')
  # As plain strings: Get-Content's lines carry properties ConvertTo-Json would write out.
  sunshineConf = @(Get-Content 'C:\\Program Files\\Sunshine\\config\\sunshine.conf' -ErrorAction SilentlyContinue | ForEach-Object { [string]$_ })
  configFiles = @(Get-ChildItem 'C:\\Program Files\\Sunshine\\config', 'C:\\Program Files\\Apollo\\config' -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName + ' written ' + $_.LastWriteTimeUtc.ToString('o') })
} | ConvertTo-Json -Depth 4 -Compress`);
  try {
    return JSON.parse(json) as Facts;
  } catch {
    console.log(`couldn't read the streaming hosts: ${json}`);
    return null;
  }
}

/** "TCP 47990" -> the programs holding it. */
function portOwners(f: Facts): Map<string, Set<string>> {
  const owners = new Map<string, Set<string>>();
  for (const t of [
    ...(f.tcp ?? []).map((t) => ({ ...t, p: `TCP ${t.port}` })),
    ...(f.udp ?? []).map((t) => ({ ...t, p: `UDP ${t.port}` })),
  ]) {
    const set = owners.get(t.p) ?? new Set<string>();
    set.add(t.path);
    owners.set(t.p, set);
  }
  return owners;
}

function hostRows(when: string, f: Facts): string[] {
  return [
    "",
    `Streaming hosts ${when}:`,
    "",
    "| What | Seen |",
    "|---|---|",
    ...(f.entries ?? []).map(
      (e) =>
        `| Installed | ${e.DisplayName} ${e.DisplayVersion ?? ""} (\`${e.UninstallString}\`) |`,
    ),
    ...(f.services ?? []).map(
      (s) => `| Service | ${s.Name}: ${s.State}, starts ${s.StartMode} (\`${s.PathName}\`) |`,
    ),
    ...[...portOwners(f)].map(([port, set]) => `| ${port} | \`${[...set].join("`, `")}\` |`),
    ...(f.configFiles ?? []).map((file) => `| Settings file | \`${file}\` |`),
    "",
  ];
}

const sunshineHolds = (f: Facts, port: string) =>
  [...(portOwners(f).get(port) ?? [])].some((p) => /\\Sunshine\\sunshine\.exe$/i.test(p));

const before = streamingHosts();
if (!before) {
  record("13", "Apollo beside Sunshine", "not checked", "couldn't read the services and ports");
} else {
  notes.push(...hostRows("after the setup", before));
  const services = before.services ?? [];
  const apolloEntry = (before.entries ?? []).find((e) => /^Apollo/.test(e.DisplayName));
  const sunService = services.find((s) => s.Name === "SunshineService");
  const apolloService = services.find((s) => /apollo/i.test(`${s.Name} ${s.PathName}`));
  const apolloDir =
    apolloEntry?.UninstallString?.replace(/^"|"$/g, "").replace(/\\[^\\]*$/, "") ?? "";
  if (!before.sunshineExe) {
    record(
      "13",
      "Apollo beside Sunshine",
      "not checked",
      wingetMissing
        ? "Sunshine installs with winget, and this runner has no winget"
        : "Sunshine is not installed, so there is nothing for Apollo to sit beside",
    );
  } else if (!apolloEntry || !apolloService) {
    record(
      "13",
      "Apollo beside Sunshine",
      "not checked",
      "Apollo or its service is not installed (see Verify finds Apollo)",
    );
  } else {
    // Installed side by side: Apollo in its own folder with its own service, and
    // Sunshine's folder, settings and service as the setup left them.
    const problems: string[] = [];
    if (/\\Sunshine$/i.test(apolloDir))
      problems.push(`Apollo went into Sunshine's folder (${apolloDir})`);
    if (!sunService) problems.push("SunshineService is gone");
    if (apolloService.Name === "SunshineService") problems.push("Apollo took over SunshineService");
    if (!(before.sunshineConf ?? []).some((l) => /^\s*csrf_allowed_origins\s*=/.test(l)))
      problems.push("Sunshine's settings lost the web page addresses the setup wrote");
    record(
      "13",
      "Apollo installed beside Sunshine",
      problems.length ? "failed" : "passed",
      problems.length
        ? problems.join("; ")
        : `Apollo in ${apolloDir} with ${apolloService.Name} (${apolloService.State}); SunshineService ${sunService?.State}`,
    );

    // Running: start Apollo while Sunshine runs, then on its own, then give
    // Sunshine back. Sunshine was set up first and must keep its service and
    // ports; two programs on one port would be the fight.
    if (sunService?.State !== "Running" || !sunshineHolds(before, "TCP 47990")) {
      record(
        "13",
        "Sunshine keeps working when Apollo starts",
        "not checked",
        "Sunshine is not running with its web page on this runner, so there is nothing to keep",
      );
    } else {
      const apolloName = apolloService.Name;
      /** Start Apollo's service, look after 20 s, stop it again. */
      const tryApollo = (when: string) => {
        const startedAt = new Date().toISOString();
        const startError = ps(
          `try { Start-Service -Name '${apolloName}' -ErrorAction Stop } catch { $_.Exception.Message }; Start-Sleep -Seconds 20`,
        );
        const hosts = streamingHosts();
        // What Windows' service manager said about it since the start.
        const scm = ps(
          `Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Service Control Manager'; StartTime = [datetime]'${startedAt}' } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'Apollo' } | Select-Object -First 2 | ForEach-Object { $_.Message -replace '\\s+', ' ' }`,
        );
        ps(`Stop-Service -Name '${apolloName}' -Force -ErrorAction SilentlyContinue`);
        if (hosts) notes.push(...hostRows(when, hosts));
        const state = (hosts?.services ?? []).find((s) => s.Name === apolloName)?.State ?? "gone";
        const ports = hosts
          ? [...portOwners(hosts)]
              .filter(([, set]) => [...set].some((p) => /\\Apollo\\/i.test(p)))
              .map(([port]) => port)
          : [];
        const ran = state === "Running" || ports.length > 0;
        const why = [startError, scm].filter(Boolean).join("; ") || "no error was given";
        return { hosts, ran, state, ports, why };
      };

      const together = tryApollo(`with ${apolloName} started while Sunshine runs`);
      ps("Stop-Service -Name SunshineService -Force -ErrorAction SilentlyContinue");
      const alone = tryApollo(`with ${apolloName} started and Sunshine stopped`);
      // Give Sunshine back once nothing of Apollo's is left running, as after
      // a person turns Apollo off.
      const apolloLeft = ps(
        "$end = (Get-Date).AddSeconds(30); while ((Get-Date) -lt $end -and (Get-Process | Where-Object { $_.Path -like 'C:\\Program Files\\Apollo\\*' })) { Start-Sleep -Seconds 1 }; (Get-Process | Where-Object { $_.Path -like 'C:\\Program Files\\Apollo\\*' } | ForEach-Object { $_.Name }) -join ', '",
      );
      const sunAgainAt = new Date().toISOString();
      const sunStartError = ps(
        "try { Start-Service -Name SunshineService -ErrorAction Stop } catch { $_.Exception.Message }; $end = (Get-Date).AddSeconds(30); while ((Get-Date) -lt $end -and -not (Get-NetTCPConnection -LocalPort 47990 -State Listen -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }",
      );
      const sunScm = ps(
        `Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Service Control Manager'; StartTime = [datetime]'${sunAgainAt}' } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'Sunshine' } | Select-Object -First 2 | ForEach-Object { $_.Message -replace '\\s+', ' ' }`,
      );
      const after = streamingHosts();
      if (after) notes.push(...hostRows("with Sunshine started again after Apollo", after));

      record(
        "13",
        "Apollo runs on its own",
        alone.ran ? "passed" : "not checked",
        alone.ran
          ? `${apolloName} ${alone.state}, holding ${alone.ports.join(", ") || "no streaming port"}`
          : `${apolloName} did not run on this runner even with Sunshine stopped (${alone.why})`,
      );

      const fight: string[] = [];
      if (together.hosts) {
        const sunNow = (together.hosts.services ?? []).find((s) => s.Name === "SunshineService");
        if (sunNow?.State !== "Running")
          fight.push(`SunshineService is ${sunNow?.State ?? "gone"}`);
        for (const port of ["TCP 47989", "TCP 47990"])
          if (!sunshineHolds(together.hosts, port)) fight.push(`Sunshine lost ${port}`);
        for (const [port, set] of portOwners(together.hosts))
          if (set.size > 1) fight.push(`${port} is held by ${[...set].join(" and ")}`);
      }
      if (fight.length) {
        record("13", "Sunshine keeps working when Apollo starts", "failed", fight.join("; "));
      } else if (!together.hosts || !alone.ran) {
        record(
          "13",
          "Sunshine keeps working when Apollo starts",
          "not checked",
          together.hosts
            ? "Apollo does not run on this runner at all, so this says nothing"
            : "couldn't read the services and ports",
        );
      } else {
        record(
          "13",
          "Sunshine keeps working when Apollo starts",
          "passed",
          together.ran
            ? `both ran; Apollo held ${together.ports.join(", ") || "no streaming port"}`
            : `Sunshine kept its service and ports. Apollo's service does not start while Sunshine's runs, so one runs at a time: ${together.why}`,
        );
      }

      const back =
        !!after &&
        (after.services ?? []).find((s) => s.Name === "SunshineService")?.State === "Running" &&
        sunshineHolds(after, "TCP 47990");
      record(
        "13",
        "Sunshine comes back after Apollo ran",
        alone.ran ? (back ? "passed" : "failed") : "not checked",
        alone.ran
          ? back
            ? "SunshineService running with its web page again"
            : `SunshineService did not get its service and web page back (${
                [apolloLeft && `still running from Apollo: ${apolloLeft}`, sunStartError, sunScm]
                  .filter(Boolean)
                  .join("; ") || "no error was given"
              })`
          : "Apollo never ran, so there was nothing to come back from",
      );
    }
  }
}

// ── Item 14: the announce on 24474 ────────────────────────────────────────────
if (bound) {
  record(
    "14",
    "Announce on port 24474",
    "not checked",
    `couldn't listen on UDP ${BEACON_PORT}: ${bound}`,
  );
} else if (!selfTestSeen) {
  record(
    "14",
    "Announce on port 24474",
    "not checked",
    "this runner doesn't deliver a broadcast to a listener on the same machine",
  );
} else {
  const deadline = Date.now() + BEACON_WAIT_MS;
  while (!beacons.some((b) => b.mine) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
  }
  const mine = beacons.find((b) => b.mine);
  const beaconLine =
    log
      .split(/\r?\n/)
      .find((l) => /beacon/i.test(l))
      ?.replace(/^\[[^\]]*\]\s*/, "") ?? "";
  if (mine) {
    record(
      "14",
      "Announce on port 24474",
      "passed",
      `from ${mine.from} as ${mine.hostname}, build ${mine.buildId}`,
    );
  } else if (!finished) {
    record("14", "Announce on port 24474", "failed", "the setup did not reach the announce");
  } else {
    const other = beacons.map((b) => b.buildId).join(", ");
    record(
      "14",
      "Announce on port 24474",
      "failed",
      `no beacon with build ${buildId} in ${BEACON_WAIT_MS / 1000} s after the setup${other ? ` (heard ${other})` : ""}${beaconLine ? `; log: ${beaconLine}` : ""}`,
    );
  }
}
listener.close();

// ── The rest of Verify, for the record ────────────────────────────────────────
if (checks.length) {
  notes.push(
    "",
    "<details><summary>Every Verify check</summary>",
    "",
    "| Check | Result | Detail |",
    "|---|---|---|",
    ...checks.map((c) => `| ${c.label} | ${c.status} | ${c.detail.replace(/\|/g, "\\|")} |`),
    "",
    "The removals pass on a runner because it never had the factory apps; they still need the real Ally.",
    "",
    "</details>",
  );
}

// ── Summary ───────────────────────────────────────────────────────────────────
const failed = rows.some((r) => r.result === "failed");
const summary = [
  "## Items 13, 14 and 9: an Ally setup with Apollo and Sunshine",
  "",
  "| Item | Check | Result | Detail |",
  "|---|---|---|---|",
  ...rows.map(
    (r) =>
      `| ${r.item} | ${r.check} | ${r.result === "failed" ? "**failed**" : r.result} | ${r.detail.replace(/\|/g, "\\|")} |`,
  ),
  "",
  ...notes,
  "",
  failed
    ? "**Failed:** the setup is wrong somewhere above."
    : "**Passed**, apart from anything marked not checked.",
  "",
].join("\n");
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary, "utf8");
console.log(summary);
process.exit(failed ? 1 : 0);
