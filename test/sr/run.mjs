// What a screen reader says, and in what order: real NVDA, driven by Guidepup,
// reading the built desktop app. Windows only, and it takes the keyboard while it
// runs, so it is run by a person before a release, not on every pull request.
//
//   npm run test:sr               the whole journey
//   npm run test:sr -- --verbose  also prints everything NVDA said
//   npm run test:sr -- --plant    expects a phrase nobody says; every step should fail
//   npm run test:sr -- --log=FILE also writes everything NVDA said, step by step, to FILE
//
// README.md beside this file says how to set NVDA up and what this does not cover.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { nvda } from "@guidepup/guidepup";
import { launch } from "../a11y/app.mjs";
import { ACCOUNT } from "../a11y/service.mjs";
import { listen } from "./speech.mjs";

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
 *
 * Besides a key name, a step can use:
 *   ["Type", text]   type the text
 *   ["Wait", ms]     press nothing, so a spoken status is not cut short by the next key
 *   ["Focus", 1]     ask NVDA what has focus (NVDA+Tab). Tab onto the first radio
 *                    button or text field of a section is logged as the section's
 *                    name alone, so this is how the control's own name is checked.
 * A word group starting with ^ must be at the start of the spoken phrase.
 *
 * The account, the USB drive and the write are the accessibility walk's stand-ins
 * (../a11y/service.mjs, ../a11y/main-stub.cjs): nothing real is signed in to or written.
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
  {
    name: "choosing the model",
    keys: [
      ["Tab", ["ROG", "button"]],
      ["Enter", 1],
    ],
    says: [
      ["ROG", "Xbox Ally", "button"],
      ["ROG", "Xbox Ally", "heading"],
    ],
  },
  {
    name: "setting it up",
    keys: [
      ["Tab", ["Set up this device", "button"]],
      ["Enter", 1],
    ],
    says: [
      ["Set up this device", "button"],
      ["Choose what gets set up", "heading"],
    ],
  },
  {
    name: "choosing a base",
    keys: [
      ["Tab", ["BASE", "region"]],
      ["Focus", 1],
      ["Space", 1],
      ["Focus", 1],
      ["Tab", ["Choose apps", "button"]],
    ],
    says: [
      ["Saved profiles", "combo box"],
      ["Load", "button", "unavailable"],
      ["BASE", "region"],
      ["Raw Windows", "radio button", "not checked", "1 of 3"],
      ["Raw Windows", "radio button", "focused, checked"],
      ["Choose apps", "button"],
    ],
  },
  {
    name: "choosing apps",
    keys: [
      ["Enter", 1],
      ["Tab", ["Select all Browsers", "check box"]],
      ["Space", 1],
      ["Wait", 3000],
      ["Tab", ["Done", "button"]],
      ["Enter", 1],
      ["Wait", 2000],
      ["Tab", ["Continue to access", "button"]],
    ],
    says: [
      ["Choose apps", "heading"],
      ["Select all Desktop utilities", "check box", "not checked"],
      ["Desktop utilities", "button", "collapsed"],
      ["Select all Browsers", "check box", "not checked"],
      ["3 apps selected"],
      ["Browsers 3", "button", "collapsed"],
      ["Done", "button"],
      ["Choose what gets set up", "heading"],
      ["Choose apps (3)", "button"],
      ["Choose emulators", "button"],
      ["Power and thermals", "check box", "checked"],
      ["Remove apps", "button", "collapsed"],
      ["Continue to access", "button"],
    ],
  },
  {
    name: "the access screen",
    keys: [
      ["Enter", 1],
      ["Tab", ["DEVICE NAME", "region"]],
      ["Focus", 1],
      ["Tab", ["ACCOUNT", "region"]],
      ["Focus", 1],
      ["Tab", ["Username", "edit"]],
      ["Type", "player"],
      ["Tab", ["Continue to build media", "button"]],
    ],
    says: [
      ["Name it and choose how you reach it", "heading"],
      ["DEVICE NAME", "region"],
      ["Device name", "edit"],
      ["ACCOUNT", "region"],
      ["Local account", "radio button", "checked", "1 of 2"],
      ["Username", "edit", "required"],
      ["Password (optional)", "edit", "protected"],
      ["Show password", "toggle button"],
      ["Static IP", "check box", "not checked"],
      ["Join Wi-Fi during setup", "check box"],
      ["Stream from this device", "check box"],
      ["Play streams on this device", "check box"],
      ["Tailscale", "check box"],
      ["Git Hub username", "edit"],
      ["Choose wallpaper", "button"],
      ["Choose lock screen", "button"],
      ["Save as a new profile", "edit"],
      ["Continue to build media", "button"],
    ],
  },
  {
    name: "the build media screen",
    keys: [
      ["Enter", 1],
      ["Tab", ["^Use a local ISO", "button"]],
      ["Tab", 1],
      ["Focus", 1],
      ["Space", 1],
      ["Focus", 1],
      ["Tab", ["check box"]],
      ["Space", 1],
      ["Tab", ["Write USB", "button"]],
    ],
    says: [
      ["Apply your setup", "heading"],
      ["How to apply your setup", "tab control"],
      ["^Windows language", "combo box"],
      ["^Region", "combo box"],
      ["^Keyboard layout", "combo box"],
      ["^Use a local ISO", "button"],
      ["Target drive", "grouping"],
      ["Stand-in USB drive", "radio button", "not checked", "1 of 1"],
      ["Stand-in USB drive", "radio button", "focused, checked"],
      ["Refresh", "button"],
      ["^I understand", "will be erased", "check box", "not checked"],
      ["Write USB", "button"],
    ],
  },
  {
    name: "writing, then cancelling",
    keys: [
      ["Enter", 1],
      ["Tab", ["Cancel", "button"]],
      ["Enter", 1],
      ["Wait", 4000],
    ],
    says: [
      ["Copying Windows to the USB drive"],
      ["Cancel", "button"],
      ["Stopping"],
    ],
  },
  {
    name: "writing again, to the end",
    keys: [
      ["Tab", ["^I understand", "check box"]],
      ["Space", 1],
      ["Tab", ["Write USB", "button"]],
      ["Enter", 1],
      ["Wait", 6000],
    ],
    says: [
      ["^I understand", "check box", "not checked"],
      ["Write USB", "button"],
      ["Waiting for Windows permission"],
    ],
  },
  {
    name: "the account menu, with no account",
    keys: [
      ["Tab", ["Account menu", "button"]],
      ["Enter", 1],
      ["Tab", ["Sign in", "button"]],
      ["Enter", 1],
    ],
    says: [
      ["Account menu: No account", "button", "collapsed"],
      ["expanded"],
      ["Sign in", "button"],
    ],
  },
  {
    name: "signing in",
    keys: [
      ["Tab", ["Sign in", "region"]],
      ["Focus", 1],
      ["Type", ACCOUNT.email],
      ["Tab", 1],
      ["Type", ACCOUNT.password],
      ["Enter", 1],
    ],
    says: [
      ["Sign in", "region"],
      ["Email", "edit", "focused"],
      ["Password", "edit", "protected"],
      ["Set a sync passphrase"],
    ],
  },
  {
    name: "setting a sync passphrase",
    keys: [
      ["Tab", ["Set passphrase", "button"]],
      ["Enter", 1],
    ],
    says: [
      ["Sync passphrase", "edit", "read only"],
      ["Show passphrase", "toggle button"],
      ["Copy", "button"],
      ["Generate new", "button"],
      ["Set passphrase", "button"],
      ["saved my recovery code", "button"],
    ],
  },
  {
    name: "saving the recovery code",
    keys: [
      ["Focus", 1],
      ["Enter", 1],
    ],
    says: [
      ["saved my recovery code", "button", "focused"],
      ["What are you setting up?", "heading"],
    ],
  },
  {
    // A screen opened from the account menu has not had its heading logged (see
    // README.md), so what has focus is asked for as well.
    name: "opening the Account screen",
    keys: [
      ["Tab", ["Account menu", "button"]],
      ["Enter", 1],
      ["Tab", ["Manage account", "button"]],
      ["Enter", 1],
      ["Wait", 2000],
      ["Focus", 1],
    ],
    says: [
      ["Account menu: player", "button", "collapsed"],
      ["expanded"],
      ["Manage account", "button"],
      ["Your account", "heading"],
    ],
  },
  {
    name: "turning on two-factor sign-in",
    keys: [
      ["Tab", ["Turn on two-factor", "button"]],
      ["Enter", 1],
      ["Wait", 1000],
      ["Focus", 1],
      ["Type", ACCOUNT.password],
      ["Enter", 1],
      ["Wait", 2000],
    ],
    says: [
      ["Turn on two-factor", "button"],
      ["Your password", "edit", "protected"],
      ["Scan the code"],
    ],
  },
  {
    name: "confirming the code",
    keys: [
      ["Focus", 1],
      ["Type", "123456"],
      ["Enter", 1],
      ["Wait", 2000],
    ],
    says: [
      ["6-digit code", "edit", "focused"],
      ["Save your backup codes"],
    ],
  },
];

