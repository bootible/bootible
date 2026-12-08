# Accessibility checks

These checks start the built desktop app on a throwaway profile, walk it screen by
screen, and fail when a screen breaks one of the rules below. They run on every pull
request, on Windows.

## Run them

```
npm run build:app -w @bootible/app
npm run test:a11y
```

| Command | What it does |
|---|---|
| `npm run test:a11y` | Checks every screen |
| `npm run test:a11y -- apps` | Checks only screens whose name contains "apps" |
| `npm run test:a11y -- --verbose` | Also prints how many Tab stops each screen has |
| `npm run test:a11y -- --plant` | Breaks each screen on purpose; every screen should then fail |

The run exits 1 when there is any finding. Run `--plant` after changing a check, to
see that it can still fail.

## What is checked on each screen

| Rule | How it is checked |
|---|---|
| Names on fields and buttons | axe-core, WCAG 2.2 A and AA plus its best-practice rules |
| A title on arrival | The window title starts with the screen's heading, and focus is on that heading |
| Results and progress read out | Errors, loading states and progress sit in a live region |
| No state shown by colour alone | Each status has text or an icon as well as its colour |
| Contrast in light and dark | axe-core, run once in each colour scheme |
| A keyboard-only walk | Tab reaches every control, shows a focus ring on each, and comes back round |
| A contrast theme | The same Tab walk with `forced-colors: active` |
| 200% scaling | At 960 by 540 nothing is cut off and nothing needs sideways scrolling |
| Reduced motion | No animation or transition is left running |
| Copy and paste | No field blocks copy, cut or paste |

## Screens covered

Welcome, platform, verify email, two-step code, and for a Windows handheld and a
Linux handheld: devices, home, configure, apps, access and build media. For Windows
also watch and verify.

## What is not covered

These screens and panels need an account, a USB drive or a running write, so the walk
does not reach them:

- The sync key, two-step setup and done screens
- The write progress panel on the build media screen
- Dialogs, and closing them with Escape (the component tests cover these)
- The Edit menu's copy and paste entries (`packages/app/src/main/menu.ts`)

A person still has to check what a program cannot judge: what a screen reader says and
in what order, whether the wording makes sense when heard, and how the contrast theme
looks.

## Files

| File | What it holds |
|---|---|
| `run.mjs` | The walk, and the order the checks run in |
| `page.mjs` | The checks that run inside the app's window |
| `app.mjs` | Starts the app and talks to its window |
