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
| In the hand | At 1280 by 800 with the page marked for a finger or a controller, no control is under 44px and the D-pad reaches every control. The reach is worked out by the app's own controller code |
| The on-screen keyboard | A is pressed on the welcome screen's email box through the app's own controller code, and every check above runs with the keyboard open: its keys are named, Tab goes round them and stays in, none is under 44px and the D-pad reaches every one |

## Screens covered

Welcome, the welcome screen with the on-screen keyboard open on its email box, platform, verify email, two-step code, and for a Windows handheld and a
Linux handheld: devices, home, configure, apps, access and build media. For Windows
also watch, verify, done, and build media while a write is running, after it is
cancelled and after it finishes, and after Run on device has set the device up. Signed in: the sync key screen and its recovery
code, and the Account screen (Manage account in the account menu) with every section
on show: Email, Passkeys, Password, Two-factor sign-in, Sync passphrase, Other ways to
sign in, Where you're signed in and Delete account. On the Account screen these are
checked too, each as the screen with its dialog open or just closed:

- Turning on two-factor sign-in: the password, the code to scan with its 6-digit code,
  the backup codes, and the screen once it is on
- Changing the sync passphrase
- Getting a new recovery code: the code, and the screen once it is saved
- Signing out another device
- The first question when deleting the account

Its buttons are pressed with A through the app's own controller code, so focus is
where a person's would be when a dialog opens and closes.

## Stand-ins

Some screens need an account, a USB drive or a running write. The walk gives the app
stand-ins for those, and the app's own code is not changed:

| Stand-in | What it replaces |
|---|---|
| `service.mjs` | The account service: one made-up account that starts with no sync key and no two-step sign-in, and has one passkey, Google and GitHub linked, and two sign-ins (this one and a phone). The walk sets a known sync passphrase in place of the one the sync key screen makes up, so the Account screen can open the key |
| `main-stub.cjs` | The USB drive list, the write and its Cancel, the handheld the app runs on and the setup Run on device starts (nothing is changed), the save and folder windows, and the SSH keys on the Access screen (one made-up key, so the keys of whoever runs the walk are never shown or read out) |

So these screens are checked as the app draws them, but the write behind them is not
real. On a desk with more than one screen the window opens on a screen that is not the
main one and does not take the keyboard.

## What is not covered

- Closing dialogs with Escape (the component tests cover this), and the dialogs not
  listed above: changing the email or password, the backup codes once two-factor is on,
  turning it off, the recovery code way back to the sync key, removing a passkey,
  unlinking a provider and the second delete question
- The sync key screen's unlock and reset modes
- An account with no password, which the Account screen shows differently. The
  component tests in `packages/app/src/renderer/src/features/account/` cover it
- The write progress panel for a Steam Deck USB and for Android setup
- The Edit menu itself: a dev run has no such menu, so `packages/app/src/main/menu.test.ts`
  checks its entries and the right-click menu's instead

A person still has to check what a program cannot judge: what a screen reader says and
in what order, whether the wording makes sense when heard, and how the contrast theme
looks.

## Files

| File | What it holds |
|---|---|
| `run.mjs` | The walk, and the order the checks run in |
| `page.mjs` | The checks that run inside the app's window |
| `app.mjs` | Starts the app and talks to its window |
| `service.mjs` | The stand-in account service |
| `main-stub.cjs` | The stand-in USB drive, write and save windows |
