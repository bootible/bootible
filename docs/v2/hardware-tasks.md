---
description: Every open task that needs a real device in someone's hands (Steam Deck, ROG Ally, AYN Thor, a Mac, a phone), gathered from TODO.md on 13 Dec 2026
tags: [todo, hardware, handheld, deck, ally, thor, mac, manual-test, reimage]
audience: { human: 80, agent: 20 }
purpose: { plan: 70, reference: 30 }
---

# Hardware tasks

What is still open because it needs a real device. Everything here has been built and tested without the device; what is missing is seeing it happen. [TODO.md](TODO.md) holds the full story of each item and is where an item is ticked. This file is the list to work from with the devices on the desk.

Gathered on 13 Dec 2026. When an item here is done, tick it here and in TODO.md.

For driving the app itself with a controller and by touch, use [the handheld test plan](test-matrix/handheld-test-plan.md); item 16 below is that plan.

To work through the list with the fewest sessions, use [the minimum hardware run](test-matrix/minimum-hardware-run.md): five sessions that cover every item below a person has to do, with the rest moved to automation.

## Steam Deck

Most of these are seen in one go by a clean reimage and a full setup run.

1. [ ] **Clean reimage run.** Not covered by the earlier runs, because the Deck already had them or they were left alone:
   - Decky installed from nothing.
   - Tailscale installed from nothing.
   - The Deck's name and a fixed address.
   - The sudo password question.
   - The Sunshine password question.
   - The staged EmuDeck, Waydroid and StickDeck launchers run by hand.
   - The nightly SteamOS VM (L3, from 14 Dec 2026) now checks all of these but the launchers: `deck:decky`, `deck:tailscale`, `deck:static-ip` and `deck:everything-on`, and `deck:asks` for the sudo and Sunshine password questions answered in a terminal. Left for the Deck: the launchers.
2. [ ] **Game Theme Music pin.** Its install has not run end to end from bootible; it needs the sudo password. The nightly SteamOS VM now runs it end to end with sudo (`deck:decky`). Left for the Deck: Steam loading it in Gaming Mode (item 4).
3. [ ] **Emuchievements pin.** Its install has not run end to end; it needs the sudo password. Checked the same way as item 2 (`deck:decky`). Left for the Deck: Steam loading it in Gaming Mode.
4. [ ] **Decky's "Loaded" line.** The line that clears a plugin's load error has not been seen in a real Deck's log. Capture the log after a plugin fails once and then loads.
5. [ ] **Proton-GE download.** Only the lookup and the "already installed" path have run. A Deck without the newest one is needed, which the reimage gives. The nightly SteamOS VM now checks a fresh download (`deck:proton-ge`).
6. [ ] **A and B for yes and no, in a whole setup script.** Only the prompt code was run. To see from Konsole: the Enter that Steam types for A does not reach the sudo password question that follows. Read on the Deck OLED only; the LCD Deck is assumed the same.
7. [ ] **Desktop Mode wallpaper from the browser page.** The script carrying a wallpaper has not run on a Deck. The nightly SteamOS VM now runs that script and checks the image lands on the Deck (`deck:asks`). Left for the Deck: seeing the desktop show it, unless the VM shows Desktop Mode.
8. [ ] **Fit the Steam keyboard.** Its known cost to see and judge: Steam's own windows draw at 100% size while the desktop is scaled. The nightly SteamOS VM now checks it installs, runs on a display change and comes off again (`deck:keyboard-fit`). Left for the Deck: judging it.

## ROG Ally

9. [ ] **Clean reimage run.** Not covered by the earlier runs:
   - The first window with A pressed, and the Windows permission prompt.
   - The removals taking apps off (they were already gone).
   - Razer's installer, which was finished by hand.
   - Done: the log line that named runstrip.bat. No setup has one, so since 14 Dec 2026 the line says the apps install for your account when the window is done, and `windows-real.yml` (job `ally-setup`) checks the log on a GitHub Windows runner.
