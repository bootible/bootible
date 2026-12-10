// What a screen reader says, and in what order: real NVDA, driven by Guidepup,
// reading the built desktop app. Windows only, and it takes the keyboard while it
// runs, so it is run by a person before a release, not on every pull request.
//
//   npm run test:sr               the whole journey
//   npm run test:sr -- --verbose  also prints everything NVDA said
//   npm run test:sr -- --plant    expects a phrase nobody says; every step should fail
//
// README.md beside this file says how to set NVDA up and what this does not cover.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { nvda } from "@guidepup/guidepup";
import { launch } from "../a11y/app.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * One journey from the sign-in screen, moved through with the keyboard the way a
 * person would. Each step: the keys to press (a number of times, or until NVDA
 * says a phrase), then the phrases NVDA must say, in
 * this order. A phrase matches when one spoken phrase contains every word group
 * in it, so a change in NVDA's punctuation between versions does not fail the
 * test; a missing name, a missing announcement or a changed order does.
 *
 * Screens are reached by pressing their buttons, never by jumping to them: NVDA
 * announces a screen's heading only when a person's own action brought it up.
 */
const JOURNEY = [
  {
    // Sign in with nothing typed: the reason has to be spoken, not only shown,
    // and the field it is about has to be where the person lands.
    name: "sign in refused with nothing typed",
    keys: [
      ["Tab", ["Sign in", "button"]],
      ["Enter", 1],
    ],
    says: [
      ["Password", "edit"],
      ["Show password", "button"],
      ["Sign in", "button"],
      ["Email", "edit", "invalid entry", "Enter your email"],
    ],
  },
  {
    name: "the rest of the sign-in screen, by Tab",
    keys: [["Tab", ["Continue without an account", "button"]]],
    says: [
      ["Password", "edit"],
      ["Show password", "button"],
      ["Sign in", "button"],
      ["Create account", "button"],
      ["Forgot password", "button"],
      ["Continue with Google", "button"],
      ["Continue with Git Hub", "button"],
      ["Continue with Discord", "button"],
      ["Continue with Twitch", "button"],
      ["Continue without an account", "button"],
    ],
  },
  {
    name: "arriving at the platform screen, read downwards",
    keys: [
      ["Enter", 1],
      ["Down", 5],
    ],
    says: [
      ["What are you setting up?", "heading"],
      ["Pick the platform your handheld runs"],
      ["button", "Windows handheld"],
      ["button", "Linux handheld"],
      ["button", "Android handheld"],
    ],
  },
  {
    name: "choosing Windows handheld",
    keys: [
      ["Tab", ["Windows handheld", "button"]],
      ["Enter", 1],
      ["Tab", 1],
    ],
    says: [
      ["Windows handheld", "button"],
      ["Which model?", "heading"],
    ],
  },
];

const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const plant = process.argv.includes("--plant");
const verbose = process.argv.includes("--verbose");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (process.platform !== "win32") {
  console.log("The screen reader test drives NVDA, which is Windows only. Nothing was run.");
  process.exit(0);
}
if (only.length > 0) {
  console.log("The steps are one journey and each starts where the last ended, so all of them run.");
}

/** The title of the window with the keyboard; with a pid, bring its window forward first. */
function keyboardIn(pid = 0) {
  return execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      join(here, "front.ps1"),
      "-ProcessId",
      String(pid),
    ],
    { encoding: "utf8" },
  ).trim();
}

/** Never press a key into someone else's window. */
function holdKeyboard(pid) {
  let title = keyboardIn();
  if (!title.includes("bootible")) title = keyboardIn(pid);
  if (!title.includes("bootible")) {
    throw new Error(
      `bootible does not have the keyboard ("${title}" does), so no key was pressed. Close whatever is in front and run again.`,
    );
  }
}

/**
 * Wait until no NVDA process is left. Starting or quitting NVDA while an earlier
 * copy is still closing puts NVDA's own "Couldn't terminate existing NVDA
 * process" error window on the screen (seen on 11 December 2026).
 */
async function nvdaGone() {
  for (let i = 0; i < 30; i++) {
    const tasks = execFileSync("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8" });
    if (!/^"nvda/im.test(tasks)) return;
    await sleep(500);
  }
  throw new Error("An NVDA process is still running. Close NVDA and run again.");
}

/** The expected phrases that were not spoken in order, given everything spoken. */
function missing(spoken, says) {
  const lost = [];
  let from = 0;
  for (const words of says) {
    const at = spoken.findIndex(
      (phrase, i) =>
        i >= from && words.every((word) => phrase.toLowerCase().includes(word.toLowerCase())),
    );
    if (at === -1) lost.push(words.join(" … "));
    else from = at + 1;
  }
  return lost;
}

let failed = 0;
let checked = 0;
let app;
try {
  await nvdaGone();
  await nvda.start();
  app = await launch({ view: "welcome", port: 9413, inFront: true });
  keyboardIn(app.pid);
  holdKeyboard(app.pid);
  await sleep(1500);

  for (const step of JOURNEY) {
    const before = (await nvda.spokenPhraseLog()).length;
    for (const [key, count] of step.keys) {
      // A number presses the key that many times. A phrase presses it until NVDA
      // says that phrase, so a step does not depend on where focus started.
      const until = typeof count === "number" ? null : count;
      for (let i = 0; i < (until ? 16 : count); i++) {
        holdKeyboard(app.pid);
        const heard = (await nvda.spokenPhraseLog()).length;
        if (key === "Down") await nvda.next();
        else await nvda.press(key);
        // Let NVDA finish the phrase: the next key cuts short one still being spoken,
        // and a cut-short phrase is missing from the log.
        await sleep(400);
        if (until && missing((await nvda.spokenPhraseLog()).slice(heard), [until]).length === 0) {
          break;
        }
      }
    }
    // Speech for the last key can arrive after the key returns.
    await sleep(1500);
    const spoken = (await nvda.spokenPhraseLog()).slice(before).filter((p) => p.trim() !== "");
    const says = plant ? [...step.says, ["a phrase nobody says"]] : step.says;
    const lost = missing(spoken, says);
    checked += 1;
    failed += lost.length;
    console.log(`${lost.length === 0 ? "pass" : "FAIL"}  ${step.name}`);
    for (const phrase of lost) console.log(`      not spoken, or out of order: ${phrase}`);
    if (lost.length > 0 || verbose) {
      console.log("      NVDA said:");
      for (const phrase of spoken) console.log(`        ${phrase}`);
    }
  }
} catch (error) {
  failed += 1;
  console.log(`\nStopped: ${error.message}`);
} finally {
  await nvda.stop().catch(() => {});
  await app?.close();
  // Leave only once NVDA has gone, so nothing tries to quit it twice.
  await nvdaGone().catch((error) => console.log(error.message));
}

console.log(
  failed === 0
    ? `\n${checked} steps read out, nothing missing.`
    : `\n${failed} problems in ${checked} steps.`,
);
process.exit(failed === 0 ? 0 : 1);
