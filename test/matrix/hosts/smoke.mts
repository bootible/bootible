// Smoke test for a packaged bootible build.
//   tsx test/matrix/hosts/smoke.mts <unpacked app folder, or bootible.app on a Mac>
// Starts the packaged app on a throwaway profile and checks what only a
// packaged build can get wrong: the files shipped beside the exe, the registry
// read through process.resourcesPath, and a first screen with no script errors.
// It never offers or writes a drive.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { launch } from "../../a11y/app.mjs";

/** Where the program and the shipped resources sit inside the build, per host. */
const LAYOUT: Record<string, { exe: string; resources: string }> = {
  win32: { exe: "bootible.exe", resources: "resources" },
  darwin: { exe: "Contents/MacOS/bootible", resources: "Contents/Resources" },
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
  console.error("usage: tsx test/matrix/hosts/smoke.mts <unpacked app folder> (Windows and macOS)");
  process.exit(2);
}
const exe = resolve(dir, layout.exe);

const problems: string[] = [];
const check = (ok: boolean, problem: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${problem}`);
  if (!ok) problems.push(problem);
};

check(existsSync(exe), `${layout.exe} is in the build`);
for (const name of RESOURCES) {
  check(existsSync(join(dir, layout.resources, name)), `${layout.resources}/${name} is shipped`);
}

if (existsSync(exe)) {
  const app = await launch({ view: "platform", exe });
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