10. [x] **A stick written by a build with the media plan.** A Deck stick from such a build ran clean. An Ally stick written on a Mac installed Windows by itself (Gavin, 16 Dec 2026).
11. [ ] **Sign-in install notice.** Seen on a Windows 11 PC. Not seen on a handheld, in a game or in the full-screen Xbox experience.
12. [ ] **A and B for yes and no.** Not pressed on a real Ally. Two things to see: the Ally's own buttons reach the script when Armoury Crate is in its desktop control mode, and the script's window counts as "in front" in Windows Terminal.
13. [x] **Apollo.** The install, the check that finds it afterwards, and Apollo beside Sunshine. Checked on a GitHub Windows runner by `.github/workflows/windows-real.yml`, job `ally-setup` (14 Dec 2026): Apollo installs into its own folder with its own service, Verify finds it, and Sunshine keeps its folder, settings, service and ports. The two run one at a time, not together: Apollo's service will not start while Sunshine's runs ("being used by another process"), Apollo runs on its own and takes the same ports, and Sunshine comes back once Apollo is stopped. Both services start with Windows, so after a restart whichever starts first may win; that is not checked (a runner is not restarted) and is open for a decision. On some runs Apollo's own installer crashes part way. That showed two faults, both fixed: the retry at the next sign-in was not queued when the profile had no RunOnce key, though the log said it was; and Verify called the half-installed Apollo installed. Verify now says it waits for the next sign-in, and the runner plays that sign-in and checks Apollo installs then. Streaming with Apollo is not covered: a runner has no screen to stream.
14. [x] **Announce on port 24474.** Checked by the same job (14 Dec 2026): a listener on the runner heard the setup's announce, and the app's beacon parser took it as this build.
15. [x] **Dolphin and 8BitDo with a separate administrator account.** They unpack into the programs folder of whoever approved the permission prompt. Only matters on a handheld with two accounts. Checked on a GitHub Windows runner by `.github/workflows/windows-real.yml` (13 Dec 2026): it was true, and both apps landed in the approver's profile. Fixed: they now go to the folders of the person signed in, with their Start menu shortcuts.

## Deck and Ally together

16. [ ] **The app with a real controller and by touch.** One run of [the handheld test plan](test-matrix/handheld-test-plan.md) on each. Built since and also unseen on hardware: the on-screen keyboard, the first window filling a handheld's screen, and the apply progress screen.
17. [ ] **Saved passwords unlocked on the phone.** One run with a real phone and a handheld: scan, allow, type the sync passphrase, pick a profile, download, run, and see the script set the Sunshine password and take it out of its file. On staging first, then production. Then delete [plans/phone-unlock-passwords.md](plans/phone-unlock-passwords.md).
18. [x] **Kept downloads.** A real Windows download kept and then used for a second write. Checked on a GitHub Windows runner by the same workflow (13 Dec 2026): 8.44 GB from Microsoft kept, and a second write used it with nothing downloaded and the same SHA-256. It runs weekly.
19. [x] **Windows download speed.** One real run was very slow and Microsoft then refused a link. Measure the transfer the next time Microsoft gives a link. Measured on a GitHub Windows runner (13 Dec 2026): 30.2 MB/s (253 Mbit/s); every run of the workflow records it in its summary. A runner is not a home connection, so this does not explain the slow run on 10 December.

## AYN Thor

Shipped 5 Dec 2026. The capture session comes first; the rest waits on it.

20. [x] **ADB capture session.** Run on a Thor on firmware V1.0.0.492 (18 Dec 2026). The model string, the top screen's size and the button-layout keys match; `registry/devices/ayn-thor.yml` now records what was read. The preview was lifted when item 23 passed.
21. [ ] **Device check page.** Record the real make, model and codename; find the command that reports both screens; extend the redaction list from the dump. The capture reads `dumpsys display` for both screens and shares the page's redaction list (`packages/site/src/redact.ts`), which now also removes user and account names and email addresses; check its output for anything still left in.
22. [x] **Performance and fan modes.** A write over the cable moves the fan (18 Dec 2026), and the PC app now sets both.
23. [x] **The Android app and the PC app's Android setup.** Both passed on a real Thor (18 Dec 2026). The PC app's settings steps, one real app installed over the cable (melonDS, found and downloaded from its release page) and the undo: `npx tsx test/android/adb-emulator.mts --real --app melonds`. The Android app (alpha.5), driven with the controller, installed Obtainium, RetroArch and Discord. The Thor is no longer a preview in the device picker. Not covered: the PC app's own window driving a Thor (the test calls the same code without the window), and how much faster each performance mode runs.
24. [ ] **Dual-screen emulator layouts.** Read on a Thor (firmware V1.0.0.492):
    - [x] **Azahar 2127.1.1.** Landscape Screen Layout set to Single Screen puts the game on the top screen and the touch screen on the bottom (seen with a game running). It is `layout_option = 1` in `config/config.ini` inside the folder the person picks on Azahar's first run. Written over ADB with Azahar stopped, Azahar showed the new value. bootible sets it once that file exists. It also sets `secondary_display_layout = 4` (Opposite Screen, Azahar's default) in case it was changed; that part has not been seen on the device.
    - [x] **WatermelonDS 0.8.1.** Second display already reads "WatermelonDS" (the other choice is "Mirror"). Nothing to set. The owner ran a DS game from a `.7z` file and both screens were right.
    - [ ] **Cemu DualScreen 0.5.2.** The pad-screen choice is in the in-game menu, so it needs a Wii U game. It keeps a readable `Android/data/info.cemu.cemu/files/settings.xml`.
    - [ ] **melonDS, Azahar RF.** Not read.
    - Azahar's on-screen controls switch is in its private storage (shared preference `EmulationMenuSettings_ShowOverlay`, on by default). The build is not debuggable, so ADB cannot set it.

    Background: Each emulator's settings file has to be read from the device first. The capture finds and pulls settings-shaped files from each emulator's `Android/data` folder and the shared RetroArch, ES-DE and PPSSPP folders. Settings kept in an app's private storage cannot be read over ADB without root.
