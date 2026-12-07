---
description: The settings AYN Thor setup videos actually apply, read from full transcripts, by app, with what each presenter chose and where they disagree
tags: [bootible, v2, research, android, ayn-thor, dual-screen, emulator-settings, thor-settings, frontends, transcripts]
audience: { human: 50, agent: 50 }
purpose: { research: 80, reference: 20 }
---

# AYN Thor: what the setup videos set

Companion to [research-ayn-thor-setup.md](research-ayn-thor-setup.md), which lists the apps and guides. This document records the values presenters set by hand, taken from full video transcripts read on 5 Dec 2026.

**How far to trust it.** Transcripts are YouTube's auto-generated captions, so app names are garbled and were normalised by the reader (for example "Optanium" is Obtainium, "SIMU" is Cemu). Menu wording is what was spoken, not what is on screen. Anything shown but not said (URLs, version numbers, file names) is missing. Timestamps are approximate.

## Videos read

| Short name | Video | Date | Length |
|---|---|---|---|
| RGC | Retro Game Corps, [AYN Thor Starter Guide](https://www.youtube.com/watch?v=lNfo6MkyPpk) | 3 Apr 2026 | 1h57 |
| RGC-DS | Retro Game Corps, [Dual Screen Handheld Starter Guide](https://www.youtube.com/watch?v=SQ5xUqXgON8) | 27 Oct 2025 | 35m |
| Joey | Joey's Retro Handhelds, [AYN Thor Starter Setup Guide](https://www.youtube.com/watch?v=2CNsN7CTI8M) | Oct 2025 | 1h16 |
| Joey-ESDE | Joey's Retro Handhelds, [ES-DE Android Setup Guide](https://www.youtube.com/watch?v=xYlUcJiCuJU) | Jan 2026 | 23m |
| RetroPup | RetroPup, [Ultimate AYN Thor & iiSU Beginner Setup Guide](https://www.youtube.com/watch?v=edYmcRc1CW8) | Feb 2026 | 2h29 |
| OTGamer | OTGamer, [AYN Thor Setup Guide](https://www.youtube.com/watch?v=ZTdfrsib20g) | Dec 2025 | 12m |
| RePlay | RePlayGaming, [25 AYN Thor Settings You NEED To Change](https://www.youtube.com/watch?v=W1plBkcvYzo) | 18 Jul 2026 | 16m |
| Fold | FoldGaming, [AYN Thor Best Performance Settings](https://www.youtube.com/watch?v=jIqjsVBiPIU) | 10 Jul 2026 | 3m |

Fifteen more were read in full and are cited by channel name below: Chet Singh ([Fastest Setup Guide](https://www.youtube.com/watch?v=frcrnRFwSnc), Jul 2026), Graves ([Best Emulators](https://www.youtube.com/watch?v=UuScoDYe_YY)), TechCravers ([Jan 2026](https://www.youtube.com/watch?v=6o1Jxu1ied0) and [Oct 2025](https://www.youtube.com/watch?v=dyLszXU0inc)), EZ167 ([Jan 2026](https://www.youtube.com/watch?v=M4sUclC-f3A)), Disco Disco Gaming ([melonDS, Nov 2025](https://www.youtube.com/watch?v=zQUr89ccVEI)), DNA Mobile Gaming ([Sep 2026](https://www.youtube.com/watch?v=8tZG6MWzGFU)), CD's Retro Corner ([DroidDeck, Nov 2026](https://www.youtube.com/watch?v=4NCcpPDlaLw)), Lulvelic ([5 apps, Aug 2026](https://www.youtube.com/watch?v=W05TnOuAfFE)), RetroBreak ([Jul 2026](https://www.youtube.com/watch?v=sG9k1QuS3nw)), ChipsActually ([frontends, Aug 2026](https://www.youtube.com/watch?v=aMH0187kCLI)), and four more from RetroPup ([Cocoon 3.0](https://www.youtube.com/watch?v=GkX3h808j30), [frontends](https://www.youtube.com/watch?v=AqAjUAOTP-I), [Steam games](https://www.youtube.com/watch?v=Dhp1AzGwi7A), [RetroArch](https://www.youtube.com/watch?v=_a1_6G2h8WY)).

**None of the 23 videos mentions ADB, wireless debugging, Shizuku, root or "Run Script as Root". None states a firmware version.** Developer options appears only for animation scales and screen recording. The one privileged step shown is Android's "Allow restricted settings" for Cocoon.

## Answers to the open questions

- **PS2 is NetherSX2 everywhere.** RGC, Joey, RetroPup, Chet Singh and Graves all use it. ARMSX2 is in the Obtainium pack and never used. Three builds are in play: "patch" (RGC, the pack's current default), "Classic" (RetroPup), and a "Turnip" build that bundles its own GPU driver, which Graves recommends for new setups.
- **DS has four names in use, and no transcript says which are the same thing.**
  - The pack's dual-screen melonDS build, called MelonDualDS or "Melon Dual DS": RGC, Chet Singh, Disco Disco, and unnamed in Joey and RetroPup. OpenGL only.
  - SapphireRhodonite's melonDS Android fork, version 0.5.0: TechCravers.
  - melonDS Nightly: Graves and EZ167.
  - WatermelonDS 0.7.0 or later: DNA Mobile Gaming, the newest guide (Sep 2026). It has a Vulkan renderer and takes a custom Turnip driver.
- **Cocoon is the frontend most presenters land on** (RGC, RetroBreak, ChipsActually, Chet Singh). RetroPup preferred ES-DE in January 2026 and made a Cocoon 3.0 deep dive in July.
- **The pack now has a ready-made dual-screen file.** In October 2025 the dual-screen builds had to be added one at a time; by April 2026 one import does it. RGC counted 48 entries, RetroPup 40.
- **GPU driver advice moves every few months.** Mr. Purple T22 (Jan 2026), T23 (Apr), T28 (Jul), then StevenMXZ's builds and "Turnip 26.3" (Sep). Any pinned version in bootible would be stale within a quarter.
- **Underclocking tools are also moving.** ClusterTune is recommended in two videos; RetroBreak had already replaced it with an app called Pulse, which targets a frame rate automatically.

## First boot and Android settings

These are ordinary Android settings unless marked.

| Setting | Value | Who |
|---|---|---|
| Setup wizard: launcher | AOSP, not the Thor launcher | RGC, Joey |
| Setup wizard: navigation | Gesture (RGC), three-button (Joey) | |
| System update | Settings > System > "Thor OTA" (RGC) or "Odin FOTA" (Joey) | |
| Display > Screen timeout | 30 minutes | RGC, Joey |
| Security > Screen lock | None | RGC |
| Notifications > Do Not Disturb | On | RGC |
| Apps > Default apps > Home app | The chosen frontend | all |
| Developer options: window, transition and animator scales | 0.5x each | RePlay, Fold |
| Gestures > System navigation > gesture settings | Hide the white swipe bar | RetroPup |
| SD card | exFAT, portable storage | Joey |

Developer options is reached by tapping Build number, found under System (Fold) or "About handheld console" (RePlay).

## AYN's own settings

Where these live, and what people pick. How to set them from a PC is unknown until a Thor is read.

**Settings > Thor Settings**

| Setting | Options | What people pick |
|---|---|---|
| Controller style | Standard (Nintendo layout, A confirms) or Xbox | RGC: Xbox, because streaming expects it. Joey: Standard. Xbox style swaps ABXY in Eden and Cemu auto-mapping and in Cocoon's prompts. |
| L2/R2 mode | "Both" (analog and digital) and others | Leave on Both |
| Charging limit | 80% | RePlay: on. RGC: off. |
| Charge rate limit | Several | RePlay: 9V 2A |
| Charging separation (bypass) | On or off | RePlay: on. Joey: only when docked. |
| OLED ultra black mode | On or off | RePlay: on |
| OLED screen protection | On or off | Leave on |
| Rumble strength | Levels | RGC: lowest |
| Equalizer | Presets | RGC: on |
| Video output mode | Adaptive, up to 4K60 | Default |
| Turn off handheld screen when docked | On or off | RePlay: on |
| Enable virtual mouse | On or off | RePlay: hold L3+R3 for 3 seconds |
| Back key mapping, joystick calibration, register Google services | | Defaults |

**Quick settings pull-down**

| Setting | Options | What people pick |
|---|---|---|
| Performance | Standard, Performance, High Performance | Standard for most. Performance for PS2. High for Switch, PC and Cemu shader compilation. |
| Fan | Quiet, Smart, Sport | Smart. Its curve is editable. |
| Smooth display | 60 or 120 Hz | Joey: 120. RePlay: 60 for battery. At 120 the bottom screen stays at 60 and may tear. |
| Floating icon | On, off, transparency | Off or fully transparent |
| Stick LEDs | Colour, brightness | Preference |

**AYN button menu (bottom screen)**

- Display mode: both screens, top only, bottom only.
- Brightness and volume per screen.
- Focus lock ("Autolock"): auto, top or bottom. Joey and RePlay set it to top so that touching the bottom screen does not take controller input away from the game.
- Clean memory, which closes every app.
- Direct power supply. Toggling it mid-game crashes the game.

**Per-app profiles.** The floating icon saves controller style, performance mode and fan mode per app (Joey). Examples given: RetroArch on the Nintendo layout with Smart fan, Artemis on the Xbox layout.

**Per-app screen.** Long-press an app > Screen launch > Auto, Top screen or Bottom screen.

## Folders

Two layouts are in use.

| | RGC and RetroPup | Joey |
|---|---|---|
| ROM folders | ES-DE names, lower case, from Retro Game Corps' `ROMs.zip` template: `gb`, `gba`, `nds`, `n3ds`, `gc`, `wii`, `wiiu`, `psx`, `ps2`, `psp`, `switch` | Upper case: `GB`, `GBA`, `NDS`, `PSX`, `PS2` |
| BIOS | `ROMs/bios`, flat, Dreamcast in `bios/dc` (RGC). A separate `BIOS` folder with a subfolder per system (RetroPup). | `ROMs/BIOS` with subfolders, and copied into RetroArch's own `system` folder |
| Emulator data | Next to the ROMs | Named folders on the SD card (`MelonDS`, `Azahar`, `PPSSPP`, `Vita3K`, `M64Plus`) |
| Where | SD card (RGC), internal (RetroPup) | SD card |

ES-DE requires its folder names exactly and in lower case. Formats: CHD for disc systems, RVZ for Dolphin, `.wua` for Wii U, decrypted `.cci` for 3DS, NSP for Eden.

## Emulators

### melonDS dual-screen build

| Setting | Value |
|---|---|
| Video > Renderer | OpenGL (default is Software). No Vulkan on this build. |
| Internal resolution | 4x (RGC), 5x (RetroPup) |
| Dual screen preset | "Internal top, external bottom" |
| Keep DS aspect ratio | On |
| Vertical alignment | Centre (RGC) |
| Soft input behaviour | Always invisible |
| ROM directory | The `nds` folder |
| Keys | Fast forward R2, quick save R3, quick load L3 (RGC); microphone L2, swap screens L3 (Joey, RetroPup) |

- Existing key bindings stack, so clear them before rebinding (RetroPup).
- The older method, a hand-made custom layout, is no longer needed. A custom layout on the bottom screen breaks touch.
- On the Thor the top screen is "internal". On the Ayaneo Pocket DS it is the other way round.

### Azahar

| Setting | Value |
|---|---|
| User folder and applications folder | The `n3ds` folder (RGC), or a separate `Azahar` folder (Joey, RetroPup) |
| Graphics API | Vulkan |
| Async shader compilation | On |
| Internal resolution | 4x |
| Disable right eye render | On; turn off if a game flickers |
| Landscape screen layout | Single screen |
| Secondary display screen layout | Bottom screen |
| Gamepad | Auto-map (RGC). Do not bind the D-pad axis on the Thor, only the buttons (RetroPup). |
| Hotkeys | Enable Select; with it Start closes, R1 saves, L1 loads, R2 turbo (RGC) |
| Controller overlay | Off, from the in-game overlay options |

The 2025 video also turned V-Sync off under Debug; the 2026 one does not.

### Cemu dual-screen build

| Setting | Value |
|---|---|
| General > game path | The `wiiu` folder |
| Input | Overlay off. Controller 1 as Wii U GamePad, "set up all inputs", then fix ABXY if the Thor is in Xbox style. |
| Graphics packs | Download, then set per game |
| In game | Swipe from the left: "Show pad" and "External pad screen" |
| Async shaders | On (RetroPup) |
| GPU driver | Only if a game glitches: Graphics > custom drivers, load a Turnip zip |

Still early and buggy by every account. Games must be `.wua`.

### NetherSX2

| Setting | RGC | Joey | RetroPup |
|---|---|---|---|
| Renderer | OpenGL | Vulkan, OpenGL per game | Vulkan |
| Upscale | 2.5x | 3x | 2.5x |
| Widescreen patches | On | On | On |
| No-interlacing patches | On | | On |
| Memory card | | Folder type in slot 1 | Folder type in slot 1 |
| Touch controls | Hidden with a controller | None | None |
| Fast forward | Select+R2 | L3+R2 | Select+R2 |

### Dolphin

| Setting | RGC | Joey | RetroPup |
|---|---|---|---|
| Backend | OpenGL, Vulkan per game | Vulkan, OpenGL per game | Vulkan, then OpenGL after a Vulkan error |
| Compile shaders before starting | On | On | On |
| Internal resolution | 3x | 1080p | 3x |
| Widescreen hack | Off | | On |

GameCube pad in all three: Z on R1, both trigger functions on L2 and R2. Overlay controls are turned off in game.

### DuckStation

- Internal resolution 3x (RGC) or 5x (Joey, RetroPup). BIOS PSXONPSP660 (Joey, RetroPup).
- Widescreen rendering and geometry correction on (RGC, RetroPup).
- Touchscreen controller hidden. Auto-mapping gets the face buttons wrong on the Nintendo layout, so bind by hand (Joey, RetroPup).
- Launching multi-disc M3U games from a frontend fails (Joey-ESDE).

### PPSSPP

- Vulkan, rendering resolution 4x, on-screen controls off, games in the `psp` folder.
- Save and load state on Select+R1 and Select+L1, exit on Select+Start (RGC).

### Eden

- Keys and firmware from the BIOS folder; versions must match.
- GPU driver manager > Fetch > Mr. Purple Turnip T23, the one Eden recommends. RetroPup uses T24. Not every game is better on Turnip.
- Docked mode: on (RGC), off for performance (RetroPup).
- Auto-map the controller, then fix ABXY if the Thor is in Xbox style.

### RetroArch

| Setting | Value |
|---|---|
| Drivers > Menu | xmb, then restart |
| Video output | Vulkan (RGC) |
| Hotkey enable | Select (RGC, RetroPup), L3 (Joey) |
| Hotkeys | Menu X, quit Start, fast forward R2, save R1, load L1 |
| Input > Menu Controls | Swap OK and Cancel so A confirms (Joey, RetroPup) |
| Input > Polling Behavior | Early. Without it N64 controls are dead when launched from a frontend (Joey). |
| Confirm quit | Off |
| On-screen overlay | Off |
| Directory > System/BIOS | The BIOS folder |
| Save | Configuration File > Save Current Configuration, every time |

Cores chosen by two or more presenters: FinalBurn Neo, Gambatte, mGBA, Snes9x, Mupen64Plus-Next GLES3, Flycast, Genesis Plus GX, Beetle Saturn. DS and 3DS cores are skipped because they cannot use two screens. Always quit with the hotkey, never the Home button, or saves can be lost.

### Others

- **Vita3K:** firmware and fonts downloaded from inside the app; overlay off; face-button mapping is wrong on the Thor's controller (Joey).
- **M64Plus FZ:** from the Play Store; data moved to the SD card; video profile GLideN64 Medium (Joey).
- **GPU drivers:** Turnip zips from GitHub, downloaded in Chrome and loaded inside each emulator, left zipped.
- **WatermelonDS (DNA):** renderer Vulkan, then Vulkan driver > import custom driver; 4x to 5x; saves moved out of the ROM folder; a custom layout that removes the on-screen buttons from the bottom screen.
- **Citra MMJ (TechCravers):** no auto-map, bind by hand; 3x or 4x; "New 3DS mode" on; dual screen is automatic.
- **Cemu needs a keys file** placed in its folder or games do not list (EZ167, DNA). Its controller choice and V-Sync sometimes fail to save (DNA).
- **Azahar per game:** turning off the hardware shader removes stutter in some games and breaks colours in others (Graves).

### PC games

| | GameHub Lite (RetroPup, Jan 2026) | GameNative |
|---|---|---|
| Sign-in | Steam, by QR code from a phone | Steam, Epic, GOG or Amazon |
| Per-game settings | 720p (1080p warped), Proton 10, newest Turnip, DirectX 11 | Edit container; driver list threw errors, defaults kept |
| Result on one indie game | Mid-50s fps | 30 to 40 fps |
| Later opinion | | RetroBreak (Jul 2026) calls it the best PC option |

- Thor on Smart fan and High Performance for PC games.
- Both needed a tap on the screen before the controller responded.
- Each app keeps its own copy of installed games.
- EmuReady Lite lists community-tested settings per game and device.
- RetroPup doubts the 8 GB models have enough memory for PC games.
- **DroidDeck with Battle.net (CD's Retro Corner):** install to the root of C:, leave "start without Steam" unticked so the controller can be remapped, triple buffering off, DirectX 11, 1080p at low settings for 30 to 35 fps on a 16 GB Thor.

### Streaming

- Artemis on the Thor with Apollo or Vibepollo on the PC, paired by PIN. Vibepollo can turn the PC's monitors off and use a virtual display (Chet Singh).
- RetroPup says Moonlight is no longer actively developed.

## Thor utilities

What each does, from Lulvelic and RetroBreak. None of the videos says how they get their access.

| Tool | What it does |
|---|---|
| Thor Volume Link (`pth2000/ThorVolumeLink`) | Links the two screens' volume, or sets each by tapping the screen. By default the bottom screen's volume only moves once the top is at its limit. |
| Thor Wayfinder | Hold Back for two seconds to swap the screens; double-press Back as a fallback when a screen stops responding |
| JamesDSP / ThorTune (`androosio/thortune`) | Speaker equaliser for the weak stock sound |
| ClusterTune | CPU underclock profiles (stock, small, medium, large) with a quick-settings tile |
| Pulse | Underclock with an auto-tune that holds a target frame rate |
| Odin Tools | Display saturation (RetroBreak sets 0.8), set to start at boot |
| Mimir (`ItsRetroPup/Mimir`) | ROM library tools: converts Switch XCI to NSP, makes Vita shortcuts for frontends, compresses 3DS files |
| Pocket DS Magnifier | Mirrors and zooms part of the main screen on the second screen |
| PixelGuide | Walkthroughs on the bottom screen |
| Syncthing | Syncs saves, ROMs and recordings to a PC or NAS |
| EmuDroid, KidMU | A setup helper and a paid frontend from the presenter of the DNA video, who develops both |

## Frontends

### Cocoon (RGC)

- First run: skip default launcher, allow play-time tracking, data folder `cocoon` on the SD card, "smart folders", all-files access, ROM folder.
- Accounts: SteamGridDB API key, ScreenScraper login, RetroAchievements login and API key.
- Library: change Arcade to MAME 2003-Plus and GBA to mGBA.
- Scraping 467 games took an hour or more.
- Themes come from the built-in store. Applying one resets the hero style.
- Steam games exported from GameNative need a file renamed to show in Cocoon, and then only open GameNative. Half working.

Cocoon 3.0's wizard (RetroPup, Jul 2026) asks in order: default launcher, swap main display, usage access for play time, data folder, accent and theme, smart folders or simple mode, scraper logins, platform download, file permission, ROM folder.

- **Notification access is blocked as a restricted setting.** The fix is Android Settings > Apps > Cocoon > three-dot menu > "Allow restricted settings". This is the kind of step bootible might be able to do for the user.
- "Display over other apps" is needed for its on-screen keyboard and trackpad.
- It can import ES-DE's scraped media and export its own to ES-DE.
- It does not rescan the library on boot.

### ES-DE with the companion and Mjolnir (Joey-ESDE)

- ES-DE is paid, through Patreon.
- Data folder named exactly `ES-DE`, ROM folder exactly `ROMs`; let ES-DE create the system folders.
- Input device settings > touch overlay off.
- Custom `es_find_rules.xml` and `es_systems.xml` go in `ES-DE/custom_systems`.
- Other settings > Alternative emulators: Dolphin, PPSSPP, DuckStation and melonDS set to their standalone entries. PS2 uses the "AetherSX2" entry.
- Companion: grant storage, pick `ES-DE/scripts` and `ES-DE/downloaded_media`, then in ES-DE turn on "custom event scripts" and "browsing custom events".
- Mjolnir: basic home setup, top screen ES-DE, bottom screen Companion, then set Mjolnir as the default home.

### iiSU (RetroPup)

- Alpha 0.0.5 from GitHub. Turn on "DS mode" so the launcher sits on the bottom screen.
- Generate hashes once per system. Set the emulator per system; several defaults need changing to standalone apps.
- Scrapers: IGDB built in, ScreenScraper, SteamGridDB, TheGamesDB.

### Others

- **Console Launcher:** use the 2.0 beta from GitHub. The Play Store version is older and lists Android apps only (RetroPup). Systems it misses are added under Front end > missing players (TechCravers).
- **Beacon:** paid, Play Store, top screen only.
- **Daijisho (Joey):** per-platform players must be matched to installed cores by hand; PS2 uses the "AetherSX2" entry. ChipsActually says it has not been updated in a while.
- **Beacon on top, Lynx Launcher on the bottom, Mjolnir joining them (OTGamer).** Mjolnir needs notification access and its accessibility service.
- **Obtainium:** paste a GitHub personal access token into its settings to avoid GitHub's rate limit when importing a pack (RetroPup).

## What this means for bootible

Reasoning from the above, not tested.

- **Likely settable over adb as plain Android settings:** screen timeout, screen lock, Do Not Disturb, default home app, animation scales, gesture bar.
- **AYN's own, unknown until a Thor is read:** controller style, L2/R2 mode, performance, fan, refresh rate, charging limit and separation, OLED options, focus lock, per-app screen, per-app profiles.
- **Inside each emulator, by hand or by pushing a config file:** everything in the emulator tables. Whether a config can be pushed depends on whether adb can write to each app's data folder on the Thor.
- **Never automatable:** accounts and API keys (SteamGridDB, ScreenScraper, RetroAchievements, Steam, Patreon), BIOS, keys and firmware.
- **A real choice for the user, with consequences:** controller style. It decides whether auto-mapping works in Eden, Cemu and DuckStation.
- **Folder layout should follow ES-DE's names.** Most presenters use them, and ES-DE requires them. Folder names still vary (`n3ds` or `3ds`, `nds` or `ds`), so bootible creating the tree would remove a real source of confusion.
- **Do not pin GPU driver versions or a DS emulator build.** Both changed several times in 2026. Offer the current pack's choice and link the guide.
- **Permissions worth testing over adb on the Thor:** usage access, all-files access, notification access, display over other apps, the default home role, and "Allow restricted settings". Every frontend asks for some of these, and each is a tap-through bootible could save.
- **The 60 or 120 Hz choice matters for DS and 3DS.** At 120 the bottom screen tears and lags, so a DS-focused profile should set 60.
