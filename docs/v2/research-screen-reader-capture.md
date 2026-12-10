---
description: Ways to capture what a screen reader says in an automated test of the bootible desktop app on Windows, which ones run unattended, and what a person still has to listen to
tags: [bootible, v2, research, accessibility, screen-reader, nvda, narrator, guidepup, testing, ci]
audience: { human: 60, agent: 40 }
purpose: { research: 85, findings: 15 }
---

# Capturing screen reader speech in a test

The TODO asks for "a screen reader test that captures what is spoken and checks its order, by driving a screen reader or by recording and transcribing it." This document compares the ways to do that for the Electron app on Windows 11.

*Research date: 9 Dec 2026, web only, by one research agent. Nothing was run then. The trial it asks for was run on 11 Dec 2026 and is written up first.*

## How far to trust this

- Every claim with a link was read on the linked page on the research date.
- Claims marked *(inferred)* are deductions. Claims marked *(unverified)* are from memory.
- No tool below was run against bootible. The main open question, whether Guidepup can read an Electron window, has no published answer.

## Trial, 11 December 2026

The trial in "First step" below was run on a Windows 11 PC against the app's sign-in screen (a dev run of the built app, Electron 42). This section is what was seen; the rest of the document is still the web research.

**Result: it works.** Guidepup 0.41.0 with its pinned NVDA 2026.3.2 reads the Electron window and hands back what was spoken, in order.

| What was done | What NVDA said |
|---|---|
| Tab to the password field | "Password, edit, protected, At least 8 characters., blank" |
| Tab | "Show password, toggle button, not pressed" |
| Tab | "Sign in, button" |
| Tab | "Create account, button" |
| Down Arrow through the rest | "OR CONTINUE WITH", "button, Continue with Google", and on to "button, Continue without an account" |

What the trial settled:

- **Open question 1:** yes. Tab (`press`) and Down Arrow (`next`) both work in the Electron window, and `spokenPhraseLog()` returns the phrases in order.
- **Open question 2:** keyboard navigation was not affected by NVDA issue 17190 in this run.
- **Setup changed since the research.** `npx guidepup install nvda` downloads the pinned copy into the user's local app data and checks it against a checksum in Guidepup's own manifest. `guidepup setup` does nothing on Windows now: no registry values are set.
- `start()` took 6.5 to 8 seconds. `stop()` left no NVDA process behind in five runs.

What got in the way:

- **A firewall prompt on the first start.** Windows asked whether NVDA may be reached from the network. The prompt holds the keyboard, so NVDA read the prompt's buttons, not the app. It has to be answered once by a person. Speech was captured while it was unanswered, so either answer should do. A hosted runner would need this handled; that was not tried.
- **The app's window does not get the keyboard by itself.** The test has to bring it to the front, and should check which window has the keyboard before each key, or its key presses go to whatever the person is using.
- **The first phrase arrives late.** Nothing was captured on arrival; the screen's heading ("main landmark, bootible, heading, level 1") came back with the first key press. A test should match phrases as a sequence, not one per key.

One thing to listen to by ear: on the Email field NVDA's captured speech was only "Sign in, region" (or "main landmark" when coming back to it), without "Email, edit". The password field beside it was read in full. Either NVDA does not name the field or the capture dropped that phrase; the log cannot tell which.

Not tried: the packaged exe, any screen past sign-in, a hosted runner, and Narrator.

## Short answer

- **Real NVDA driven by Guidepup** is the only maintained, free, unattended way found to capture real spoken text and its order on Windows.
- **Whether it works on an Electron window is not documented.** It needs a short trial first.
- **Simulated readers and accessibility-tree checks** run on any runner. They check names, roles and order. They do not check speech.
- **Narrator cannot be automated** in any way that could be confirmed.
- **Recording audio and transcribing it** is the worst option: no maintained Windows example, and hosted runners have no audio device.

## Comparison

