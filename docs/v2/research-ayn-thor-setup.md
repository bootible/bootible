---
description: What AYN Thor owners install and configure in 2026, from setup videos, written guides and tool repos, with one recommended guide per topic for settings bootible cannot apply itself
tags: [bootible, v2, research, android, ayn-thor, dual-screen, setup-guides, emulators, frontends, utilities, obtainium]
audience: { human: 55, agent: 45 }
purpose: { research: 90, findings: 10 }
---

# AYN Thor: apps and setup guides

Follow-up to [research-ayn-thor.md](research-ayn-thor.md). That document covers the device and bootible's Android target. This one covers what people put on a Thor, what they change by hand, and which guide to send a user to when bootible cannot apply a setting.

*Research date: 5 Dec 2026, web only, by three research agents. No Thor was read.*

## How far to trust this

- **This document was written before any transcript was read.** Its video findings come from titles, chapter lists, descriptions and comments. Twenty-three transcripts were read afterwards; the values presenters set, and the answers to the two conflicts below, are in [research-ayn-thor-video-settings.md](research-ayn-thor-video-settings.md).
- **Setting values here** come from two written guides read in full: [Retro Game Corps](https://retrogamecorps.com/2025/10/27/dual-screen-android-handheld-guide/) and [Joey's Retro Handhelds](https://www.joeysretrohandhelds.com/guides/ayn-thor-setup-guide/).
- **Reddit was not reachable**, so r/AynThor and r/OdinHandheld were not read.
- **Package names** are listed only where a page stated them. None has been checked against an APK.
- Items marked *(snippet)* were seen only in a search result summary.

## What people install

Counts are the number of the 24 video pages read on which the app appears in the title, chapters or description.

| App | Role | Where it comes from | Videos |
|---|---|---|---|
| melonDS dual-screen build | DS | GitHub, Obtainium pack | 12 |
| Cemu dual-screen fork | Wii U | GitHub, Obtainium pack | 10 |
| Azahar | 3DS | GitHub, Obtainium pack | 9 |
| Obtainium | Installs and updates the rest | GitHub (ImranR98) | 6 |
| Cocoon | Dual-screen frontend | GitHub (inssekt/CocoonFE), Ko-fi early access | 6 |
| ES-DE with Second Screen Companion | Frontend | es-de.org; companion on GitHub (RobZombie9043) | 6 |
| Eden | Switch | not stated | 5 |
| Dolphin | GameCube, Wii | not stated | 5 |
| NetherSX2 | PS2 | not stated | 5 |
| RetroArch (stable APK, not Play) | Retro cores | not stated | 5 |
| Turnip GPU drivers | Fix glitches in Cemu and PS2 | StevenMXZ Adreno-Tools-Drivers, "purple-turnip" | 5 |
| DuckStation | PS1 | not stated | 4 |
| PPSSPP | PSP | not stated | 4 |
| iiSU | Frontend, alpha | GitHub (iisu-network/iiSU), Ko-fi | 4 |
| Console Launcher | Frontend | Play; dual-screen beta on GitHub | 3 |
| Daijisho | Frontend | GitHub | 3 |
| GameNative | Steam and PC games | GitHub | 2 |
| Mjolnir | Home button routing | GitHub (blacksheepmvp) | 2 |
| Citra MMJ | 3DS, older choice | GitHub | 2 |
| Beacon | Single-screen frontend | Play | 2 |
| Vita3K | PS Vita | GitHub | 2 |

The most-watched source by a wide margin is Retro Game Corps' [AYN Thor Starter Guide](https://www.youtube.com/watch?v=lNfo6MkyPpk) (3 Apr 2026, about 1.2M views, about two hours). Its description says it uses free apps only, with Cocoon as the launcher *(snippet)*.

### What has changed since the earlier research

- **The dual-screen melonDS build has moved.** A top comment on the Retro Game Corps video says it is now called WatermelonDS and melonDualDS is no longer recommended. The RJNY Obtainium pack lists WatermelonDS. A search result says official melonDS added dual-screen in 2.0.0 *(snippet)*, while the Retro Game Corps written guide still recommends a fork. Unresolved.
- **PS2: the videos say NetherSX2, the written guides say ARMSX2.** Every video that covers PS2 uses NetherSX2, the newest in July 2026. Our earlier research and Joey's written guide name ARMSX2. Unresolved.
- **Azahar has replaced Citra MMJ** in all but two videos, the later of them from January 2026.
- **Cocoon is now the usual frontend.** One creator calls it the most popular on the Thor.
- **The Obtainium pack drifts.** Commenters say the pack's contents changed after the big guides were filmed, and that Obtainium stopped updating some emulators. The pack itself warns that some variants share an app ID and can conflict (Cemu and its dual-screen fork, NetherSX2 variants, Vita3K and Vita3K Plus).
- **Cemu's in-game menu gesture changed** to a swipe up from the bottom, per a pinned comment.

### "Peanuts"

Most likely **Peanuts Native** ([igawa6/peanuts-native](https://github.com/igawa6/peanuts-native)). It converts Nintendo Switch 1 games to run natively on Android instead of emulating them, and was built and tested on the Thor. Not confirmed with Gavin.

- First covered in November 2026; release 0.1.11 lists 153 games.
- Needs Android 13 or later, a Snapdragon GPU with Vulkan 1.3, and 12 GB of RAM or more. That rules out the base Thor and the Lite, which have 8 GB.
- The user supplies their own keys, firmware and game dumps.
- GitHub releases only. The only permission it mentions is all-files access.
- The repo shows two different licences (MIT and GPL-3.0-or-later).
- Package name `dev.nxnative.android.peanuts` is from an APK mirror's URL only *(snippet)*.
- The same author makes **Eden Duo**, a dual-screen fork of Eden that shows maps and party status on the bottom screen. Peanuts Native reuses its companion format.

### Thor-specific tools

| Tool | What it does | Source | Package | Access it needs |
|---|---|---|---|---|
| [Mjolnir](https://github.com/blacksheepmvp/mjolnir) | Sends the Home button to the top screen, bottom screen or both; dual-screen home | GitHub, Obtainium | `xyz.blacksheep.mjolnir` | Notification and accessibility for advanced mode |
| [ClusterTune](https://github.com/AurelioB/ClusterTune) | CPU and GPU frequency limits, per-app profiles | GitHub | `com.aure.clustertune` | AYN's built-in service first, else root; overlay and notification |
| [Wayfinder](https://github.com/Thor-Wayfinder/thor-wayfinder) | Moves apps between screens, per-game controls | GitHub | `app.wayfinder` | Accessibility, a custom keyboard, AYN's built-in service; no root |
| [Loki](https://github.com/Prof-Mags/Thor-Launcher) | All-in-one Thor launcher | GitHub | not stated | Home role, accessibility, notification, modify system settings |
| [Heimdall](https://github.com/mastercook777/Heimdall-AYN-Thor-Assistant) | Bottom-screen assistant: macros, maps, guides (alpha) | GitHub | `com.mastercook777.heimdall` | Accessibility; Shizuku for some controller features |
| [Konsoru](https://retrohandhelds.gg/konsoru-the-thor-focused-launcher-drops-v0-6-0/) | Thor-focused frontend (beta) | GitHub | not stated | not stated |
| [OdinTools](https://github.com/langerhans/OdinTools) | Quick tiles and per-app overrides for controller, performance and fan modes | GitHub | not stated | Not documented; Thor support not stated |
| CHDroid | Converts disc images to CHD on the device | Play, GitHub | `it.ottaviomiele.chd` | not stated |
| Jump | Ryan Retro's frontend, $3 through Patreon | Patreon APK | `com.ryanretro.jump` | not stated |

Named in one video's credits with no explanation of what they do: Thor Volume, JamesDSP/ThorTune and Mimir ([Lulvelic, 25 Aug 2026](https://www.youtube.com/watch?v=W05TnOuAfFE)). A commenter there says a firmware update fixed the audio problem JamesDSP addressed.

Also seen once: Lynx Launcher (bottom-screen launcher, reported to conflict with Cocoon), DS Magnify, VibePollo (PC streaming), Kid Emu, ZArchiver, Silk (Cocoon themes), X360 Mobile. From the written guides and not in our earlier research: Bifrost (LED control), Pixel Guide, DS Keyboard (`com.dualscreen.keyboard`).

**No tool's documentation asks the user to run `pm grant`, `appops` or `settings put`.** On this evidence bootible should not pre-grant anything.

## A finding for the capture session: AYN's built-in service

The Thor has it: `service list` shows `PServerBinder`. ClusterTune says it first tries "PServer", a service built into AYN and Retroid devices, before falling back to root. Wayfinder says it uses the same system service that Thor Settings' "Run Script as Root" uses. This is how apps on the device change performance and fan settings without root: OdinTools' source confirms it (next section). bootible probably does not need the service: one Thor project writes the same settings over the cable.

## Performance and fan modes: how they are written

Read from source, then confirmed on a Thor (12 GB, 256 GB) on firmware V1.0.0.492.

Both modes are whole numbers in Android's `system` settings table.

| Mode | Key | Values |
|---|---|---|
| Performance | `performance_mode` | `0` Standard, `1` Performance, `2` High Performance |
| Fan | `fan_mode` | `0` Off, `1` Quiet, `4` Smart, `5` Sport, `6` Custom |
| Custom fan speed | `fan_speed` | a whole number; the units are unsettled (see below) |

**Where this comes from.**

- [OdinTools](https://github.com/langerhans/OdinTools) at tag 1.3.1, `models/PerfMode.kt` and `models/FanMode.kt`: the two keys and the values 0, 1, 2 and 0, 1, 4, 5. It writes them by running `settings put system <key> <value>` as root through AYN's `PServerBinder` service (`tools/ShellExecutor.kt`). It supports the Odin 2 only and does not name the Thor.
- [command-panel](https://github.com/BrianJr03/command-panel), a Thor project: `docs/reference/STOCK_TEARDOWN.md` lists the same keys, plus fan value 6 and `fan_speed`, from AYN's own dual-screen app on Thor firmware 1.0.0.377. Its `docs/reference/probe-report.txt` shows an ordinary app reading both keys on a Thor.
- The same project's `scripts/verify-fan-slider.sh` writes both keys from a PC with plain `adb shell settings put system …`, with no root and no granted permission.
- [thor-wayfinder](https://github.com/Thor-Wayfinder/thor-wayfinder) (`PerfProfiles.kt`) and [megingiard](https://github.com/stormpanda/megingiard) (`docs/devices/AYN_THOR.md`) give the same keys and values for the Thor.

**Rules the sources agree on.**

- Write the performance mode first, wait a few seconds, then write the fan mode. Changing the performance mode makes the firmware reset the fan mode.
- The fan choices depend on the performance mode: Performance does not allow Off, and High Performance allows neither Off nor Quiet.

**Confirmed on the Thor.**

Changing each setting by hand in AYN's settings, with the settings tables read once a second:

| Setting | What AYN writes |
|---|---|
| Controller style | Xbox: `temp_abxy_layout_mode` 0, `flip_button_layout` 1. Standard (Nintendo): 1 and 0. The property `persist.sys.gamepad.type` follows: 1 for Xbox, 0 for Standard |
| Performance | `performance_mode` 0, 1 or 2. The property `persist.vendor.debug.mode` follows with the same number |
| Fan | `fan_mode` 0, 1, 4 or 5 for Off, Quiet, Smart and Sport |
| L2/R2 mode | `trigger_input_mode` 0, 1 or 2. Which number is which mode was not recorded |
| 80% charge limit | `percent_80_charge_limit` 1 when on |
| Charging separation | `is_charging_separation` 1 when on |

- `performance_mode`, `temp_abxy_layout_mode`, `trigger_input_mode` and `percent_80_charge_limit` have no value until they are first changed. A Thor with no `performance_mode` runs in Standard.
- The same writes from a PC with plain `adb shell settings put system …` have the same effect as AYN's menu: both properties follow on their own, so bootible does not set them.
- The fan moves. `/sys/class/gpio5_pwm2/speed`, which `adb shell` can read, gave 0 for Off, about 5,100 for Quiet, 4,500 for Smart when cool and 9,000 for Sport. Sport takes several seconds to spin up.
- Changing the performance mode resets the fan within a second: to Smart for Performance and High Performance, and to Quiet for Standard.
- Over the cable the firmware accepts Quiet and even Off with High Performance, which AYN's menu does not offer. bootible does not set those.

**What bootible does.** The PC app offers the performance and fan modes. It writes the performance mode, waits for the firmware to reset the fan, then writes the fan mode. Undo runs the latest change first.

**Not confirmed.**

- How much faster each performance mode runs. A short shell loop showed no clear difference, and the clock limits are not readable over the cable.
- That the values hold on the Thor Lite, or on Retroid devices. bootible skips the two modes on Retroid.
- The units of `fan_speed`, the custom fan speed. One source gives 25000 to 50000, another 35 to 100 percent; the Thor had no value for it.
- Whether a restart or one of AYN's per-app profiles overwrites what bootible sets.

## Settings people change by hand

Values from the two written guides. Treat menu wording as approximate.

| App | Settings |
|---|---|
| melonDS fork | Dual Screen Presets: Internal Top, External Bottom. OpenGL renderer at 4x. Soft Input Behavior: Always Invisible. Fast forward toggle on R2. |
| Azahar | Landscape layout: Single Screen. Secondary Display Layout: Bottom Screen. Vulkan, async shaders on, 4x. Disable Right Eye Render on. V-Sync off. Gamepad auto map. |
| Cemu fork | Add the game path. Controller 1 as Wii U GamePad, "Setup all inputs". Download graphics packs. Quick menu: Show Pad, External Pad Screen. |
| DraStic fork | External Display Screen: Bottom. |
| Console Launcher | Not as default launcher. Point it at the ROM folder. |
| Android | Play Store updates, then the system update (labelled "Thor OTA" in one guide and "Odin FOTA" in another). |

Checked on a Thor: Azahar 2127.1.1 words these "Landscape Screen Layout: Single Screen" and "Secondary Display Layout: Opposite Screen" (already the default). WatermelonDS 0.8.1 has no "Dual Screen Presets" entry: Settings, Screens has "Screen Presets" and "Second display", and Second display already reads "WatermelonDS".

Topics the videos cover with values we could not read: per-app screen assignment, performance and fan profiles, Turnip driver choice, Home button remapping, ES-DE as the home app, RetroArch hotkeys and overrides, Cocoon's first-run wizard.

## One guide per topic

For anything bootible cannot set, link here. Sites carry affiliate links unless noted; that is disclosed on some and not on others.

| Topic | Guide | Why this one |
|---|---|---|
| First boot, Thor Settings, screen assignment, AYN button | [Retro Handhelds Thor setup guide](https://retrohandhelds.gg/ayn-thor-setup-guide/) | Thor-specific, updated 30 Apr 2026, the only one covering all four |
| Dual-screen DS, 3DS and Wii U | [Retro Game Corps dual-screen guide](https://retrogamecorps.com/2025/10/27/dual-screen-android-handheld-guide/) | Best sourced, dated 3 Apr 2026 |
| Cocoon | [Joey's Cocoon guide](https://www.joeysretrohandhelds.com/guides/cocoon-setup-guide/) | Undated, thin on dual-screen, nothing better found |
| ES-DE and its companion | [es-de-companion README](https://github.com/RobZombie9043/es-de-companion) | Primary source, detects the Thor |
| Console Launcher | [Project repo](https://github.com/likeich/console-launcher) | No current guide found |
| RetroArch | [Libretro Android install](https://docs.libretro.com/guides/install-android) | Official; not read in full |
| PPSSPP storage | [PPSSPP storage guide](https://www.ppsspp.org/guide_storage.html) | Official; not read in full |
| Eden | [Held Games Eden guide](https://heldgames.com/guides/eden-setup-guide) | Updated 16 Nov 2026 |
| ARMSX2 | [Held Games ARMSX2 guide](https://heldgames.com/guides/armsx2-setup-guide) | May be a version behind |
| Vita3K | [Vita3K FAQ](https://vita3k.org/faq) | Official |
| Dolphin, DuckStation, M64Plus FZ | Joey's per-emulator guides, linked from [the Thor guide](https://www.joeysretrohandhelds.com/guides/ayn-thor-setup-guide/) | Not read; no official Android guide found |
| GPU drivers | [Held Games Turnip guide](https://heldgames.com/guides/turnip-drivers-guide) | Updated 16 Nov 2026, covers the Thor's GPU |
| GameNative | [Project repo](https://github.com/utkarshdalal/GameNative) | Primary source |
| Winlator | [Releases](https://github.com/brunodev85/winlator/releases) | Primary source |
| Streaming from a PC | [Apollo README](https://github.com/ClassicOldSong/Apollo) | Primary source |
| Obtainium packs | [RJNY Obtainium Emulation Pack](https://github.com/RJNY/Obtainium-Emulation-Pack) | The pack every guide uses |
| SD card and folders | [Joey's SD card guide](https://joeysretrohandhelds.com/guides/preparing-an-sd-card-for-android-retro-handhelds-devices) | exFAT, portable storage, per-system folders |
| Why an app can't see a folder | [Android 11 storage changes](https://developer.android.com/about/versions/11/privacy/storage) | Official |
| ROCKNIX | [ROCKNIX Thor page](https://rocknix.org/devices/ayn/thor-sm8550) | Official; experimental, revert depends on a backup made at install |

**Do not link:** tech-insider.org (unverifiable ADB commands), or any root or Magisk guide. No reputable one exists for the stock Thor.

## Firmware and the Lite

- Newest stock build found: **1.0.0.377, 8 Feb 2026**, from a [community changelog](https://github.com/ChimeraGaming/AYN-OTA-Changelogs/blob/main/Thor.md). Nothing newer was found, which does not prove nothing newer exists.
- Android 13, on weak evidence. No sign of Android 14.
- The Thor Lite has reached reviewers and is still sold in pre-order batches; it was backordered in September 2026.

## Gaps

- What the presenters actually set in the videos.
- Which melonDS build and which PS2 emulator are current.
- What AYN's built-in service is and how an app or adb reaches it.
- AYN `settings` keys, display IDs and wireless debugging behaviour. All still undocumented.
- Whether an Obtainium pack can be imported without taps.
- Whether adb can write into an app's `Android/data` folder on the Thor, which decides whether emulator presets can be pushed at all.
- No guide found for: Beacon, Daijisho or NeoStation on two screens; GameHub Lite; the second screen with Moonlight or Artemis; M64Plus FZ.
- Reddit threads, and any video from August to November 2026 the search missed.