/**
 * Places where the speech log once had less than the screen shows (README.md,
 * "What is not covered"). They were found while the log held only what Guidepup
 * captured, which misses speech that comes late; the log is now all of NVDA's
 * speech (speech.mjs). They do not fail the run. Every run reports whether each
 * is still there, so a change in the app or in NVDA shows up.
 *
 * A check names a step and, optionally, which of its keys (counted from 0); it is
 * still a gap while `gap` finds a problem in what NVDA said there.
 */
const heard = (words) => (spoken) =>
  missing(spoken, [words]).length === 0 ? null : `"${words.join(" … ")}" was not spoken`;
const GAPS = [
  {
    about:
      "Tab onto the first text field or radio button of a section is logged as the section's name alone",
    checks: [
      { step: "choosing a base", key: 0, gap: heard(["Raw Windows", "radio button"]) },
      { step: "the build media screen", key: 2, gap: heard(["Stand-in USB drive", "radio button"]) },
      { step: "signing in", key: 0, gap: heard(["Email", "edit"]) },
    ],
  },
  {
    about: 'After Cancel on a write, "Cancelled. The USB drive was not changed." is not logged',
    checks: [{ step: "writing, then cancelling", gap: heard(["Cancelled", "not changed"]) }],
  },
  {
    about: 'When a write finishes, focus moves to the "USB ready" title and nothing is logged',
    checks: [{ step: "writing again, to the end", gap: heard(["USB ready"]) }],
  },
  {
    about: '"Sign in" in the account menu opens a new screen, and no heading is logged for it',
    checks: [{ step: "the account menu, with no account", key: 3, gap: heard(["heading"]) }],
  },
  {
    about: 'The "Build USB" tab panel is logged with the whole panel\'s text as its description',
    checks: [
      {
        step: "the build media screen",
        gap: (spoken) => {
          const long = spoken.filter((p) => /Build USB/i.test(p) && p.length > 200);
          return long.length === 0
            ? null
            : `a phrase of ${Math.max(...long.map((p) => p.length))} characters names "Build USB"`;
        },
      },
    ],
  },
];

