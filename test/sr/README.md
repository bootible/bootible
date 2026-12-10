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

It takes about a minute, and for that minute it needs the keyboard. Leave the PC
alone: NVDA reads whichever window is in front.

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

Each expected phrase is a few words that must all be in one spoken phrase. Exact
wording is not compared, because NVDA changes punctuation between versions.

## What is not covered

- Every screen after the model list, and everything that needs an account or a USB drive
- The packaged exe (this reads a dev run of the built app, like the accessibility walk)
- Narrator, which cannot be driven by a program
- What is heard: the log is the text handed to the voice. Pronunciation, speech that is
  cut off, and timing still need a person listening

Two things seen while building it that a person should listen to:

- Tab onto the Email field from the top of the screen is logged as "Sign in, region"
  with no "Email, edit". Coming to it after an error it is read in full.
- A screen's heading is announced when a button brought the screen up. It was not
  announced when the test jumped straight to a screen, which a person cannot do.

## Files

| File | What it holds |
|---|---|
| `run.mjs` | The journey, and how phrases are matched |
| `front.ps1` | Says which window has the keyboard, and brings the app's window forward |

The app is started by `test/a11y/app.mjs`, with the same stand-ins as the
accessibility walk.
