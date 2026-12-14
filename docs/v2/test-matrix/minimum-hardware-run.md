---
description: The smallest set of tests a person has to do on real hardware before launch, after everything CI, QDC and agent automation can check has been taken out
tags: [test-plan, hardware, deck, ally, thor, mac, phone, launch, manual-test]
audience: { human: 85, agent: 15 }
purpose: { plan: 80, low-agency-process: 20 }
---

# The minimum hardware run

This is everything that still needs a person's hands on a real device. CI checks the rest on every pull request:

- every screen's accessibility;
- Windows on x64 and Arm;
- the Linux app on SteamOS, Bazzite, CachyOS Handheld and ChimeraOS;
- Android 10 to 13 emulators dressed as the Thor;
- the USB writers against loop devices;
- the account space against a stand-in service.

A real Snapdragon laptop in Qualcomm Device Cloud has also run the Windows on Arm build.

The run is five sessions. One of the 33 items in [hardware-tasks.md](../hardware-tasks.md) is not a test (it is not built yet). The other 32 either fold into these five sessions or move to automation. The table at the end shows where each one went.

While you work, Claude reads the logs, the network and ADB, so you only do what needs hands, eyes or ears. Each session ends with **Report back**: tell Claude it's done and anything that looked wrong. Claude checks the rest.

## Before you start

- **Make release `v2.0.0-alpha.2`** with the steps in [CODE_SIGNING_POLICY.md](../../../CODE_SIGNING_POLICY.md). This is the first use of the signed installer and the private Android key, so it's also their first test. Claude checks the release's files before you publish.
- **Uninstall test copies.** Remove any test build of the Android app from the Thor and your phone, because a test copy is signed with a different key. On Windows machines, delete the old portable `bootible.exe`.
- Claude puts current builds in `Downloads\bootible-alpha.2`, one folder per system, with a README.

## Session 1: the Mac writes both reimage sticks

You need the MacBook Pro and two spare USB sticks. **Both sticks get erased.**

1. Open `mac\bootible-arm64.dmg` and drag bootible to Applications, then open it with a double-click. It is signed and notarised, so macOS should open it with no warning. If it warns, stop and tell Claude.
2. Write the **ROG Ally clean install** stick.
3. Write the **Steam Deck clean install** stick.

This covers items 25, 26 and 27. The sticks are used in sessions 2 and 3, so each stick is checked by booting it.

## Session 2: ROG Ally

1. Reimage the Ally from the stick made in session 1.
2. Install bootible with `bootible-setup-2.0.0-alpha.2.exe`.
3. Put the mouse and keyboard away; use the controller and the screen only. Sign in to your **production** account using the on-screen keyboard (A opens it).
4. Open **Manage account** and look through it.
5. Choose a setup with Razer Synapse in it and run it on the Ally:
   - Watch the step list.
   - Answer the Windows permission prompt.
   - Answer any yes or no question in the script with A or B.
6. Turn on Narrator (Win+Ctrl+Enter) for the sign-in screen and the Account screen, and listen for anything missing or wrong. Then Tab onto the **Build USB** tab and listen to how much it reads out. CI's NVDA reads that tab's whole panel, and there are two things it can't judge: whether that is too much to sit through, and whether the "USB ready" title sounds right when a write finishes. If you write a stick this run, listen to that title too.
7. Do the Ally lines of the [handheld test plan](handheld-test-plan.md) that this run hasn't already covered.

This covers items 9, 10, 11, 12, 16 (Ally), 31, 32 and the part of 33 CI cannot hear. Claude checks over SSH:
- the removals;
- Razer.

Apollo, the announce on port 24474 and the runstrip log line are checked in CI now (see the table below). Apollo on a runner has no screen to stream, so streaming with Apollo is not covered; nothing in this run needs it.

## Session 3: Steam Deck and your phone

1. Reimage the Deck from the stick made in session 1.
2. On the PC, open `bootible.dev/setup`.
   - Choose a full setup: Decky, Game Theme Music, Emuchievements, Tailscale, Proton-GE, EmuDeck, Waydroid, StickDeck, a Desktop Mode wallpaper and **Fit the Steam keyboard**.
   - Use **Send to my handheld**.