const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const plant = process.argv.includes("--plant");
const verbose = process.argv.includes("--verbose");
const logArg = process.argv.find((a) => a.startsWith("--log="));
const logFile = logArg ? resolve(logArg.slice("--log=".length)) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The longest screen has about 35 tab stops. Past this, the thing is not there.
const MOST_PRESSES = 60;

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

/**
 * Where keyboard focus is in the app, in a few words: what a gap in the speech
 * log is checked against. Read from the page itself, not from NVDA.
 */
const WHERE_FOCUS_IS = `(() => {
  const at = document.activeElement;
  if (!at || at === document.body) return "nowhere: the page itself";
  const name = (at.getAttribute("aria-label") || at.textContent || at.value || "")
    .replace(/\\s+/g, " ").trim().slice(0, 50);
  return "<" + at.tagName.toLowerCase() + (at.id ? "#" + at.id : "") + "> " + JSON.stringify(name)
    + (at.disabled ? " (disabled)" : "");
})()`;

/** The expected phrases that were not spoken in order, given everything spoken. */
function missing(spoken, says) {
  const lost = [];
  let from = 0;
  for (const words of says) {
    const at = spoken.findIndex(
      (phrase, i) =>
        i >= from &&
        words.every((word) =>
          word.startsWith("^")
            ? phrase.toLowerCase().startsWith(word.slice(1).toLowerCase())
            : phrase.toLowerCase().includes(word.toLowerCase()),
        ),
    );
    if (at === -1) lost.push(words.join(" … "));
    else from = at + 1;
  }
  return lost;
}

