---
description: How Ryan Retro's Handheld Toolkit (an on-device Android setup app) identifies handhelds and configures Android, RetroArch and standalone emulators, read from its decompiled APK, for bootible's android-host and AYN Thor work
tags: [bootible, v2, research, android, adb, ayn-thor, retroarch, device-detection, wireless-debugging, emulator-config, turnip]
audience: { human: 60, agent: 40 }
purpose: { research: 80, reference: 20 }
---

# Handheld Toolkit Research

This research supports bootible's Android work: the `android-host` executor, the AYN Thor profile, and device detection in general. It describes how a shipping app already solves the same problems on 103 Android handhelds. Most of [research-ayn-thor.md](research-ayn-thor.md)'s open gaps are things this app has to handle, so its code is direct evidence for them.

*Research date: 30 Nov 2026. Subject: `HandheldToolkit-1.02.apk` (package `com.ryanretro.handheldtoolkit`, versionCode 48, APK SHA256 `f31a7e4fcea49a20dea257c558f8d5b6e828588efce35534cd7c864fe1369f3e`).*

## Context

- **What the app is.** Handheld Toolkit, by Ryan Retro, runs on the handheld itself. It installs RetroArch and standalone emulators, places BIOS and firmware, sorts ROMs, writes emulator configs, installs Turnip GPU drivers, and benchmarks games. Bootible works from a host PC instead, so the two share problems but not a runtime.
- **How it was read.** The APK was decompiled with jadx 1.5.7. It is not obfuscated: class and method names are intact. Nothing was run on a device.
- **Citations.** `📄 Placements.java:3707` means a decompiled file under `com/ryanretro/ratransfer/` (or `core/` beneath it). Line numbers refer to the jadx output, not the original Kotlin. Bundled catalogues are cited by asset name, e.g. `📄 apps.json`.
- **Where the decompiled tree is.** It lives in a session scratchpad, not in this repo. Re-create it with `jadx -d src --no-res classes*.dex` on the unpacked APK.
- **Evidence limits.** Part of the code did not decompile: `CoreInstaller.sideload`, `SetupJob.installFile` and parts of `startDownloads`. Claims that rest on those are marked as inferred.

## Device identification

He has a catalogue of 103 handhelds (`📄 handhelds.json`). Each entry has `id`, `brand`, `name`, `width`, `height`, `image`, and optionally `models` (aliases) and `screens` (per-panel sizes for dual-screen devices). Only 15 entries carry `models`.

**What it reads from the device** (`📄 DeviceInfo.java`):
- the model and manufacturer strings (`Build.MODEL`, `Build.MANUFACTURER`)
- the Android version and SDK level
- screen width, height and density

Manufacturer is recorded but never used for matching.

**How it matches, in order** (`📄 core/Handhelds.java`, `detect`). Each stage stops at the first safe answer:

| Stage | Rule | Tie-break |
|---|---|---|
| 1 | Model string equals one of an entry's `models` (trimmed, lowercased) | If several match, the one whose resolution equals the screen; otherwise none |
| 2 | Same, after stripping everything that isn't a letter or digit (`RP-Duo` = `rpduo`) | Same resolution rule |
| 3 | The normalised product name equals the model, or ends with it if the model is 4+ characters | First hit |
| 4 | Screen resolution alone | Only if exactly one catalogue entry has that resolution (`singleOrNull`) |

If nothing matches, the picker offers "Something else" (`OTHER`), which is always present.

**Re-checking a saved choice** (`corrected`). A device the user picked earlier is replaced only when another entry matches both the model string and the screen resolution. A manual pick survives anything weaker.

**Catalogue refresh** (`Handhelds.merge`).
- The bundled list is the starting point. For each entry, the online copy (from `📄 Catalog.java`, `ryanretro.com/static/ratransfer/catalog.json`) replaces `models` or `screens` only when its list is longer.
- Online-only devices are appended. The filter for these decompiled poorly, so that detail is inferred.

