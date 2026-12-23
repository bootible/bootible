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

- **Use release `v2.0.0-alpha.17`**, made with the steps in [CODE_SIGNING_POLICY.md](../../../CODE_SIGNING_POLICY.md). Claude checks the release's files before you publish.
- **Uninstall test copies.** Remove any test build of the Android app from the Thor and your phone, because a test copy is signed with a different key. On Windows machines, delete the old portable `bootible.exe`.

## Session 1: the Mac writes both reimage sticks

**Steps 2 and 3 are done** (16 Dec 2026): a Deck booted the Mac's SteamOS stick into recovery, and an Ally installed Windows by itself from the Mac's Windows stick. Step 1 is left, with the released copy.

You need the MacBook Pro and two spare USB sticks. **Both sticks get erased.**

1. Download `bootible-arm64.dmg` from the release in the Mac's browser. Open it and drag bootible to Applications, then open it with a double-click. macOS asks once whether to open an app downloaded from the Internet; it should say Apple checked it for malicious software and found none. Choose **Open**. If it instead says bootible can't be opened or can't be checked, stop and tell Claude.
2. Write the **ROG Ally clean install** stick.
3. Write the **Steam Deck clean install** stick.

This covers items 25, 26 and 27. The sticks are used in sessions 2 and 3, so each stick is checked by booting it.

## Session 2: ROG Ally

1. Reimage the Ally from the stick made in session 1.
2. Install bootible with `bootible-setup-2.0.0-alpha.2.exe`, so session 5 can see it update.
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
4. Look at the Desktop Mode wallpaper: is it the one you chose?
5. Open the three staged launchers (EmuDeck, Waydroid and StickDeck) once each.
6. In Gaming Mode, judge the Steam keyboard at the scaled desktop: is it usable?
7. Open the bootible AppImage in Gaming Mode and do the Deck lines of the [handheld test plan](handheld-test-plan.md).
8. On your phone, sign in at `api.bootible.dev/account`. Add a passkey, sign out, then sign back in with it.

This covers what CI can't of items 1 to 8, and items 16 (Deck), 17, 28 and 29. Claude checks over SSH that Steam loaded Decky's plugins, including the "Loaded" line.

The nightly SteamOS VM now checks the rest of items 1 to 8 (see the table below), so none of it is checked again here.

## Session 4: AYN Thor

1. Turn on USB debugging. Plug the Thor into the PC and allow the PC.
2. Tell Claude. Claude runs `npx tsx test/android/thor-capture.mts`, which reads the model, both screens, the buttons and each emulator's settings file over ADB, writes nothing to the Thor, and prints what differs from the registry. Leave it plugged in.
3. On the PC, open `bootible.dev/check` in Chrome or Edge with the Thor still plugged in. Press **Check this device**, pick the Thor in the browser's list, and tap **Allow** on the Thor. Then use **Add to the registry**. The page reads the Thor from the computer; opened on the Thor itself it has nothing to press. Claude stops its own ADB first (`adb kill-server`), because only one program can hold the cable.
4. Install `bootible-android.apk` from the release. Choose a few apps with the controller and confirm each install.
5. On the PC, run the PC app's Android setup over the cable. Claude also runs `npx tsx test/android/adb-emulator.mts --real`, which applies the controller settings over the cable, checks them and puts them back.
6. Do the Thor lines of the [handheld test plan](handheld-test-plan.md), including the second screen.

This covers items 20, 21, 23, 24, 30 and 16 (Thor).

## Session 5: updates

Start from alpha.2 on the Ally and the Thor, and alpha.3 on the Mac, with `v2.0.0-alpha.17` published.

- On the Ally, **Restart to update** appears. Press it, and the app comes back as alpha.17.
- On the Thor, **Install update** appears. Confirm it, and the app comes back as alpha.17.
- On the Mac, **Restart to update** appears too. Press it, and the app comes back as alpha.17.

This tests both update paths on real devices. Claude also checks the Windows update on the Qualcomm laptop.

The Android update is also checked on an emulator in CI (`android.yml`, job self-update): a debug build updates itself from a feed on the CI machine, confirms in Android's installer, and refuses an update signed with another key. A real Thor and a release-signed build are still this session's job.

## What moved to automation (Claude builds these)

| Item | How it gets checked without you |
|---|---|
| 1. Clean reimage run, without the launchers | The nightly L3 job (`matrix.yml`) on a fresh SteamOS VM: Decky from nothing (`deck:decky`), Tailscale (`deck:tailscale`), the name and a fixed address (`deck:everything-on`, `deck:static-ip`). `deck:asks` runs the script from bootible.dev in a terminal, with sudo asking: it answers the sudo password question and the Sunshine password question, and checks the saved Sunshine password leaves the script's file |
| 2, 3. Game Theme Music and Emuchievements pins | `deck:decky`: both install end to end with sudo, the fixed build is the one installed while the store's is broken, and Game Theme Music has its yt-dlp. Steam loading them needs Gaming Mode, so that is left to session 3 |
| 5. Proton-GE download | `deck:proton-ge`: a fresh download into `compatibilitytools.d` |
| 7. Wallpaper from the browser page | `deck:asks` carries a wallpaper in the script and checks the image lands on the Deck; `deck:wallpaper` does the same for the stick. Whether the desktop shows it is checked only if the VM runs Desktop Mode, so you still look at it once |
| 8. Fit the Steam keyboard, without judging it | `deck:keyboard-fit`: the script and its watcher are installed, a display change runs it, and setup with the fit off removes it all. How it looks is left to you |
| 15. Dolphin and 8BitDo with a separate administrator account | A GitHub Windows runner with a second administrator (`windows-real.yml`). It found the bug, which is fixed |
| 18. Kept downloads | A real Microsoft download kept and reused on a GitHub Windows runner (`windows-real.yml`) |
| 19. Windows download speed | Measured in that same CI job, on every run: 30.2 MB/s on 13 Dec 2026 |
| 13. Apollo | A GitHub Windows runner (`windows-real.yml`, job `ally-setup`) runs a setup with Sunshine and Apollo, made as the app makes its kit. The app's own Verify must find Apollo. Apollo must install into its own folder with its own service, and leave Sunshine's folder, settings, service and ports alone. Started while Sunshine runs, Apollo must not take Sunshine's ports; started alone, it must run; and Sunshine must come back after it. If Apollo's installer stops part way, Verify must say it waits for the next sign-in, and it must install at that sign-in |
| 14. Announce on port 24474 | The same job listens on UDP 24474 and must hear this build's announce, read by the app's own beacon parser |
| 9. The runstrip log line | The same job: the setup log must not name runstrip.bat. It named a file no setup has; fixed, and the line now says the apps install for your account when the window is done |
| 33. NVDA speech gaps | NVDA on a GitHub Windows runner on every app pull request (`windows-journeys.yml`, job `screen-reader`); the speech log is an artifact. Three of the five gaps were the test's own log missing late speech, and are gone; the keyboard faults it found are fixed. Two remain, listed in `test/sr/README.md` |
| The Windows update itself | A GitHub Windows runner (`windows-journeys.yml`, job `windows-update`) installs a test-signed A, serves B from a local feed, and checks that A downloads B, offers "Restart to update", installs B, and refuses a B signed by another certificate. The Qualcomm laptop still checks it against the real release and Certum signature |
