---
description: What the AYN Thor is and needs, and how far bootible's existing Android (ADB) target and v2 device model go towards supporting it
tags: [bootible, v2, research, android, ayn-thor, adb, dual-screen, obtainium, device-family]
audience: { human: 55, agent: 45 }
purpose: { research: 85, findings: 15 }
---

# AYN Thor Research

Research for deciding whether and how bootible adds the AYN Thor as its next device family (TODO §4). It covers the device, the v1 Android target that already exists, and what the v2 app would need.

*Research date: 30 Nov 2026. Web sources are mostly enthusiast guides; AYN publishes little official documentation.*

## Context

Bootible today provisions two families from the Windows desktop app: Steam Deck (USB stick + `provision.sh`) and ROG Ally (unattended Windows install). Both are verified over SSH. The Thor is an Android device, so neither path applies: it is provisioned from another machine over ADB, or on the device itself.

The core principle (CLAUDE.md) still applies: minimal typing on the handheld.

## The device

| | Thor Lite | Thor (base) | Thor Pro | Thor Max |
|---|---|---|---|---|
| SoC | Snapdragon 865 | Snapdragon 8 Gen 2 | 8 Gen 2 | 8 Gen 2 |
| RAM / storage | 8 GB / 128 GB | 8 GB / 128 GB | 12 GB / 256 GB | 16 GB / 1 TB |