**Vendor detection by package, not model** (`📄 Placements.java:3721-3729`). Retroid and AYN devices are recognised by the vendor settings app being installed: `com.rp.settings` for Retroid, `com.odin.settings` for AYN. Their built-in pads are told apart by USB vendor ID: 8226 for Retroid, 8224 for AYN.

**Detecting the chip** (`📄 core/Apps.java:248-276`). It reads `Build.SOC_MODEL` first. If that's empty it tries the system properties `ro.board.platform`, `ro.hardware`, `ro.soc.model` and `ro.product.board`. `📄 apps.json` `socClasses` puts both marketing and board names in each tier (top, high, mid, low). For example, the top tier includes `SM8550`, `kalama` and `QCS8550`. This matters because the same chip reports different names on different firmware.

### Compared with bootible

Bootible's `matchesHardware` (`📄 packages/core/src/app-view.ts:38`) needs both of these to hold:
- the manufacturer contains the registry's `detect.manufacturer`;
- the model contains any entry in `detect.models`.

The values come from the BIOS registry key (`📄 packages/app/src/main/system.ts`).

| Dimension | Handheld Toolkit | bootible |
|---|---|---|
| Inputs | Model string, screen size | Manufacturer, model (BIOS) |
| Match type | Exact, then normalised, then name suffix, then unique resolution | Substring |
| Two candidates | Resolution decides, or no match | First registry entry that matches |
| Saved choice | Kept unless model *and* resolution say otherwise | Not applicable |
| New model strings | Online catalogue extends the bundled one | New release |
| Android over ADB | Not applicable (runs on device) | No `detect` block for `ayn-thor` |

## How it gets shell access

The privileges that most of the app depends on come from **the device's own Wireless debugging**. Using the libadb-android library (`io.github.muntashirakon`), the app pairs with and connects to `127.0.0.1`. No PC, no root.

```mermaid
flowchart TD
    A[Coach notifications:<br/>Build number x7, enable Wireless debugging] --> B[mDNS _adb-tls-pairing._tcp<br/>reveals pairing port]
    B --> C[6-digit code typed on a<br/>keypad inside the notification]
    C --> D[pair 127.0.0.1:port]
    D --> E{connect port}
    E -->|last good port| F[echo ok]
    E -->|mDNS _adb-tls-connect._tcp| F
    E -->|TCP scan 32768-60999 + 5555| F
    F --> G[grantSelf: appops, pm grant<br/>WRITE_SECURE_SETTINGS]
    G --> H[Later runs: re-enable<br/>adb_wifi_enabled itself]
```

**Pairing:**
- **Key.** It generates its own RSA-2048 key and self-signed certificate (`CN=Handheld Toolkit`) and stores them in app files. It reports itself to ADB as `HandheldToolkit@<model>` (`📄 core/AdbLink.java:250-288`).
- **Coaching.** A foreground service watches `development_settings_enabled`, `adb_enabled` and `adb_wifi_enabled`, and posts the next step as a notification. It opens the Wireless debugging screen directly (`📄 PairingService.java:162-172, 427-475`).
- **Code entry.** The pairing code is typed on a digit keypad built into the notification, so the user never leaves Settings. A text reply is also accepted. On the sixth digit it pairs automatically (`📄 PairingService.java:264-316`).

**Connecting:**
- **Finding the port.** It tries the last port that worked, then mDNS, then a 48-thread scan of 32768-60999 plus 5555 with 150 ms timeouts (`📄 AdbLink.java:350-485`).
- **Staying connected.** Once paired it holds `WRITE_SECURE_SETTINGS`, so it can turn `adb_wifi_enabled` back on after a reboot without the user doing anything (`📄 AdbLink.java:173-190`).
- **Running commands.** Shell commands go over `shell,v2,raw:`, falling back to `shell:` (`📄 AdbLink.java:775, 865`).
- **Hidden Android APIs.** Some calls need them. For those it starts its own class as the shell user, `CLASSPATH=<apk> app_process / …ShellMain`, which then calls `IInputManager` or the AYANEO `custom_function` binder by reflection (`📄 ShellMain.java`, `core/AyaPad.java`).