let failed = 0;
let checked = 0;
let app;
/** What NVDA said in each step, and where in that each of the step's keys began. */
const heardIn = new Map();
/** Everything NVDA said in the run, including a step that stopped part-way. */
let everything = [];
/** NVDA's speech, all of it: see speech.mjs for why Guidepup's own log is not used. */
let speech;
try {
  await nvdaGone();
  await nvda.start();
  speech = await listen();
  app = await launch({ view: "welcome", port: 9413, inFront: true });
  keyboardIn(app.pid);
  holdKeyboard(app.pid);
  await sleep(1500);

  for (const step of JOURNEY) {
    const before = speech.phrases.length;
    const keyStarts = [];
    const focusAfter = [];
    for (const [key, count] of step.keys) {
      keyStarts.push(speech.phrases.length - before);
      // A number presses the key that many times. A phrase presses it until NVDA
      // says that phrase, so a step does not depend on where focus started.
      if (key === "Wait") {
        await sleep(count);
        continue;
      }
      if (key === "Type") {
        holdKeyboard(app.pid);
        await nvda.type(count);
        await sleep(400);
        continue;
      }
      const noteFocus = async () =>
        focusAfter.push(`${key}: ${await app.evaluate(WHERE_FOCUS_IS).catch((e) => e.message)}`);
      const until = typeof count === "number" ? null : count;
      let found = until === null;
      for (let i = 0; i < (until ? MOST_PRESSES : count); i++) {
        holdKeyboard(app.pid);
        const heard = speech.phrases.length;
        if (key === "Down") await nvda.next();
        else if (key === "Focus") await nvda.perform(nvda.keyboardCommands.reportCurrentFocus);
        else await nvda.press(key);
        // Let NVDA finish the phrase: the next key cuts short one still being spoken,
        // and a cut-short phrase is missing from the log.
        await sleep(400);
        if (until && missing(speech.phrases.slice(heard), [until]).length === 0) {
          found = true;
          break;
        }
      }
      await noteFocus();
      if (!found) {
        // Going on would press keys into a screen the journey is not on.
        console.log(`FAIL  ${step.name}`);
        console.log("      NVDA said, most recently:");
        const spoken = speech.phrases.slice(before);
        for (const phrase of spoken.slice(-30)) console.log(`        ${phrase}`);
        throw new Error(
          `"${step.name}": pressed ${key} ${MOST_PRESSES} times and NVDA never said "${until.join(" … ")}".`,
        );
      }
    }
    // Speech for the last key can arrive after the key returns.
    await sleep(1500);
    const all = speech.phrases.slice(before);
    heardIn.set(step.name, { all, keyStarts, focusAfter });
    const spoken = all.filter((p) => p.trim() !== "");
    const says = plant ? [...step.says, ["a phrase nobody says"]] : step.says;
    const lost = missing(spoken, says);
    checked += 1;
    failed += lost.length;
    console.log(`${lost.length === 0 ? "pass" : "FAIL"}  ${step.name}`);
    for (const phrase of lost) console.log(`      not spoken, or out of order: ${phrase}`);
    if (lost.length > 0 || verbose) {
      console.log("      NVDA said:");
      for (const phrase of spoken) console.log(`        ${phrase}`);
      console.log("      Focus after each key:");
      for (const line of focusAfter) console.log(`        ${line}`);
    }
  }
} catch (error) {
  failed += 1;
  console.log(`\nStopped: ${error.message}`);
} finally {
  everything = speech ? [...speech.phrases] : everything;
  speech?.close();
  await nvda.stop().catch(() => {});
  await app?.close();
  // Leave only once NVDA has gone, so nothing tries to quit it twice.
  await nvdaGone().catch((error) => console.log(error.message));
}

/** Each known gap: still there, gone, or not reached in this run. */
const gapReport = GAPS.map(({ about, checks }) => ({
  about,
  found: checks.map(({ step, key, gap }) => {
    const said = heardIn.get(step);
    if (!said) return { step, result: "not reached" };
    const { all, keyStarts } = said;
    const part =
      key === undefined ? all : all.slice(keyStarts[key], keyStarts[key + 1] ?? all.length);
    const problem = gap(part.filter((p) => p.trim() !== ""));
    return { step, result: problem ? `still there: ${problem}` : "gone: it is spoken now" };
  }),
}));
console.log("\nKnown gaps between the screen and the speech log (these do not fail the run):");
for (const { about, found } of gapReport) {
  console.log(`  - ${about}`);
  for (const { step, result } of found) console.log(`      ${step}: ${result}`);
}

if (logFile) {
  const lines = [];
  for (const [step, { all, focusAfter }] of heardIn) {
    lines.push(`## ${step}`, ...all.map((p) => `  ${p}`), "", "Focus after each key:");
    lines.push(...focusAfter.map((f) => `  ${f}`), "");
  }
  lines.push("## Everything NVDA said, in order", ...everything.map((p) => `  ${p}`), "");
  mkdirSync(dirname(logFile), { recursive: true });
  writeFileSync(logFile, lines.join("\n"));
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const cell = (text) => text.replaceAll("|", "\\|");
  const summary = [
    "## Screen reader journey (NVDA)",
    "",
    failed === 0
      ? `${checked} steps read out, nothing missing.`
      : `${failed} problems in ${checked} steps.`,
    "",
    "### Known gaps between the screen and the speech log",
    "",
    "| Gap | Step | This run |",
    "|---|---|---|",
    ...gapReport.flatMap(({ about, found }) =>
      found.map(({ step, result }) => `| ${cell(about)} | ${step} | ${cell(result)} |`),
    ),
    "",
  ];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join("\n"));
}

console.log(
  failed === 0
    ? `\n${checked} steps read out, nothing missing.`
    : `\n${failed} problems in ${checked} steps.`,
);
process.exit(failed === 0 ? 0 : 1);
