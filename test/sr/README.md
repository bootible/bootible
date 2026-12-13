# Screen reader test

This test starts the real NVDA screen reader, opens the built desktop app, moves
through it with the keyboard, and fails when NVDA does not say what it should, in the
order it should. It is run by a person on a Windows PC before a release. It does not
run on pull requests.

## Before the first run

```
npx guidepup install nvda
```

This downloads the copy of NVDA that Guidepup pins into your local app data and checks
it against a checksum. It changes no system settings, and it leaves any NVDA you
already have alone.

The first time NVDA starts, Windows shows a **Windows Security** window asking whether
NVDA may be reached from your network. Answer it before running the test again: while
it is open it holds the keyboard. Either answer works for this test.

## Run it

```
npm run build:app -w @bootible/app
npm run test:sr
```

| Command | What it does |
|---|---|
| `npm run test:sr` | Runs the whole journey |
| `npm run test:sr -- --verbose` | Also prints everything NVDA said |
| `npm run test:sr -- --plant` | Expects a phrase nobody says; every step should then fail |

The run exits 1 when anything is missing. Run `--plant` after changing the test, to see
that it can still fail.

## While it runs

It takes a few minutes, and for all of them it needs the keyboard. Leave the PC
alone: NVDA reads whichever window is in front.

If a step cannot find the button it is tabbing to, the run stops there and prints what
NVDA said last, instead of pressing keys into the wrong screen.

Before every key the test checks that bootible's window has the keyboard, and stops
without pressing anything if it does not. Speech is captured as text; whether NVDA is
also heard depends on its own settings.

## What is checked

One journey, moved through the way a person would:

| Step | What NVDA must say |
|---|---|
| Sign in with nothing typed | The reason, on the field it is about: "Email, edit, invalid entry, Enter your email address…" |
| The rest of the sign-in screen, by Tab | Each field and button by name and kind, in order |
| Arriving at the platform screen | Its heading, then its text and the three platforms, reading downwards |
| Choosing Windows handheld | The next screen's heading |
| Choosing the model, then "Set up this device" | Each button, then the heading of the screen it opens |
| Choosing a base | The saved-profile controls, the Base section, and the first base as a radio button, not checked then checked |
| Choosing apps | The picker's heading, each group's "Select all" box and count, "3 apps selected" after ticking Browsers, then "Choose apps (3)" back on the configure screen and the rest of that screen |
| The access screen | Its heading, then every field, radio button and tick box by name, kind and state |
| The build media screen | Its heading, the language lists, the stand-in drive as a radio button, the erase tick box and "Write USB" |
| Writing, then cancelling | "Copying Windows to the USB drive.", the Cancel button, "Stopping..." |
| Writing again, to the end | "Waiting for Windows permission. Choose Yes on the prompt." |
| The account menu, with no account | The menu button as collapsed, then expanded, then "Sign in" |
| Signing in | The Email and Password fields, then the sync passphrase screen's title |
| Setting a sync passphrase | Each control, then the "I've saved my recovery code" button |
| Saving the recovery code | That button as focused, then the platform screen's heading |
| Opening the Account screen | The account menu with the account's name, expanded, "Manage account", then the "Your account" heading |
| Turning on two-factor sign-in | The button, the password field in its dialog, then "Scan the code" |
| Confirming the code | The 6-digit code field as focused, then "Save your backup codes" |

The account, the USB drive and the write are the accessibility walk's stand-ins. Nothing
real is signed in to and no drive is written.

Each expected phrase is a few words that must all be in one spoken phrase. Exact
wording is not compared, because NVDA changes punctuation between versions.

The last three steps were added with the accessibility walk's Account screen checks and
have not yet been run with NVDA. If one fails on its first run, check its expected
phrases against what NVDA said before treating it as a fault in the app.

## What is not covered

- The Linux and Android journeys, the emulator picker, "Verify existing device", saving
  the config file, creating an account, a forgotten password, and signing in with
  two-factor on
- A real USB drive and a real account
- The packaged exe (this reads a dev run of the built app, like the accessibility walk)
- Narrator, which cannot be driven by a program
- What is heard: the log is the text handed to the voice. Pronunciation, speech that is
  cut off, and timing still need a person listening

Things seen while building it that a person should listen to. In each, the log cannot
say whether NVDA stayed silent or the capture missed it:

- Tab onto the first text field or radio button of a section is logged as the section's
  name alone: "Sign in, region" with no "Email, edit", "BASE, region" with no base,
  "Target drive, grouping" with no drive. Asked what has focus, NVDA gives the full name,
  kind and state every time, so the names are there. Tick boxes and buttons that start
  a section are logged in full.
- After Cancel on a write, "Stopping..." is logged and "Cancelled. The USB drive was not
  changed." is not. The stand-in write cancels at once, which a real write does not.
- When a write finishes, focus moves to the "USB ready" title and nothing is logged for
  it.
- "Sign in" in the account menu opens a new screen, and no heading is logged for it. The
  button is logged as "clickable, … button".
- The "Build USB" tab panel is logged with the whole panel's text as its description.
- A screen's heading is announced when a button brought the screen up. It was not
  announced when the test jumped straight to a screen, which a person cannot do.

## Files

| File | What it holds |
|---|---|
| `run.mjs` | The journey, and how phrases are matched |
| `front.ps1` | Says which window has the keyboard, and brings the app's window forward |

The app is started by `test/a11y/app.mjs`, with the same stand-ins as the
accessibility walk.