34. [ ] **Auto-rotate and wallpapers.** Read on a Thor (firmware V1.0.0.492, Android 13):
    - [x] **Auto-rotate.** One setting for the whole device, `system/accelerometer_rotation` (it read 1, on). The PC app has an **Auto-rotate screen** choice, Off unless changed. Not yet run on the Thor by the app.
    - [x] **Backgrounds in Cocoon.** Cocoon (the home app for two screens, Beta 3.13) keeps a picture for each screen in a theme: a folder in `/sdcard/Cocoon/themes` holding `theme.json` and `wallpapers/`, where `wallpaper_main` names the top screen's file and `wallpaper_external` the bottom's. Four themes made by hand from a name and two PNG pictures and copied over ADB were listed in Cocoon's theme picker after Cocoon was restarted (it reads the folder only when it starts). The PC app has **Choose top screen background…** and **Choose bottom screen background…** on the Save step and writes a theme called bootible. Run on the Thor by the app's own code (19 Dec 2026) with two JPG pictures: the copy made its own folders, Cocoon listed the theme and showed both pictures, and a second run reported "Already there". After Cocoon is stopped the top screen can be left on the recent-apps view, so the step starts the home app on the top screen itself. Known oddity in Cocoon: a theme with no colours, settings, sounds or music cannot be confirmed in its **Apply theme** box, and while such a theme is the one chosen, **Look & feel › Themes** shows Default for icon overlays and smart folders even though a pick there does take effect. Not tried: a BMP picture and a theme with one picture only. Someone with a look of their own in Cocoon has no use for a theme, and Cocoon hides its themes folder from picture choosers, so the PC app also copies the pictures to `/sdcard/Pictures/wallpapers` as `top` and `bottom` and tells Android's picture index (copied by hand on a Thor, 27 Dec 2026: both files were then listed under `Pictures/wallpapers/`; not yet run by the app's own code on a device). The app on the handheld does not make this copy yet and lists it as needing a PC.
    - [ ] **Android's own wallpaper and lock screen.** Not built. What was read and tried:
        - Android holds one home wallpaper and draws it on both screens (`dumpsys wallpaper` lists display 0 and display 4 under the same wallpaper), and one lock-screen wallpaper. While the device is locked the top screen shows the lock-screen wallpaper and the bottom screen shows the picture set with **Only bottom screen** (seen on the Thor, 19 Dec 2026).
        - `cmd wallpaper` can only dim, so the home or lock picture cannot be set over ADB alone: an app on the device has to do it.
        - AYN's wallpaper picker (`ThemePicker.apk`) has **Only bottom screen**. Its code copies the picture to `/data/user_de/0/com.android.systemui/secondary_wallpaper_ori` through AYN's root command service (`PServerBinder`), sets the property `persist.top_bottom_same_wallpaper`, and sends the broadcast `com.set.secondary.display.wallpaper.action`, which SystemUI receives. ADB is refused that service (`service call` answers that it does not exist).
        - Opening the picker's preview on a picture over ADB (`android.service.wallpaper.CROP_AND_SET_WALLPAPER` to `com.android.wallpaper/.picker.StandalonePreviewActivity`) and tapping its choices set the home, lock and bottom-screen pictures. The choices move: three before any wallpaper has been set, four after, and `uiautomator` does not see them, so taps sent by position are not dependable. With Cocoon as the home app its own backgrounds cover Android's on both home screens; the lock screen still shows Android's.
        - The picker keeps a tall centre slice of the picture. A 1920x1080 picture centred on a 1920x3414 canvas shows whole on the top screen, and a 1240x1240 one on a 1240x2204 canvas fills the bottom.
    - [x] **Obtainium's list.** Run on the Thor with Obtainium 1.7.5 (19 Dec 2026). bootible opens an `obtainium://apps/` link holding the chosen apps it can follow and the person's own GitHub or GitLab links; Obtainium shows **Import apps** with **Continue**, and adds them. It matched six apps bootible had installed by package and did not offer to install them again, found PokeDaisy's APK from its GitLab releases, and listed a pasted link as Not installed. A link sent before Obtainium's first-run screens were answered was imported once they were gone. A second run with the same list sends nothing (a mark in `/sdcard/.bootible/obtainium`). Still open:
        - Obtainium offers an update for an app whose own version name differs from its release tag: Azahar (2127.1.1-vanilla, tag 2127.1.1), Cocoon (3.13, tag beta-3.13) and Peanuts Native (0.2.2.1, tag v0.2.2.1-1). Turning its version detection off for those apps did not change that.
        - GitLab has no beta mark, so Obtainium follows PokeDaisy's newest release, beta or not.
        - The mark is written when the list is opened, so a person who taps **Cancel** is not asked again until the list changes.
        - Not tried: the choices in the PC app's own window, and apps from F-Droid or a maker's own page, which are left out of the list.
        - Not tried: Eden. Its releases are on its own Forgejo site (`git.eden-emu.dev/eden-emu/eden`), so bootible hands Obtainium that address with the source named as `Codeberg` (Obtainium's name for any Forgejo site, read from its source) and the file filter `standard\.apk$`. The site answered with v0.2.1 and four Android files when asked directly; Obtainium itself has not been given the entry.
35. [ ] **ES-DE with EmuDeck's own emulator builds.** Not tried: it needs EmuDeck and ES-DE set up on the Thor.
    - EmuDeck for Android (0.995) installs RetroArch, Dolphin and Cemu as its own builds, under the packages `emudeck.retroarch`, `emudeck.dolphinemu.dolphinemu` and `emudeck.cemu.cemu` (read from its APK). ES-DE 3.5.0-65 looks for the ordinary packages only (read from the rules file in its APK), so it cannot start them.
    - ES-DE reads `custom_systems/es_find_rules.xml` in its own folder before its own rules, and an emulator named there replaces the shipped entry whole (read from `FindRules::loadFindRules` in ES-DE's source). bootible writes that file when both apps are chosen, naming EmuDeck's build first and then the packages ES-DE shipped with.
    - Only a build the device says it has is written. The activity names are the ones ES-DE starts in the ordinary builds; bootible asks the device for each (`cmd package resolve-activity`, which answered correctly for RetroArch and Cemu on the Thor) and leaves out any that is not there.
    - To check on the device: that a game starts in each EmuDeck build from ES-DE, and that RetroArch finds its cores and settings. ES-DE's RetroArch commands build those paths from the package name, and EmuDeck keeps its settings elsewhere.
36. [ ] **Play Store apps of your own.** Not tried on a device or in the PC app's own window.
    - On the setup screen the person types app names or pastes Play Store links, one per line, and presses **Find apps**. bootible asks the Play Store's public pages (the app's page for a link or a package, the search page for a name) and lists the app it matched with its package, so a wrong match can be seen and removed. The list is saved with the profile.
    - Each app gets the same **Install** button the listed Play Store apps have at the end of setup, which opens its Play Store page on the device. bootible cannot install from the Play Store itself.
    - Checked: the box, the lookup and the list in a browser against a stand-in for the Play Store, and the pages' shapes against the live Play Store (20 December 2026). A name is matched to the first app the search gives, which may not be the one meant.
    - To check on the device: that **Install** opens the right page for one of these apps, and that the tick appears once it is installed.

## Mac

25. [x] **Deck sticks written on a Mac.** The reimage stick was written and read back with no errors, and a Deck booted it into SteamOS recovery. The setup-only stick was written and passes Apple's exFAT check (16 Dec 2026). SteamOS was not reinstalled from the Mac's stick.
26. [x] **The Windows installer written on a Mac.** It was written and read back with no errors, and the Ally installed Windows from it by itself (Gavin, 16 Dec 2026). Verify was not run on that install. The factory-image kit written on the Mac also ran on an Ally, and Verify over SSH from the Mac passed 89 checks and failed one, which is fixed (pull request 187).
27. [ ] **Signing and notarisation.** Built and notarised in CI, which also checks a copy marked as downloaded with Apple's `syspolicy_check`. On a real Mac, open the signed build: macOS should ask once whether to open an app downloaded from the Internet, saying Apple checked it for malicious software, and then open it (session 1).

## Phone and accounts

28. [ ] **The account page on production, signed in.** Nothing on production has been used with a real account. The password and any emailed link are typed and opened by the person, not by an agent.
29. [ ] **A passkey on production.** Staging has its own passkey name, so one made there is not offered on production. Add one from a phone.
30. [ ] **The device check endpoint on production.** Live since 13 Dec 2026 and not tried: open the device check page on a handheld and use **Add to the registry**.
31. [ ] **The app's Account screen in a window.** Open **Manage account** from the account menu in a staging build. It has only run in tests and CI.

## By ear

32. [ ] **Narrator.** One listen-through of the app.
33. [ ] **NVDA.** The five places where the test's speech log has less than the screen shows; `test/sr/README.md` lists them. Now run with NVDA on a GitHub Windows runner on every app pull request (13 Dec 2026). Three were the test's log missing speech that comes late, and are gone. Two remain for a person to listen to: the "USB ready" title is cut short, and the "Build USB" tab panel is read in full.