> [Notebookcheck, 15 Oct 2025](https://www.notebookcheck.net/AYN-Thor-dual-screen-handheld-begins-shipping-but-only-the-Snapdragon-8-Gen-2-version.1138344.0.html): the variants above, the microSD slot, 6,000 mAh battery and active fan, and that the 8 Gen 2 models began shipping 15 Oct 2025. The Lite had no ship date then.

- **Screens.** Two AMOLED panels: the top is 6" 1080p at 120 Hz, the bottom 3.92" touch at 60 Hz. These figures come from search summaries and were not read on a primary page.
- **The top screen is the primary display.** Some other dual-screen devices are the other way round. Apps are assigned per app (long-press → Auto / Top / Bottom). The chin "AYN" button controls the screens. ([Retro Game Corps guide](https://retrogamecorps.com/2025/10/27/dual-screen-android-handheld-guide/), updated Apr 2026; [Retro Handhelds setup guide](https://retrohandhelds.gg/ayn-thor-setup-guide/), Apr 2026)
- **Stock software.**
  - The Android base is Android 13. LineageOS requires the stock Android 13 firmware as its starting point.
  - The device runs AYN's "Odin Launcher" with "Thor Settings". The Play Store is present.
  - Thor Settings covers controller style, L2/R2 mode, back-key remap, performance modes (Standard/Medium/High), fan curves (Quiet/Smart/Sports, with Smart editable) and an OLED Ultra Black toggle. Retro Handhelds also shows a "Run Script as Root" entry, which no source explains.
- **Updates.** OTA builds arrive through Settings. Builds 1.0.0.293 through 1.0.0.377 shipped roughly every few weeks into early 2026, covering Wi-Fi, fan, OLED burn-in, battery gauge and Control Center changes.
  > [Notebookcheck on 1.0.0.360](https://www.notebookcheck.net/AYN-Thor-gets-a-price-increase-and-a-new-software-update-to-help-with-overheating-and-battery-life.1203338.0.html), [Retro Handhelds on 1.0.0.372](https://retrohandhelds.gg/the-ayn-thor-just-got-a-quality-of-life-ota-that-fixes-the-annoying-stuff/), [SteamDeckHQ on 1.0.0.377](https://steamdeckhq.com/news/ayn-thor-update-brings-new-equalizer-options/)
- **Alternative OSes.** Both replace or alter the stock OS, unlike app-level provisioning.
  - LineageOS has an official build under codename `odin2thor`, shared with the Odin 2 line, which needs an unlocked bootloader and fastboot ([thecustomrom.com listing](https://thecustomrom.com/devices/ayn/odin2thor), an aggregator; the LineageOS wiki returned 403).
  - ROCKNIX (Linux) boots from SD after flashing a custom ABL as root ([ROCKNIX](https://rocknix.org/devices/ayn/thor-sm8550)).

### What the community installs

Both setup guides centre on **Obtainium**, an app that installs and updates APKs from GitHub and similar sources. It installs apps but does not configure them.

| Role | Apps named in the guides |
|---|---|
| DS | melonDS dual-screen forks (MelonDualDS, WatermelonDS), DraStic (no longer on Play) |
| 3DS | Azahar / Azahar Plus / AzaharDS, Citra MMJ |
| Wii U | Cemu (dual-screen fork) |
| Other standalones | RetroArch (stable APK, not Play), Dolphin, PPSSPP, DuckStation, ARMSX2, Eden, Vita3K, M64Plus FZ Pro (paid, Play only) |
| PC / streaming | GameNative, GameHub Lite, Winlator; Artemis/Apollo |
| Frontends | Cocoon (preferred for dual screen), ES-DE (companion app), Console Launcher beta, Beacon (single screen), Daijisho |
| Utilities | Mjolnir (Home button), ClusterTune (underclock), CHDroid |

> [Retro Handhelds](https://retrohandhelds.gg/ayn-thor-setup-guide/) and [Joey's Retro Handhelds](https://www.joeysretrohandhelds.com/guides/ayn-thor-setup-guide/) for the app lists ([Joey's](https://www.joeysretrohandhelds.com/guides/ayn-thor-setup-guide/) carries an affiliate link for the Thor). [Retro Game Corps](https://retrogamecorps.com/2025/10/27/dual-screen-android-handheld-guide/) for frontends and dual-screen emulator settings, e.g. melonDS "Internal: Top, External: Bottom", Azahar "secondary display: bottom".

## The existing v1 Android target

`curl -fsSL https://bootible.dev/android | bash` runs `targets/android.sh` on a **Linux or macOS host**. It connects over wireless ADB, or USB if a device is already listed, and sources `config/android/Run.sh`. That script installs APKs, applies `settings put` keys, pushes files and runs shell commands from a YAML config.

| Area | What v1 does | Source |
|---|---|---|
| Connect | Uses the device from `adb devices` if one is present. Otherwise it uses the IP in config or prompts for one, and `adb pair` takes the code typed by the user. No QR or mDNS pairing. | 📄 `targets/android.sh:898-1038` |
| APK sources | `url`, `local` (from the private repo), `fdroid`. No Play Store, no Obtainium import, no GitHub-release resolution, no split APKs. | 📄 `config/android/lib/apk-install.sh:78-110` |
| Catalog | 106 entries, all disabled by default. Several are stale: Lime3DS, Sudachi and Citron are superseded; Magisk's URL is pinned to v28.0 under `latest/`; Dolphin's URL points at a web page. | 📄 `config/android/config.yml` |
| Settings | Generic `settings put/get` with read-back. Every default is empty. Five device profiles only tweak animation scales. | 📄 `config/android/lib/settings.sh` |
| Files | Pushes ROMs, BIOS, saves and `retroarch.cfg` to RetroArch paths only | 📄 `config/android/lib/files.sh` |
| Device awareness | `get_device_model` and similar helpers exist but nothing calls them. No Thor profile, no display or dual-screen handling. | 📄 `config/android/lib/adb-helpers.sh:75-99` |
| Tests / CI | Checksum only. ShellCheck does not cover `config/android/`. No E2E. | 📄 `.github/workflows/ci.yml` |

**It stopped at its first disabled app (fixed).**
- `android.sh` sets `set -e` and sources `Run.sh` into that shell.
- The libraries counted with bare `((skipped++))`, which returns status 1 when the counter is 0 and so exited the shell at the first disabled APK.
- The counters are now plain assignments (`skipped=$((skipped + 1))`), and ShellCheck covers `config/android/`.
> 📄 A dry run of the engine against the default config now completes; the previous version exited 1 at "APK Installation". Nothing was run against a device.

**It is not side-effect-free in dry run, and its docs disagree with its code.**
- A dry run still does all of the following:
  - installs host tools with sudo;
  - hard-resets `~/bootible` to `main`;
  - writes `~/.local/bin/bootible-android` and edits `.bashrc`;
  - pairs with the device;
  - pushes logs.
- The documented per-device "overrides" are not merged.
- The docs use `local_path:`, but the code reads `path`.
- Run.sh and its libs come from `main` whichever channel served the script.
> 📄 `targets/android.sh:569`, `docs-site/docs/configure/android.md`. The last change to the Android code was in Jan 2026.

## The v2 app

The groundwork that doesn't need a device is in place:
- `registry/devices/ayn-thor.yml`
- the unified catalog's `android` install method and `androidCatalog()`
- the `android` device family for profiles
- `android-config.ts`
- the Android setup screen

Picking the Thor opens that screen. The ADB executor (`packages/app/src/main/android-executor.ts`) applies the picks and settings, and has been run on a real Thor, so the device picker no longer marks the Thor as a preview. The rest of this section describes the code before that groundwork.

- **No ADB code.** v2 contains only placeholders:
  - an `android-host` provisioning model labelled "Push over USB (ADB)" (📄 `packages/core/src/provisioning.ts:30-35`);
  - an Android platform card reading "Retroid, AYN Odin…" (📄 `platforms.ts:31-36`);
  - `retroid-pocket` and `ayn-odin` listed as coming soon (📄 `platforms.ts:58-63`).
- **The Android card always shows "coming soon".** A device is buildable only if it has a `DeviceProfile` or a SteamOS carrier (📄 `packages/app/src/main/registry.ts:62-67`).
- **The OS type is fixed to `"windows" | "linux"`** in `build-manifest.ts`, `verify-plan.ts`, `beacon.ts` and `verify-probe.ts`. The device family is fixed to `windows | steamos`, and a contract test asserts it.
- **Planning docs already name the route:** "2.6 android-host executor — generalize `config/android/`" (📄 `docs/v2/design.md`, `plan.md:84`, `flows/provision-android-host.md`). `findings.md` calls v1 "reusable as-is", which the `set -e` issue above contradicts.

Adding a third family touches, at minimum, the following. Each item is 🧠 synthesis from the current code.
- **Data:** a registry YAML entry.
- **Core tables:** `CAPABILITIES`, `DeviceFamily`, `PROFILES` / `CARRIER_OSES` (two copies), `OS_NAMES`, `MediaMode` / `VerifyMode`, and the OS-typed manifest and verify code.
- **The contract test** that fixes the device family to `windows | steamos`.
- **The renderer:** the method switch, the router views, and a new `features/` folder.
- **Main process:** an ADB transport. Only SSH and USB-media transports exist today.

## Approaches

These are the shapes the evidence supports. None has been prototyped.

| Dimension | A. Fix v1 `android.sh` | B. v2 `android-host` executor in the desktop app | C. On-device bootstrap |
|---|---|---|---|
| Where it runs | Linux/macOS host shell (WSL on Windows) | The Windows app, with bundled `adb.exe` (platform-tools) | The Thor itself: an APK or script started once over ADB, or via "Run Script as Root" |
| Reuses | All of v1, after the `set -e` and catalog fixes | v1's YAML/catalog ideas; the app's profiles, cloud and verify scaffolding | Obtainium as installer/updater |
| Typing on the device | Enable Developer options → Wireless debugging → type pairing code on PC | Same; or USB cable, where the device only taps "Allow" | Same ADB enablement once, then none |
| Matches Deck/Ally UX (desktop app picks, one action) | No | Yes | Partly; picks are made in the app and exported as an Obtainium list |
| App updates after setup | None, since APKs are installed once | None unless Obtainium is also installed | Obtainium keeps apps updated |
| Verify | Its health check counts requested APKs, not installed ones | Could use `adb shell pm list packages` / `settings get`, mirroring SSH verify | Needs ADB again |
| Main new work | Fix bugs, refresh the catalog, add a Thor profile | ADB transport, Android family through the core tables, UI feature folder | Obtainium export format, config pushing, root behaviour |

Things all three share:
- **Emulator dual-screen presets.** Config files for melonDS, Azahar and Cemu would be pushed into each app's storage. Whether they survive app updates, and whether the stock firmware allows writing them without root, is unverified.
- **AYN's settings keys** for controller style, performance, fan, L2/R2 mode and the charge limit were read off a Thor: see "Performance and fan modes" in [research-ayn-thor-setup.md](research-ayn-thor-setup.md). Per-app screen assignment is still unknown.
- **The codename `odin2thor` is shared with the Odin 2 line.** An AYN profile may cover more than one device; this is untested.

## Gaps

- **Current state of the stock firmware.** Read off a Thor: build V1.0.0.492, dated 11 December 2026, is still Android 13 with the January 2024 security patch.
- **Wireless debugging on the Thor.** Nothing found says whether `adb pair` works, whether pairing survives a reboot, or whether the screen must stay on. Not tested anywhere found.
- **Root, the bootloader and "Run Script as Root".** AYN's bootloader policy, how to root stock firmware, and what "Run Script as Root" does are all unknown.
- **Display IDs.** On firmware V1.0.0.492 the top screen is display 0 (1080x1920, mounted sideways) and the bottom is display 4 (1080x1240), both up to 120 Hz. Where the per-app screen assignment is stored is unknown.
- **Thor Lite.** Whether it has shipped, and how it differs (SD865 GPU, Adreno 650) for Winlator/PC titles.
- **Obtainium.** The contents of the RJNY Obtainium emulation pack, and whether an Obtainium JSON import can be pushed and applied without user taps.
- **No primary source checked.** The LineageOS wiki and Android Authority pages could not be fetched (403).

Most of these close with one session on a real Thor:
- `getprop`
- `pm list packages`
- `dumpsys display`
- `settings list` for system, secure and global, captured before and after each Thor Settings change.