**Fallbacks:**
- **Shizuku.** Used only for file access, never for system tweaks (`📄 core/AccessManager.java:155-285`).
- **No ADB link and no Shizuku.** File access falls back to direct I/O with all-files access, then to granted SAF folders. Every system tweak is wrapped in `if (AdbLink.ensure())` and is silently skipped.

## What it changes on the device

| Change | Where | Reverted? |
|---|---|---|
| appops `MANAGE_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW`, `POST_NOTIFICATION`, `REQUEST_INSTALL_PACKAGES`; pm grant `WRITE_SECURE_SETTINGS` | `AdbLink.java:960` | No |
| `settings put global adb_allowed_connection_time 0` (ADB authorisations never expire) | `AdbLink.java:960` | No |
| `immersive_mode_confirmations confirmed` | `AdbLink.java:960` | No |
| RetroArch gets `MANAGE_EXTERNAL_STORAGE`; `/sdcard/RetroArch/{config,saves,states,system,…}` created | `AdbLink.java:977-1007` | No |
| `screen_off_timeout 1800000`, `cmd notification set_dnd priority` | `Placements.java:3634-3638` | No |
| Phantom-process killer off (`settings_enable_monitor_phantom_procs false`, `max_phantom_processes 2147483647`, device_config sync disabled) | `Placements.java:3861-3866` | No |
| `stay_on_while_plugged_in 7` during a run | `SetupJob.java:2316-2398` | **Yes**: the old value is saved and put back |
| Retroid only: refresh rate pinned to max, floating icon off, `force_landscape 1`, joystick lights off | `Placements.java:3707-3719` | Refresh pin removed only if it still equals what an older build wrote |
| Home role to `com.ryanretro.jump` (`cmd role add-role-holder`, fallback `set-home-activity`) | `JumpLink.java:375-405` | No |
| FPS Quick Settings tile (`cmd statusbar add-tile`) | `Bench.java:888-903` | No |

Most of these have no undo code anywhere in the app (no `remove-role-holder`, `set_dnd off` or `remove-tile`).

## Vendor settings keys

[research-ayn-thor.md](research-ayn-thor.md) records that no AYN `settings` keys are known. This app reads or writes the following, all in the `system` namespace (`📄 Placements.java:3731-3793`; `BenchService.java:1052`).