| Approach | What it captures | Where it runs | On the Electron app | Setup | Flakiness | Licence |
|---|---|---|---|---|---|---|
| Guidepup with NVDA | Real NVDA text, in order | Windows, visible window | Undocumented, needs a trial | Medium | Moderate | MIT; NVDA is GPL |
| Virtual screen reader | Simulated phrases from the DOM | Any, in vitest | Renderer markup only | Low | Low | MIT |
| Accessibility-tree snapshot | Roles, names, states, order | Any | Likely *(inferred)* | Low | Low | Apache-2.0 *(unverified)* |
| NVDA debug log, hand-rolled | The same speech as Guidepup | Windows | Same as Guidepup | High | Moderate | GPL |
| AT Driver | Real speech over a draft protocol | Unproven | Unproven | High | Immature | Open |
| Narrator | Nothing automatable | None | Not applicable | Not applicable | Not applicable | Not applicable |
| Audio and transcription | Real audio, as text | Needs a virtual audio device | In principle | High | High | MIT *(unverified)* |

## Recommendation

**On every pull request.** Add a reading-order check to the existing walk in `test/a11y`. That walk already drives the built app over the Chrome DevTools Protocol, so it can read the accessibility tree of each screen and compare roles, names and order with an expected list *(inferred: the protocol's tree call was not tested)*. Label the result as the tree, not speech.

**Before a release.** Run Guidepup with real NVDA on a Windows machine or a pinned Windows runner. Rules taken from projects that do this:

1. Start NVDA once for the whole run. Restarting it mid-run left it dead in the [lion project](https://github.com/ing-bank/lion/pull/2917).
2. Keep the app window visible and focused. NVDA reads the focused window.
3. Run the tests one at a time.
4. Assert on key words, not exact strings. Exact strings break when NVDA changes version.
5. Pin the Guidepup and NVDA versions, and retry a failed file once.

**First step.** A trial that launches the packaged app, focuses it, presses Tab and Down Arrow, and prints `spokenPhraseLog()`. If nothing comes back, the fallback is the browser setup page in Chromium through `@guidepup/playwright`, which is the documented path.

## What a person still has to listen to

- Narrator, which has no automation.
- Pronunciation of symbols, paths and version strings.
- Live announcements: timing, interruption and dropped speech.
- Whether focus lands sensibly after a step change, a dialog or an error.
- That audio plays on the device at all.

A speech log shows the text handed to the voice, not what is heard. Queued speech can be dropped or cut off after it is logged ([Adrian Roselli](https://adrianroselli.com/2020/08/speech-viewer-logs-of-lies.html)).

## Guidepup with NVDA

- [Guidepup](https://github.com/guidepup/guidepup) drives NVDA on Windows, VoiceOver on macOS and Orca on Linux through one API.
- `spokenPhraseLog()` returns every phrase NVDA spoke. `start()` captures only the first page of output unless told to capture everything ([NVDA API](https://www.guidepup.dev/docs/api/class-nvda)).
- It is maintained: release 0.41.0 on 4 Dec 2026, with three more releases since late October ([releases](https://api.github.com/repos/guidepup/guidepup/releases?per_page=5)). The licence is MIT.
- Setup is `npx @guidepup/setup --ci`. It installs a portable NVDA in a temp folder and sets two registry values so windows can take focus ([setup README, an older version](https://unpkg.com/@guidepup/setup@0.19.2/README.md)). The separate [setup action](https://github.com/guidepup/setup-action) is no longer supported.
- The [lion project](https://github.com/ing-bank/lion/pull/2917) runs real NVDA on `windows-latest` with a visible browser and reports it passing.
- NVDA's own builds pin `windows-2025`, because `windows-latest` is moving ([NVDA commit](https://app.semanticdiff.com/gh/nvaccess/nvda/commit/582b22f73a9c6b42a05b9f35968600ec0563d6f8)). Pinning a runner version is sensible *(inferred)*.

Known problems:

- `start()` broke when NVDA's path held a space, and a timed-out `kill()` left NVDA running. Fixed in October 2026 ([issue 164](https://github.com/guidepup/guidepup/issues/164)).
- Other projects report `start()` waiting 30 seconds ([EditRail](https://github.com/mattcowan/EditRail/issues/176)) and the Windows search box holding focus ([sveltedt](https://github.com/hniedner/sveltedt/issues/581)).
- A request to run NVDA without taking over the machine has no answer ([issue 83](https://github.com/guidepup/guidepup/issues/83)).

Electron:

- No Guidepup page, example or issue mentions Electron.
- The core `nvda` API works at the level of the operating system: `next()`, `press()`, `perform()`. Driving an Electron window with it should be possible *(inferred)*.
- Electron turns its accessibility tree on when it detects assistive technology ([Electron docs](https://electronjs.org/docs/latest/tutorial/accessibility)).
- Since Electron 30, NVDA misreads elements under the mouse. The issue is open ([NVDA issue 17190](https://github.com/nvaccess/nvda/issues/17190)). Whether keyboard navigation is affected was not confirmed.

## Virtual screen reader

- [`@guidepup/virtual-screen-reader`](https://github.com/guidepup/virtual-screen-reader) simulates a reader over a DOM inside unit tests. It has the same `spokenPhraseLog()` and `next()` calls.
- Its README says it should add to real testing, not replace it.
- Releases are sparse: 0.33.0 on 20 Sep 2026, and the one before in May 2025 ([releases](https://api.github.com/repos/guidepup/virtual-screen-reader/releases?per_page=3)).
- The lion project found real differences: NVDA announces an empty field as "blank" where the simulator reads its label, and NVDA never reaches the items of a closed menu.

## NVDA without Guidepup

- At Debug log level NVDA writes key presses and spoken text to `%temp%\nvda.log` ([NVDA wiki](https://github-wiki-see.page/m/nvaccess/nvda/wiki/LogFilesAndCrashDumps)).
- NVDA is GPL v2 or later ([user guide](https://download.nvaccess.org/documentation/userGuide.html)). Running it in tests without redistributing it should not affect bootible's licence. This is a reading, not legal advice.
- A portable copy cannot interact with apps running as administrator (same guide). The trial should run the app's window without elevation.
- [`nvda-testing-driver`](https://www.github.com/kastwey/nvda-testing-driver) (.NET, GPL-3.0) has no releases. Not worth using over Guidepup.
- AT Driver is a draft protocol from the W3C ARIA-AT work ([Bocoup](https://www.bocoup.com/blog/smuggling-words), [explainer](https://github.com/bocoup/aria-at-automation), [draft](https://github.com/w3c/at-driver)). No ready Electron workflow was found. Worth watching, not building on.

## Narrator

- No automation or speech-capture interface was found.
- A [Microsoft runbook](https://microsoft.github.io/hve-core/docs/planning/runbooks/accessibility/real-screen-reader-testing) for real screen reader testing names NVDA automation and human-led JAWS. It does not name Narrator.
- Narrator stays a listen-through by a person.

## Audio and transcription

- One precedent was found: a 2025 [GNOME talk](https://events.gnome.org/event/259/contributions/1233) on a test combining Orca, a recorder and a speech-to-text model. It is Linux.
- No Windows or Electron example was found.
- Hosted runners have no audio device, so a virtual audio driver would be needed. Whether one can be installed there was not found.
- Its one advantage is proving the audio plays. A person hears that in seconds.

## Accessibility tree

- Playwright's [aria snapshots](https://playwright.dev/docs/aria-snapshots) capture roles, names, states and text in document order, and enforce the order. The page does not mention Electron.
- The tree shows that names, roles, states and order are as intended. It misses verbosity settings, symbol handling, live-region timing and differences between screen readers.

## Open questions

1. Does Guidepup's `nvda` API read an Electron window? Needs the trial above.
2. Does NVDA issue 17190 affect keyboard navigation in bootible's Electron version?
3. Does a portable NVDA install need administrator rights on a hosted runner? The setup README does not say.
4. Is `windows-latest` officially supported by Guidepup? Confirmed only through the lion project.
