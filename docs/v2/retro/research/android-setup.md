---
description: Setting up an Android retro handheld from a PC over ADB — vendor settings per device family, sideloading under Google's developer verification, storage and permissions, pushing config into emulators, and wireless pairing.
tags: [android, adb, sideloading, developer-verification, obtainium, storage, retroid, ayn, anbernic, ayaneo, research]
audience: { human: 45, agent: 55 }
purpose: { research: 70, reference: 30 }
---

# Setting up an Android retro handheld from a PC

bootible drives Android handhelds over ADB: it reads the device, installs APKs with `adb install -r -g`, opens Play Store pages and writes vendor settings. This doc extends [research-ayn-thor.md](../../research-ayn-thor.md) and [research-handheld-toolkit.md](../../research-handheld-toolkit.md); read those first for the AYN settings keys and how Handheld Toolkit works. Researched December 2026.

Evidence: 📄 code or repo docs, 📚 official docs, 🧠 synthesis, 💭 secondary or unverified.

## Google's developer verification does not cover ADB installs

- Google's FAQ says: "As a developer, you are free to install apps without verification with ADB", and the 24-hour wait of the "advanced flow" "does not apply to ADB installs". 📚 [FAQ](https://developer.android.com/developer-verification/guides/faq)
- Timeline: the APIs and the advanced flow launched in August 2026. From 30 Sep 2026, enforcement covers installs from participating stores in Brazil, Indonesia, Singapore and Thailand, on certified Android 8+ phones and tablets. Global rollout is planned for 2027. Sideloads and other stores are not affected yet. 📚 [developer.android.com/developer-verification](https://developer.android.com/developer-verification)
- The advanced flow, for users installing unregistered apps on the device: developer mode, a "you're not being coached" check, restart, **wait a day**, authenticate, then allow installs for 7 days or indefinitely. There is no ADB command to skip the wait. 📚 [Google blog, Mar 2026](https://android-developers.googleblog.com/2026/03/android-developer-verification.html)
- Not found: what happens on uncertified devices. Many Chinese-market handhelds may ship uncertified (💭, not checked per device).

🧠 Once enforcement goes global, installing over ADB from the PC stays unaffected. **On-device updaters** (Obtainium, F-Droid clients) updating unregistered apps would need the advanced flow, because they aren't ADB.

## Sideloading details

- **Restricted settings (Android 13+).** Apps installed outside a store can't be given accessibility or notification-listener access until the user taps "Allow restricted settings". Apps installed through a session-based installer are exempt. 📚 [bayton.org](https://bayton.org/android/android-13-restricted-permissions/)
  - A report says `appops set <pkg> ACCESS_RESTRICTED_SETTINGS allow` over ADB unlocks it. 💭 [F-Droid issue](https://gitlab.com/fdroid/fdroidclient/-/issues/2680)
  - 🧠 Not checked whether `adb install` counts as a session install.
- **Obtainium can be pre-filled, one tap per batch.** `obtainium://app/<url-encoded JSON>` and `obtainium://apps/<JSON array>` add apps; the minimum fields are `id`, `url`, `author` and `name`. Obtainium shows a confirmation dialog first. 📚 [Obtainium deep links](https://wiki.obtainium.imranr.dev/deep_links/)
  - 🧠 A PC could fire one with `adb shell am start -a android.intent.action.VIEW -d "obtainium://apps/…"`. Untested.
  - The full import/export file format wasn't found.
  - The community "Obtainium Emulation Pack" ([RJNY](https://github.com/RJNY/Obtainium-Emulation-Pack); [Joey's fork](https://github.com/JoeysRetroHandhelds/joeys-obtainium)) is an Obtainium import of emulator sources, with a dual-screen variant. Licence not checked.
- **Split APKs** (APKM/XAPK, `install-multiple`): not researched. bootible's catalog picks single-APK assets.

## Storage and permissions

- "All files access" (`MANAGE_EXTERNAL_STORAGE`) is an appop and can be granted over ADB: `adb shell appops set --uid <pkg> MANAGE_EXTERNAL_STORAGE allow`. `pm install -g` covers ordinary runtime permissions but not this one. 📚 [Android docs](https://developer.android.com/training/data-storage/manage-all-files)
- Even with all-files access, apps can't reach other apps' `Android/data` or `Android/obb`. That limit is on apps; the ADB shell is a separate question (next section). 📚 same
- SAF folder grants (the "pick a folder" screens many emulators and frontends show) need the user to tap through a picker. No ADB route was found. 💭
- Handheld Toolkit grants all-files access over ADB to itself and RetroArch, then creates `/sdcard/RetroArch/{config,saves,states,system}`. 📄 research-handheld-toolkit.md

## Pushing config into emulators

- **The route that works on Android 13 handhelds** is Handheld Toolkit's: as the shell user, copy into `/storage/emulated/0/Android/data/<pkg>/files`, then `chmod a+rwX`. Dolphin falls back to `/storage/emulated/0/dolphin-emu` when that folder has `Config/`. 📄 research-handheld-toolkit.md (decompiled, not run on a device)
- Other reports conflict, so treat these as open:
  - A direct `adb push` into `Android/data` reportedly fails on Android 11 and works on 13. 💭
  - Staging to `/sdcard` then `adb shell cp` is the common workaround. 💭
  - One unverified report says Android 16 blocks even `run-as` and Shizuku copies into `Android/data`. 💭 [dev.to](https://dev.to/devrayat000/i-bought-my-phone-but-android-16-owns-my-data-the-death-of-non-root-access-4bf1)
- `run-as` only works for debuggable apps. 💭
- Android deletes `Android/data/<pkg>` when the app is uninstalled. 💭
- The AYN Thor and most Retroid devices run Android 13. 📚

## Vendor settings by device family

| Family | Settings app / mechanism | What's known | Source |
|---|---|---|---|
| AYN (Odin 2, Thor) | `com.odin.settings`; `settings` system keys | `temp_abxy_layout_mode`, `flip_button_layout`, `no_create_gamepad_button_layout`. Performance and fan mode are readable only. Thor aliases "AYN Thor" / "Thor"; 1920x1080 top, 1240x1080 bottom; USB VID 8224 | 📄 Toolkit doc |
| Retroid (Pocket 5/6, Mini, Classic, Flip 2) | `com.rp.settings` | Same layout keys, plus refresh rate pinned to max, floating icon off, `force_landscape 1`, joystick lights off. USB VID 8226. Pocket 6 = Snapdragon 8 Gen 2, Android 13, with official LineageOS | 📄 Toolkit doc; 📚 [LineageOS](https://wiki.lineageos.org/devices/RP6/install/) |
| Anbernic Android (RG556, RG406H/V, RG557, RG476H) | Unknown | RG556/RG406H use the Unisoc T820; the "RG Home" launcher replaced RG Launcher (Jul 2026); firmware is flashed with Anbernic's own tool | 📚 [Android Authority](https://androidauthority.com/anbernic-software-update-t820-handhelds-3685149/), [Anbernic downloads](https://win.anbernic.com/download_data/529.html) |
| AYANEO Pocket | AYASettings / AYASpace; ABXY swap goes through a `custom_function` binder call, not `settings` | No keys found | 📄 Toolkit doc; 💭 [DROIX](https://droix.net/knowledge-base/en-gb/article/ayaneo-pocket-s/) |
| Mangmi | `setprop persist.vendor.mangmi.isxbox` | | 📄 Toolkit doc |

`Build.MODEL` strings for most of these were not found. The cheapest source is a capture session on a real device, or Handheld Toolkit's live `handhelds.json` (103 devices) at `ryanretro.com/static/ratransfer/` (not fetched).

## Wireless ADB

- Pairing uses mDNS: `_adb-tls-pairing._tcp` for the pairing port, `_adb-tls-connect._tcp` for the connection. 📄 Toolkit doc
- On the device: tap Build number about ten times, turn on Wireless debugging ("always allow on this network"), then "Pair device with pairing code". Replying to the pairing code from the notification needs notification permission first. 💭 (DroidDeck transcript)
- Unknown: whether pairing survives reboots on the Thor or Retroid, and whether the screen must stay on.

## From the transcripts

- **DroidDeck** v0.3.0, tested on Odin 2 Portal and Retroid Pocket 6:
  - Setup: GitHub APK (about 30 MB), turn off "Restrict child processes", grant file and notification access, tap "Fix it for me", pair Wireless debugging. bootible's Android plan already sets the child-process limit.
  - First launch downloads about 1 GB of runtime plus Proton, defaults to 720p, and often fails the first time.
  - Source: Retro Game Corps transcript; [Notebookcheck](https://www.notebookcheck.net/DroidDeck-0-3-0-brings-Steam-Deck-style-controls-and-frame-generation-to-Android-as-Steam-startup-falls-from-31-to-6-seconds.1414466.0.html).
- **NeoStation:** installed from Obtainium or its website. Its first-run wizard asks for a user-data folder (keep it outside `Android/`), permissions, a ROM root folder and an ES-DE metadata import, then has logins for RetroAchievements (username plus API key) and ScreenScraper. 💭 transcript
- **Thor:** the bottom screen is a 60 Hz panel driven at 120 Hz, which causes tearing; there is a built-in Xbox/Nintendo button-layout toggle. 💭 transcripts

## Not determined

- Vendor keys and model strings beyond AYN and Retroid.
- Whether shell copies into `Android/data` still work on Android 14–16 handheld firmware.
- Obtainium's import file format; Play Protect behaviour on ADB installs; split APKs.
- Whether `ACCESS_RESTRICTED_SETTINGS` over ADB works.
- Any ADB route to pre-grant SAF folders.