| Key | Values written | Applies when | Effect (from the code's use) |
|---|---|---|---|
| `temp_abxy_layout_mode` | `0` (Xbox) / `1` (Nintendo) | `com.rp.settings` or `com.odin.settings` installed | Face-button layout |
| `flip_button_layout` | `1` / `0` (paired with the above) | Same | Same |
| `no_create_gamepad_button_layout` | `0` | Same | Same |
| `performance_mode` | Read only | Any | Recorded in benchmarks |
| `fan_mode` | Read only | Any | Recorded in benchmarks |
| `peak_refresh_rate`, `min_refresh_rate` | Panel's top rate | Retroid only | Pin refresh rate |

Other vendors are handled differently:
- **Mangmi:** `setprop persist.vendor.mangmi.isxbox true|false` (`📄 core/MangmiPad.java`).
- **AYANEO:** the `custom_function` binder's `setABXYSwapMode` (`📄 core/AyaPad.java`).

**Swapping the accept button without touching the vendor settings** (`📄 KeyLayouts.java`, `res/DT.xml`, `res/*.kcm`):
- The app ships keyboard-layout overlays: `east_accept` swaps the A/B and X/Y fallback actions, and `south_accept` restores the stock behaviour.
- It applies them through `IInputManager`.
- Apps still receive the real button codes. Only the system's confirm/back meaning changes.

## RetroArch

**Finding the install** (`📄 core/Discovery.java`):
- **Packages:** `com.retroarch.aarch64`, `com.retroarch`, `com.retroarch.ra32`.
- **`retroarch.cfg` is looked for in:** `Android/data/<pkg>/files/`, `Android/media/<pkg>/RetroArch/`, then a guessed root.
- **The data root** is the parent of `savefile_directory`, `system_directory` or a similar key in the cfg. Otherwise it is the first of `Android/media/<pkg>/RetroArch`, `/RetroArch`, `/retroarch` or `/Emulation/RetroArch` that holds `saves`, `config`, `system` or similar.

**Editing the config** (`📄 core/Importer.java:1086`, `ConfigMerge.java:201`, `KeyPolicy.java:111`):
- **It merges, never overwrites.** The live `retroarch.cfg` is the base. Every incoming key is classified:

  | Class | Treatment |
  |---|---|
  | SECRET | Dropped (cheevos and other account keys) |
  | DEVICE_LOCAL | Dropped (refresh rate, fullscreen size and other per-device video/audio keys) |
  | PLAYER_BIND, HOTKEY_BIND | Copied only on request |
  | DISPLAY | Copied, rescaled to the new screen, or kept |
  | PATH | Tokenised |
  | PORTABLE | Copied |

- **Backup first.** Before writing, the live cfg is copied to `config/HandheldToolkit-backup-<ms>.cfg`, and only the three newest backups are kept. Emulator ini files get a one-time `.before-handheld-setup` copy (`📄 Placements.java:950-954`).
- **Keys the setup itself sets:**
  - `network_cmd_enable=true`
  - hotkeys, including `input_menu_toggle_gamepad_combo`
  - `menu_swap_ok_cancel_buttons`
  - `rgui_browser_directory` (the games folder)
  - `menu_driver`
  - `video_driver`, only when a shader pack needs slang or glsl

**Getting cores into RetroArch's private folder without root** (`📄 core/CoreInstaller.java`, `CoreStaging.java`, `CoreQuery.java`):
1. Core zips are downloaded from the developer's mirror (falling back to the libretro buildbot) and extracted to `<raRoot>/downloads/HandheldToolkit-cores/`. Twenty cores also ship inside the APK (`📄 core-pack.ratb`).
2. Each `.so` is handed to RetroArch's own `com.retroarch.browser.debug.CoreSideloadActivity`, which copies it into RetroArch's private `cores` folder. The method body did not decompile. That the activity takes a `LIBRETRO` extra comes from the dex string table plus RetroArch's source, so it is inferred.
3. RetroArch is controlled with plain-text UDP commands to `127.0.0.1:55355` (`QUIT` before each batch), and checked with `pidof` and logcat.
4. Installed cores are queried with the broadcast `com.retroarch.QUERY_INSTALLED_CORES`. Whether stock RetroArch answers it was not checked.

**BIOS** (`📄 core/SysFiles.java`, `BiosDb.java`, `bios.json`):
- **Database.** `bios.json` is built from libretro-database `System.dat`: path, size, md5 and system for each file.
- **Search.** Storage is searched with `find | xargs stat` over ADB. Zips under 300 MB with BIOS-like names are opened and checked.
- **Matching.** Files are identified by md5. PS1/PS2 dumps that miss on md5 are accepted by size plus a Sony marker string.
- **Placement.** Matches are copied to `<raRoot>/system/<path>` without overwriting existing files.

**Per-core files** (`📄 core/Bezels.java`, `Placements.java:2894-3291`):
- `config/<Core>/<Core>.cfg`: bezel overlay keys and `aspect_ratio_index`
- `<Core>.opt`: palette options
- `<Core>.glslp`: shader references using a `{RA_INTERNAL}` token
- remap `.rmp` files: stick and button moves
- small per-core fixes, e.g. `input_poll_type_behavior=0` for N64

No per-game overrides were found.

## Standalone emulators

**Reaching their files.** Every emulator file access goes through the ADB shell link:
- The app copies a file out to staging, edits it, and copies it back with `mkdir -p && cp` to `/storage/emulated/0/Android/data/<pkg>/files`.
- Then it runs `chmod a+rwX` so the emulator can still open files now owned by `shell` (`📄 core/Placements.java:91-122, 214-239, 684-760`).
- Dolphin is special: it uses `/storage/emulated/0/dolphin-emu` when that already has a `Config/` folder.

**Settings are data.** `📄 apps.json` `settings[]` has 38 entries (Dolphin 10, Azahar 8, PPSSPP 6, Eden 5, DuckStation 4, ARMSX2 3, Vita3K 1, ARMSX3 1).
- **Fields:** app, file, format (`ini`, `eden`, `yaml`, `json`), section, key, value, a user-facing reason, and optional per-handheld variants.
- **Examples:** Dolphin `Config/Dolphin.ini` `[Analytics] PermissionAsked=True` to skip the first-run question; `GFX.ini` internal resolution; DuckStation `SetupWizardComplete`; PPSSPP `ppsspp.ini` graphics backend.
- **Other places the code writes to:** game folders (`placeGameDirs`), firmware and key slots (`slot()`), and controller profiles (`applyPads`).
- **No settings entries** exist for Winlator, GameNative or GameHub.

**Turnip GPU drivers** (`📄 core/AppsCatalog.java:229-265`, `Placements.java:1248-1309`):
- **Catalogue.** `apps.json` `drivers[]` lists driver zips with the chip names they support, and `driverPick` sets a default per handheld. Drivers are matched by chip-name prefix.
- **Where they go.** Each emulator is different:
  - Eden, HakuX, ARMSX2: `gpu_drivers/`, plus a config key.
  - PPSSPP: unzipped to `PSP/drivers/<name>`, plus `[Graphics] CustomDriver`.
  - Cemu: `customDrivers/<name>`.
  - Azahar: `gpu_drivers`.
- **Shared copy.** All zips are also copied to `/storage/emulated/0/GPU Drivers`.

**Installing APKs** (`📄 AdbLink.java:945-948`). The APK is copied to `/data/local/tmp`, installed with `pm install -r -g` (which also grants runtime permissions), and the copy is deleted. If verification blocks it, the system installer is the fallback (inferred: the method body did not decompile).

**Other emulator downloads.** The bundled catalogue has no hashes for the 21 emulator APKs. Firmware entries in `apps.json` `files[]` do carry sha256, and so does the app's own self-update.

## ROMs and portable packs

**Identifying ROMs** (`📄 core/GameSort.java:1078-1295`, `GameDb.java`). It tries, in order:
1. the file extension (weak extensions need the folder name to agree);
2. header magic for ambiguous types: SEGA at 0x100, PBP and ISO9660 markers, SYSTEM.CNF BOOT2 for PS2, and Dreamcast, Xbox and GameCube/Wii signatures;
3. CRC32 and filename lookups in the bundled `gamedb.bin`;
4. the folder name.

Files are moved into ES-DE folder names. Multi-file sets (cue, gdi, m3u) stay together. A move log makes the sort undoable. It generates no playlists.

**Moving a setup between devices** (`📄 core/Exporter.java`, `PathMap.java`, `TextPaths.java`). A `.ratb` file is a zip with:
- `manifest.json`: device facts, RetroArch package and roots, categories, cores, video driver
- `config/retroarch.cfg`
- `payload/<category>/`
- `emu/<pkg>.tar`: emulator data, made with `tar` over ADB
- `cores/<abi>/`

On export, absolute paths in cfg, lpl, opt, rmp and shader files become `{RA_INTERNAL}`, `{RA_ROOT}`, `{SD}` and `{EXT}` tokens. On import they are expanded with the target device's roots. SD-card UUID paths (`/storage/XXXX-XXXX`) become `{SD}`.

## Setup flow shape

- **Wizard pages:** Theme, Cores, Shaders, Overlays, Hotkeys, then a Review page (`📄 SetupStep.java`).
- **Run order** (`📄 SetupJob.java`):
  1. downloads (started alongside setup when ADB is connected)
  2. `beforeInstalls`: device tweaks
  3. `setUpOne` per system
  4. `afterInstalls`: launcher and home role
  5. `finishRun`
- **Progress.** One row per system, with state WAITING, DOWNLOADING, INSTALLING, SETTING, DONE, FAILED or SKIPPED and a detail string such as "The download didn't match".
- **Failures.** Each tweak catches its own failure and logs it, and the run continues. An interrupted run can resume.
- **No dry run.** The Review page is the only preview.

## How this maps to bootible's open questions

These are the open questions in [research-ayn-thor.md](research-ayn-thor.md) and [flows/provision-android-host.md](flows/provision-android-host.md), with what this app's code adds. 🧠 synthesis throughout. The app's behaviour is evidence of what works on stock firmware. It is not proof for the Thor specifically.

| Bootible question | What the app shows | Still unknown |
|---|---|---|
| Does wireless `adb pair` work on stock firmware, and does it survive reboots? | It relies on it for every AYN and Retroid device it supports. It re-enables `adb_wifi_enabled` itself after a reboot using `WRITE_SECURE_SETTINGS`. | Behaviour on the Thor itself |
| No AYN `settings` keys known | `com.odin.settings` presence plus `temp_abxy_layout_mode`, `flip_button_layout`, `no_create_gamepad_button_layout`; `performance_mode` and `fan_mode` are readable | Whether writing `performance_mode`/`fan_mode` works; the per-app screen-assignment keys |
| Can emulator configs be written without root? | Yes, as the ADB `shell` user under `Android/data/<pkg>/files`, followed by `chmod a+rwX` | Whether files survive emulator updates |
| Thor display geometry | `handhelds.json`: top 1920×1080, bottom 1240×1080, model aliases `AYN Thor`, `Thor` | The research doc's "3.92-inch bottom screen" came from a search summary; the resolution here is the app's catalogue, not a device read |
| Detecting the Thor from the host | Model string, plus the `com.odin.settings` package, plus resolution (`wm size`); chip from `getprop ro.soc.model` / `ro.board.platform` | The Thor's actual `ro.product.model` string |
| Getting cores into RetroArch | `CoreSideloadActivity` plus UDP `QUIT` on 55355; BIOS by md5 into `system/` | Over host ADB, `am start` with the same extra is the equivalent; untested |
| Changes the user didn't ask for | The app reverts only `stay_on_while_plugged_in`. `adb_allowed_connection_time 0`, DND, the home role and the phantom-process changes stay | n/a |
| Moving setups between devices | Path tokens plus key classes (SECRET, DEVICE_LOCAL dropped) | n/a |
| Drivers per chip | `socClasses` and `drivers[].socs` hold both marketing and board names | Which Turnip build suits the Thor's 8 Gen 2 |

## Gaps

- **Not run.** Every claim is from reading the code. Network traffic and on-device behaviour were not observed.
- **Partly decompiled.** `CoreInstaller.sideload`, `SetupJob.installFile` and parts of `startDownloads` failed to decompile, so the core-sideload extra and the installer fallback are inferred.
- **Live catalogues not fetched.** The online `apps.json` and `catalog.json` may differ from the bundled copies (newer devices, hashes, settings).
- **Vendor key meanings** come from how the code uses them, not from vendor documentation. Confirming them still needs the `settings list` diff on a Thor that [research-ayn-thor.md](research-ayn-thor.md) describes.
- **`QUERY_INSTALLED_CORES`** may exist only in some RetroArch builds; not checked against RetroArch source.