3. On the Deck in Desktop Mode, get the script with the short code.
   - Scan with your phone and allow it. Type your sync passphrase on the phone, not the Deck.
   - Run it, answering yes and no with A and B.
   - Check that no password was typed on the Deck.
4. Open the three staged launchers (EmuDeck, Waydroid and StickDeck) once each.
5. In Gaming Mode, judge the Steam keyboard at the scaled desktop: is it usable?
6. Open the bootible AppImage in Gaming Mode and do the Deck lines of the [handheld test plan](handheld-test-plan.md).
7. On your phone, sign in at `api.bootible.dev/account`. Add a passkey, sign out, then sign back in with it.

This covers items 1 to 8, 16 (Deck), 17, 28 and 29. Claude checks over SSH:
- Decky and its plugins, including the "Loaded" line;
- Proton-GE;
- Tailscale;
- the Deck's name and address;
- the Sunshine password leaving its file.

## Session 4: AYN Thor

1. Turn on USB debugging. Plug the Thor into the PC and allow the PC.
2. Tell Claude. Claude runs the capture over ADB (model, screens, buttons) and reads each emulator's settings file. Leave it plugged in.
3. On the Thor, open `bootible.dev/check` and use **Add to the registry**.
4. Install `bootible-android.apk` from the release. Choose a few apps with the controller and confirm each install.
5. On the PC, run the PC app's Android setup over the cable.
6. Do the Thor lines of the [handheld test plan](handheld-test-plan.md), including the second screen.

This covers items 20, 21, 23, 24, 30 and 16 (Thor).

## Session 5: updates

Make release `v2.0.0-alpha.3`, with any small change in it.

- On the Ally, **Restart to update** appears. Press it, and the app comes back as alpha.3.
- On the Thor, **Install update** appears. Confirm it, and the app comes back as alpha.3.

This tests both update paths on real devices. Claude also checks the Windows update on the Qualcomm laptop.

## What moved to automation (Claude builds these)

| Item | How it gets checked without you |
|---|---|
| 15. Dolphin and 8BitDo with a separate administrator account | A GitHub Windows runner with a second administrator (`windows-real.yml`). It found the bug, which is fixed |
| 18. Kept downloads | A real Microsoft download kept and reused on a GitHub Windows runner (`windows-real.yml`) |
| 19. Windows download speed | Measured in that same CI job, on every run: 30.2 MB/s on 13 Dec 2026 |
| 13. Apollo | A GitHub Windows runner (`windows-real.yml`, job `ally-setup`) runs a setup with Sunshine and Apollo, made as the app makes its kit. The app's own Verify must find Apollo. Apollo must install into its own folder with its own service, and leave Sunshine's folder, settings, service and ports alone. Started while Sunshine runs, Apollo must not take Sunshine's ports; started alone, it must run; and Sunshine must come back after it. If Apollo's installer stops part way, Verify must say it waits for the next sign-in, and it must install at that sign-in |
| 14. Announce on port 24474 | The same job listens on UDP 24474 and must hear this build's announce, read by the app's own beacon parser |
| 9. The runstrip log line | The same job: the setup log must not name runstrip.bat. It named a file no setup has; fixed, and the line now says the apps install for your account when the window is done |
| 33. NVDA speech gaps | NVDA on a GitHub Windows runner on every app pull request (`windows-journeys.yml`, job `screen-reader`); the speech log is an artifact. Three of the five gaps were the test's own log missing late speech, and are gone; the keyboard faults it found are fixed. Two remain, listed in `test/sr/README.md` |
| The Windows update itself | A GitHub Windows runner (`windows-journeys.yml`, job `windows-update`) installs a test-signed A, serves B from a local feed, and checks that A downloads B, offers "Restart to update", installs B, and refuses a B signed by another certificate. The Qualcomm laptop still checks it against the real release and Certum signature |

## Not tests

- **22. Performance and fan modes:** not built yet. This is a feature to build after session 4 shows the fan can be read.
