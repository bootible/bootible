---
description: Hands-on test plan for driving bootible with a controller and by touch on real handhelds (Ally X, Steam Deck, AYN Thor)
tags: [testing, controller, d-pad, touch, handheld, ally, deck, thor, android, manual-test]
audience: { human: 80, agent: 20 }
purpose: { low-agency-process: 70, reference: 30 }
---

# Handheld test plan: controller and touch

CI already checks every screen at 1280x800 for 44px targets and D-pad reach (`npm run test:a11y`, standards §6). This plan covers what only a person holding the device can see: real controllers, Steam Input, touch, the Windows permission prompt, the Thor's second screen.

Run it on a **staging build** so nothing reaches production. Write down a failure as: device, screen, button pressed, what happened, a photo if it's visual.

## Button map

| Button | Desktop app (Windows, Linux) | Android app (Thor) |
|---|---|---|
| D-pad / left stick | Move to the nearest control in that direction; hold to repeat | Move focus |
| A | Press the focused control | Press |
| B | Back (the screen's `data-back` control) | Back |
| LB / RB | Previous / next tab | — |
| Right stick | Scroll | — |
| Menu (Start) | Jump to the screen's main button | — |

## 1. Set up each device

**Ally X (Windows).** Copy `bootible-staging.exe` across. It's signed, so SmartScreen should not warn; if it does, note what it says. Run it once from the desktop and once from the Xbox full-screen experience if you use it.

**Steam Deck (SteamOS).** Copy `bootible-x86_64.AppImage` from `bootible-test-builds\linux-x64`. In Desktop Mode: right-click, Properties, Permissions, tick "Is executable". Start it with the staging line in the README. Then add it to Steam (**Add a Non-Steam Game**) and run it again from Gaming Mode.

**AYN Thor (Android).** Install `app-debug.apk` from `bootible-test-builds\android` (README has the steps). Separately, plug the Thor into the PC by USB and run the PC app's Android setup.

## 2. Checks on every device

| # | Check | Pass when |
|---|---|---|
| 1 | First launch fits | The window fills the screen; nothing is cut off at the bottom |
| 1a | Opens on the main screen | First launch shows sign-in. Press **Continue without an account**, close the app and open it again: it goes straight to "What are you setting up?" with no sign-in screen |
| 2 | Input switch | Touch the screen or press a controller button: controls grow to the larger size. Move the mouse or touchpad: they go back |
| 3 | Focus is visible | After the first D-pad press a focus ring is obvious from arm's length, on every screen |
| 4 | D-pad reach | Every button, tick box, tab and list item on the screen can be reached. Nothing hidden or collapsed gets focus |
| 5 | Hold to repeat | Holding a direction moves once, pauses, then repeats steadily; it never skips past the end of a list |
| 6 | A and B | A presses what's focused. B goes back one screen and never loses what you chose |
| 7 | Menu | Menu jumps to the screen's main (yellow) button |
| 8 | LB / RB | Changes tab where a screen has tabs; does nothing elsewhere |
| 9 | Right stick | Scrolls long screens (apps list, media) smoothly; focus stays on screen |
| 10 | Touch | Every control can be tapped first time with a thumb; no near-misses on tick boxes |
| 11 | Text boxes | Focus a text box with the controller (sign-in email): a way to type appears. **Known gap until finding 83 lands: there's no on-screen keyboard.** Note which screens leave you stuck |
| 12 | Permission prompt | Before the Windows permission prompt appears, the app says it's coming and that the controller can't answer it. Check it can be answered by touch |

Walk these screens with the controller only, in order: sign-in (and **Continue without an account**), platform, devices, home, configure, apps, access, media (choose a drive, start, cancel), done, watch, verify. Then signed in: sync key, two-factor setup (scan code, backup codes).

## 3. Device-specific checks

**Ally X**
- Armoury Crate / Xbox overlay buttons don't fire bootible actions, and bootible's buttons still work after you open and close the overlay.
- On-device apply: run it. The progress should show **in the app**, not in a black PowerShell window (finding 84, fixed when that PR lands). Note any window that flashes up.

**Steam Deck**
- **Desktop Mode:** Steam turns the controller into a mouse and keyboard here, so the app may not see a controller at all. Record whether the D-pad moves focus or moves the mouse. That's the most likely Deck failure.
- **Gaming Mode** (as a non-Steam game, gamepad layout): every check in section 2 should pass.
- **Steam + X keyboard:** does it type into the focused text box?

**AYN Thor**
- The model is recognised: the app names the Thor, not a generic Android device.
- D-pad, A and B work in the native app. If a button does nothing, tell me which, and I'll read its key code over the cable.
- **Second screen:** with the app open, the bottom screen shows the companion view. Turn the bottom screen off and on, and rotate it if you can: the companion comes back and the main screen doesn't freeze.
- Over the cable from the PC: the PC app finds the Thor, sets it up, and the child-process-limit step is written (Android 12+).

## 4. Report back

For each device: the section 2 table with pass or fail per row, then any device-specific failures. Screenshots or phone photos for anything visual.
