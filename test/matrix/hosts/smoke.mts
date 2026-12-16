// Smoke test for a packaged bootible build.
//   tsx test/matrix/hosts/smoke.mts <unpacked app folder, or bootible.app on a Mac>
// Starts the packaged app on a throwaway profile and checks what only a
// packaged build can get wrong: the files shipped beside the exe, the registry
// read through process.resourcesPath, and a first screen with no script errors.
// It never offers or writes a drive.
//
// BOOTIBLE_SMOKE_WRAP names a program that runs the build's programs for the
// test, given the program and its arguments. test/matrix/distros/in-system.sh
// is one: it starts them inside another Linux distribution's own userland.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { osascriptArgs } from "../../../packages/app/src/main/mac-launcher.ts";
import { launch } from "../../a11y/app.mjs";

/** Where the program and the shipped resources sit inside the build, per host. */
const LAYOUT: Record<string, { exe: string; resources: string }> = {
  win32: { exe: "bootible.exe", resources: "resources" },
  darwin: { exe: "Contents/MacOS/bootible", resources: "Contents/Resources" },
  linux: { exe: "bootible", resources: "resources" },
};

/** Files electron-builder.yml ships as extraResources. */
const RESOURCES = [
  "app.asar",
  "schemas",
  "registry",
  "prepare-usb.ps1",
  "prepare-deck-usb.ps1",
  "deck-gpt.ps1",
  "writer-common.ps1",
];

const dir = process.argv[2];
const layout = LAYOUT[process.platform];
if (!dir || !layout) {
  console.error("usage: tsx test/matrix/hosts/smoke.mts <unpacked app folder> (Windows, macOS and Linux)");
  process.exit(2);
}
const exe = resolve(dir, layout.exe);
const wrap = process.env.BOOTIBLE_SMOKE_WRAP || undefined;
/** Runs one of the build's programs, through the wrapper when there is one. */
const runBuild = (program: string, args: string[], options: Parameters<typeof spawnSync>[2]) =>
  wrap ? spawnSync(wrap, [program, ...args], options) : spawnSync(program, args, options);

const problems: string[] = [];
const check = (ok: boolean, problem: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${problem}`);
  if (!ok) problems.push(problem);
};

check(existsSync(exe), `${layout.exe} is in the build`);
for (const name of RESOURCES) {
  check(existsSync(join(dir, layout.resources, name)), `${layout.resources}/${name} is shipped`);
}

/** A tool the app ships runs, and has its licence and source beside it. */
function checkTool(folder: string, program: string, licences: string[]): void {
  const at = join(dir as string, (layout as { resources: string }).resources, folder);
  for (const name of [...licences, "README.txt"]) {
    check(existsSync(join(at, name)), `${folder}/${name} is shipped`);
  }
  check(
    existsSync(at) && readdirSync(at).some((f) => f.startsWith(`${folder}-`) && f.endsWith(".tar.gz")),
    `${folder}'s source is shipped`,
  );
  const version = runBuild(join(at, program), ["--version"], { encoding: "utf8" });
  const said = String(version.stdout || version.stderr || version.error);
  check(version.status === 0 && said.includes(program), `${program} runs (${said.split("\n")[0]})`);
}
// wimlib-imagex splits the Windows image; cabextract unpacks the WiFi driver.
if (process.platform !== "win32") checkTool("wimlib", "wimlib-imagex", ["COPYING", "COPYING.GPLv3"]);
if (process.platform === "linux") checkTool("cabextract", "cabextract", ["COPYING"]);

if (existsSync(exe) && process.platform === "darwin") {
  // The Mac writer runs as root in Node mode from inside app.asar. Started with
  // no job, it must load (no Electron import in its chunks) and say so.
  const runner = join(dir, layout.resources, "app.asar", "out", "main", "mac-writer-runner.js");
  const run = spawnSync(exe, [runner], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    timeout: 30_000,
  });
  const said = `${run.stdout}${run.stderr}`.trim();
  check(
    run.status === 1 && said.includes("No job file was given to the writer."),
    `the Mac writer starts in Node mode (exit ${run.status}: ${said.split("\n")[0]})`,
  );

  // The password prompt can't be answered here, but its AppleScript must compile.
  const script = osascriptArgs("true").filter((_, i, all) => all[i - 1] === "-e");
  const compiled = spawnSync(
    "osacompile",
    ["-o", join(mkdtempSync(join(tmpdir(), "bootible-smoke-")), "prompt.scpt"), ...script.flatMap((l) => ["-e", l])],
    { encoding: "utf8" },
  );
  check(compiled.status === 0, `the password prompt's AppleScript compiles ${compiled.stderr.trim()}`.trim());
}

if (existsSync(exe) && process.platform === "linux") {
  // The Linux writer runs as the user in Node mode from inside app.asar. Started
  // with no job, it must load (no Electron import in its chunks) and say so.
  const runner = join(dir, layout.resources, "app.asar", "out", "main", "linux-writer-runner.js");
  const run = runBuild(exe, [runner], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    timeout: 30_000,
  });
  const said = `${run.stdout}${run.stderr}`.trim();
  check(
    run.status === 1 && said.includes("No job file was given to the writer."),
    `the Linux writer starts in Node mode (exit ${run.status}: ${said.split("\n")[0]})`,
  );
}

if (existsSync(exe)) {
  const app = await launch({ view: "platform", exe, wrap });
  try {
    // Reload with the runtime watched, so an error while the page loads is seen.
    await app.send("Runtime.enable");
    await app.send("Page.enable");
    await app.send("Page.reload");
    await app.sleep(3000);

    const title = await app.evaluate(
      `document.querySelector(".view[data-view=platform] h1")?.textContent?.trim() ?? ""`,
    );
    check(title.length > 0, "the platform screen renders");

    const pressed = await app.evaluate(`(() => {
      const hit = [...document.querySelectorAll("button, [role=radio], label")]
        .find((e) => e.checkVisibility() && e.textContent.includes("Windows handheld"));
      hit?.click();
      return hit !== undefined;
    })()`);
    check(pressed, "Windows handheld can be chosen");
    await app.sleep(1500);

    const devices = await app.evaluate(
      `document.querySelectorAll(".view[data-view=devices] .device-list button").length`,
    );
    check(devices > 0, `the registry lists Windows handhelds (${devices} found)`);

    const errors = app.events
      .filter((e: { method: string }) => e.method === "Runtime.exceptionThrown")
      .map(
        (e: { params: { exceptionDetails: { exception?: { description?: string }; text: string } } }) =>
          e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text,
      );
    for (const error of errors) console.log(error);
    check(errors.length === 0, `no script errors (${errors.length} seen)`);
  } finally {
    await app.close();
  }
}

if (problems.length > 0) {
  console.error(`\n${problems.length} smoke check(s) failed.`);
  process.exit(1);
}
console.log("\nThe packaged app passed its smoke test.");
