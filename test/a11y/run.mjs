// Automated accessibility checks on the built desktop app, screen by screen.
//
//   npm run test:a11y                 every screen
//   npm run test:a11y -- configure    only screens whose name contains "configure"
//
// What is checked on each screen is listed in README.md beside this file, with
// what is left to a person.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { launch } from "./app.mjs";
import {
  arrival,
  clipboard,
  focusNow,
  handheld,
  motion,
  overflow,
  plantFaults,
  states,
  tabbables,
} from "./page.mjs";
import { ACCOUNT } from "./service.mjs";

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

// A 1080p handheld at 200% display scaling leaves this much room for a window.
const SCALED = { width: 960, height: 540, deviceScaleFactor: 2, mobile: false };
// A Steam Deck's own screen, where the app is used with a finger or a controller.
const HANDHELD = { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false };

// The app's own controller code: what the D-pad can reach and where it goes
// next. The handheld check is given it as written, so it judges what the app
// would do and not a second copy of the rules. The file imports nothing.
const CONTROLLER = ts.transpileModule(
  readFileSync(
    new URL("../../packages/app/src/renderer/src/lib/controller.ts", import.meta.url),
    "utf8",
  ),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

/** The walk: how each screen is reached from the one before. */
const WALK = [
  { name: "welcome", steps: [{ hash: "welcome" }] },
  // A on the email box, as a controller presses it: the on-screen keyboard opens.
  // Changing screen in the next entry closes it.
  { name: "welcome (keyboard)", see: "Symbols", steps: [{ pad: "#welcome-email" }] },
  { name: "platform", steps: [{ hash: "platform" }] },
  { name: "verifymail", steps: [{ hash: "verifymail" }] },
  { name: "twofa", steps: [{ hash: "twofa" }] },
  { name: "windows / devices", steps: [{ hash: "platform" }, { click: "Windows handheld" }] },
  { name: "windows / home", steps: [{ css: ".view[data-view=devices] button:not(.bundle-back)" }] },
  { name: "windows / configure", steps: [{ hash: "configure" }] },
  { name: "windows / apps", steps: [{ hash: "apps" }] },
  {
    name: "windows / access",
    steps: [
      { hash: "configure" },
      // A Windows handheld needs its base chosen before it can go on.
      { css: ".view[data-view=configure] input.choice-card-radio" },
      { css: ".view[data-view=configure] [data-action=continue]" },
    ],
  },
  {
    name: "windows / media",
    steps: [
      // Made-up account details: the Access screen will not go on without them.
      { fill: ".view[data-view=access] [data-field=username]", value: "player" },
      { fill: ".view[data-view=access] [data-field=password]", value: "not-a-real-password" },
      { css: ".view[data-view=access] [data-action=continue]" },
    ],
  },
  // The drive and the write are stand-ins (main-stub.cjs): the first write stays
  // part-way until Cancel, the second finishes.
  {
    name: "windows / media (writing)",
    see: "Copying Windows to the USB drive.",
    steps: [
      { css: ".view[data-view=media] input.disk-radio" },
      { css: ".view[data-view=media] .media-confirm input[type=checkbox]" },
      { click: "Write USB" },
    ],
  },
  {
    name: "windows / media (cancelled)",
    see: "Cancelled. The USB drive was not changed.",
    steps: [{ css: ".media-progress-cancel" }],
  },
  {
    name: "windows / media (written)",
    see: "USB ready",
    steps: [
      { css: ".view[data-view=media] .media-confirm input[type=checkbox]" },
      { click: "Write USB" },
    ],
  },
  // Run on device, with a stand-in setup (main-stub.cjs) that ends with a step
  // done, one skipped and one failed.
  {
    name: "windows / media (applied)",
    see: "Setup finished, 1 step didn't work",
    steps: [{ click: "Run on device" }, { click: "Apply now" }],
  },
  // The save window is answered by the stand-in, into the walk's own folder.
  {
    name: "windows / done",
    see: "Config file saved",
    steps: [{ click: "Export" }, { click: "Save config file" }],
  },
  { name: "windows / watch", steps: [{ hash: "watch" }] },
  { name: "windows / verify", steps: [{ hash: "verify" }] },
  { name: "linux / devices", steps: [{ hash: "platform" }, { click: "Linux handheld" }] },
  { name: "linux / home", steps: [{ css: ".view[data-view=devices] button:not(.bundle-back)" }] },
  { name: "linux / configure", steps: [{ hash: "configure" }] },
  { name: "linux / apps", steps: [{ hash: "apps" }] },
  {
    name: "linux / access",
    steps: [{ hash: "configure" }, { css: ".view[data-view=configure] [data-action=continue]" }],
  },
  { name: "linux / media", steps: [{ css: ".view[data-view=access] [data-action=continue]" }] },
  // Signed in to the stand-in account service (service.mjs), whose one account
  // has no sync key yet.
  {
    name: "account / synckey",
    see: "Set a sync passphrase",
    steps: [
      { hash: "welcome" },
      { fill: "#welcome-email", value: ACCOUNT.email },
      { fill: "#welcome-pass", value: ACCOUNT.password },
      { css: "[data-auth=signin]" },
    ],
  },
  {
    name: "account / synckey (recovery code)",
    see: "Save your recovery code",
    // The passphrase the screen made up is replaced by a known one, so the
    // Account screen below can open the key with it.
    steps: [{ fill: "#synckey-pass", value: ACCOUNT.syncPassphrase }, { css: "#synckey-submit" }],
  },
  // The Account screen, opened with Manage account in the account menu. The
  // stand-in account (service.mjs) has one passkey, two linked providers, two
  // sign-ins and, from the step above, a sync passphrase. Its buttons are
  // pressed with A through the app's own controller code, as on a handheld, so
  // focus is where a person's would be when a dialog opens and closes.
  {
    name: "account / youraccount",
    see: "Firefox on Android",
    steps: [{ css: "#synckey-done" }, { css: "#account-btn" }, { css: "#account-manage" }],
  },
  {
    name: "account / youraccount (turn on two-factor)",
    see: "Enter your password to begin",
    steps: [{ pad: "#two-factor .account-actions button" }],
  },
  {
    name: "account / youraccount (scan the code)",
    see: "Scan the code",
    steps: [
      { fill: "dialog input[name=password]", value: ACCOUNT.password },
      { pad: "dialog [data-action=submit]" },
    ],
  },
  {
    name: "account / youraccount (backup codes)",
    see: "Save your backup codes",
    steps: [
      { fill: "dialog input[name=code]", value: "123456" },
      { pad: "dialog [data-action=submit]" },
    ],
  },
  {
    name: "account / youraccount (two-factor on)",
    see: "Get new backup codes",
    steps: [{ pad: "dialog [data-action=saved]" }],
  },
  {
    name: "account / youraccount (change sync passphrase)",
    see: "Your current sync passphrase",
    steps: [{ pad: "#sync .account-actions button:first-of-type" }],
  },
  {
    name: "account / youraccount (new recovery code)",
    see: "I've saved it",
    steps: [
      { pad: "dialog [data-action=cancel]" },
      { pad: "#sync .account-actions button:last-of-type" },
      { fill: "dialog input[name=passphrase]", value: ACCOUNT.syncPassphrase },
      { pad: "dialog [data-action=submit]" },
    ],
  },
  {
    name: "account / youraccount (recovery code saved)",
    see: "New recovery code made.",
    steps: [{ pad: "dialog [data-action=saved]" }],
  },
  {
    name: "account / youraccount (sign out a device)",
    see: "Sign out Firefox on Android?",
    steps: [{ pad: "#sign-ins .account-row button" }],
  },
  {
    name: "account / youraccount (delete account)",
    see: "Delete your bootible account?",
    steps: [{ pad: "dialog [data-action=cancel]" }, { pad: "#delete .account-actions button" }],
  },
];

const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const verbose = process.argv.includes("--verbose");
// --plant breaks each screen on purpose, to prove the checks can fail.
const plant = process.argv.includes("--plant");
const app = await launch({ view: "platform" });
const inPage = (fn, ...args) => app.evaluate(`(${fn})(${args.map((a) => JSON.stringify(a)).join(",")})`);
const media = (features) => app.send("Emulation.setEmulatedMedia", { features });
const feature = (name, value) => ({ name, value });

async function take(step) {
  if (step.hash) await app.evaluate(`location.hash = ${JSON.stringify(step.hash)}`);
  else if (step.pad) {
    // Focus the control and press A on it through the app's own controller code.
    const pressed = await app.evaluate(`(() => {
      const exports = {};
      ${CONTROLLER}
      const control = [...document.querySelectorAll(${JSON.stringify(step.pad)})].find((e) => e.checkVisibility());
      if (!control) return false;
      control.focus();
      const pad = exports.createController();
      const rest = exports.readPad({ buttons: [], axes: [] });
      pad.update(rest, 0);
      pad.update({ ...rest, press: true }, 16);
      pad.update(rest, 32);
      return true;
    })()`);
    if (!pressed) throw new Error(`Nothing to press A on for ${step.pad}`);
  }
  else if (step.fill) {
    const filled = await app.evaluate(`(() => {
      const field = [...document.querySelectorAll(${JSON.stringify(step.fill)})].find((e) => e.checkVisibility());
      if (!field) return false;
      field.value = ${JSON.stringify(step.value)};
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    if (!filled) throw new Error(`No field to fill for ${step.fill}`);
    return;
  } else {
    const found = await app.evaluate(`(() => {
      const shown = (e) => e.checkVisibility({ checkVisibilityCSS: true });
      const css = ${JSON.stringify(step.css ?? null)};
      const text = ${JSON.stringify(step.click ?? null)};
      const hit = css
        ? [...document.querySelectorAll(css)].find(shown)
        : [...document.querySelectorAll("button, a, [role=radio], label")]
            .filter(shown)
            .find((e) => e.textContent.includes(text));
      hit?.click();
      return hit !== undefined;
    })()`);
    if (!found) throw new Error(`Nothing to press for ${JSON.stringify(step)}`);
  }
  await app.sleep(900);
}

async function key(name, code, virtual) {
  const base = { key: name, code, windowsVirtualKeyCode: virtual };
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

/** axe-core's own rules: names, roles, contrast and the rest of WCAG A and AA. */
async function axe(theme) {
  await media([
    feature("prefers-color-scheme", theme),
    feature("prefers-reduced-motion", "reduce"),
  ]);
  await app.sleep(250);
  const violations = await app.evaluate(`(async () => {
    if (!window.axe) { ${AXE} }
    const r = await window.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
      resultTypes: ["violations"],
    });
    return r.violations.map((v) => ({
      id: v.id,
      help: v.help,
      nodes: v.nodes.map((n) => n.target.join(" ") + (n.any[0]?.message ? " (" + n.any[0].message + ")" : "")),
    }));
  })()`);
  return violations.flatMap((v) => v.nodes.map((n) => `${theme}: ${v.id}: ${v.help}: ${n}`));
}

/** Tab from the heading through the whole screen and back round. */
async function keyboardWalk(label) {
  const out = [];
  const expected = await inPage(tabbables);
  await app.evaluate(
    `document.querySelector('.view[data-view="' + document.body.dataset.view + '"] h1')?.focus()`,
  );
  const reached = [];
  const limit = expected.length * 3 + 20;
  // Round once focus is back on the first stop: the same element, not only one
  // with the same description.
  let first = 0;
  for (let i = 0; i < limit; i++) {
    await key("Tab", "Tab", 9);
    const now = await inPage(focusNow);
    if (now.body) {
      if (reached.length === 0) continue;
      break;
    }
    if (now.stop === first && reached.length > 1) break;
    if (!first) first = now.stop;
    reached.push(now.at);
    if (!now.visible) out.push(`${label}: focus goes to something not on show: ${now.at}`);
    else if (!now.ring) out.push(`${label}: no visible focus ring on ${now.at}`);
    if (i === limit - 1) out.push(`${label}: Tab never comes back round (focus is trapped)`);
  }
  if (verbose) console.log(`      (${label}: ${reached.length} stops, ${expected.length} expected)`);
  const seen = new Set(reached);
  for (const want of expected) {
    if (!seen.has(want)) out.push(`${label}: Tab never reaches ${want}`);
  }
  if (out.some((f) => f.includes("never reaches"))) {
    out.push(`${label}: Tab went to ${reached.join(", ")}`);
  }
  return out;
}

const report = [];
let failed = 0;
try {
  await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const screen of WALK) {
    for (const step of screen.steps) await take(step);
    // "media (writing)" is a state of the media screen, reached without leaving it.
    const [want, state] = screen.name.split(" / ").pop().split(" (");
    // Where an entry says what the screen shows, a walk that drifted stops here.
    // Some screens wait on the service or on key work, so it is given a while,
    // even when the screen is not checked: the next entry starts from it.
    if (screen.see) {
      let text = "";
      for (let i = 0; i < 40; i++) {
        text = await app.evaluate("document.body.innerText");
        if (text.includes(screen.see)) break;
        await app.sleep(500);
      }
      if (!text.includes(screen.see)) {
        // What it shows instead, so a drifted walk can be read from the log.
        const shown = await app.evaluate(
          `document.querySelector(${JSON.stringify(`.view[data-view=${want}]`)})?.innerText ?? ""`,
        );
        throw new Error(
          `${screen.name}: the screen does not show "${screen.see}". It shows:\n${shown.slice(0, 2000)}`,
        );
      }
    }
    if (only.length > 0 && !only.some((o) => screen.name.includes(o))) continue;
    const findings = [];
    if (plant) await inPage(plantFaults);

    // A title on arrival, and focus on the heading so reading starts at the top.
    const here = await inPage(arrival);
    if (here.view !== want) throw new Error(`Meant to be on ${want}, but the app shows ${here.view}.`);
    if (!here.heading) findings.push("the screen has no heading");
    if (!here.title.startsWith(here.named) || !here.named) {
      findings.push(`the window title "${here.title}" does not name the screen "${here.named}"`);
    }
    if (state) {
      // The screen changed under the person: focus may be on the next thing to
      // do, but it must not have fallen out of the screen.
      if (!here.focusInScreen) findings.push("focus fell out of the screen when it changed");
    } else if (!here.focusOnHeading) findings.push("focus is not on the heading on arrival");

    findings.push(...(await axe("light")), ...(await axe("dark")));
    await media([]);

    findings.push(...(await inPage(states)), ...(await inPage(clipboard)));
    findings.push(...(await keyboardWalk("keyboard")));

    // A Windows contrast theme: the same walk, where colours are the system's.
    await media([feature("forced-colors", "active")]);
    await app.sleep(200);
    findings.push(...(await keyboardWalk("contrast theme")));
    await media([]);

    await media([feature("prefers-reduced-motion", "reduce")]);
    await app.sleep(200);
    findings.push(...(await inPage(motion)).map((f) => `reduced motion: ${f}`));
    await media([]);

    await app.send("Emulation.setDeviceMetricsOverride", SCALED);
    await app.sleep(400);
    findings.push(...(await inPage(overflow)).map((f) => `200% scaling: ${f}`));
    await app.send("Emulation.clearDeviceMetricsOverride");
    await app.sleep(300);

    // In the hand: a Steam Deck's screen, with the page marked the way the app
    // marks it for a finger or a controller.
    await app.send("Emulation.setDeviceMetricsOverride", HANDHELD);
    await app.evaluate(`(() => {
      const exports = {};
      ${CONTROLLER}
      window.__controller = exports;
      const root = document.documentElement;
      window.__targetsWere = root.dataset.targets;
      root.dataset.targets = "large";
    })()`);
    await app.sleep(400);
    findings.push(...(await inPage(handheld)).map((f) => `in the hand: ${f}`));
    await app.evaluate(`(() => {
      const root = document.documentElement;
      if (window.__targetsWere === undefined) delete root.dataset.targets;
      else root.dataset.targets = window.__targetsWere;
    })()`);
    await app.send("Emulation.clearDeviceMetricsOverride");
    await app.sleep(300);

    failed += findings.length;
    report.push({ screen: screen.name, view: here.view, findings });
    console.log(`${findings.length === 0 ? "pass" : "FAIL"}  ${screen.name}`);
    for (const f of findings) console.log(`      ${f}`);
  }
} finally {
  await app.close();
}

console.log(
  failed === 0
    ? `\n${report.length} screens checked, no findings.`
    : `\n${failed} findings on ${report.filter((r) => r.findings.length > 0).length} of ${report.length} screens.`,
);
process.exit(failed === 0 ? 0 : 1);
