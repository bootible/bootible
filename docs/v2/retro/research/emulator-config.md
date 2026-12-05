---
description: Where retro emulators keep config, BIOS and saves on Android and the Linux handheld OSes, community-recommended settings, a BIOS MD5 table, and how saves are synced.
tags: [emulators, retroarch, bios, md5, saves, syncthing, dolphin, duckstation, ppsspp, azahar, nethersx2, research, retro]
audience: { human: 40, agent: 60 }
purpose: { reference: 55, research: 45 }
---

# Emulator config, BIOS and saves

What a setup tool would need to know to drop config and BIOS files in the right place and check them. Researched December 2026; every path and setting is "verify at build time". bootible never ships or sources BIOS files; the hashes below are for **checking** files the user supplies.

Evidence: 📄 code or repo, 📚 official docs, 🧠 synthesis, 💭 secondary or unverified.

## Android config paths

| Emulator | Package | Config / data location | Source |
|---|---|---|---|
| RetroArch | `com.retroarch.aarch64` | `Android/data/<pkg>/files/retroarch.cfg`, or `/storage/emulated/0/RetroArch/` once it has all-files access. Per core: `config/<core>/<core>.cfg` and `.opt`. **Close RetroArch before writing**: it rewrites its config on exit. Its private shaders folder isn't writable, so point `video_shader_dir` at shared storage | 📚 libretro docs; 💭 [andornaut/til](https://github.com/andornaut/til) (Android 13, Retroid Flip 2) |
| Dolphin | `org.dolphinemu.dolphinemu` | `Android/data/<pkg>/files/Config/Dolphin.ini`, `GFX.ini` (default since 5.0-15348); legacy `/sdcard/dolphin-emu` | 📚 |
| NetherSX2 (Turnip) | `xyz.aethersx2.tturnip` | `files/bios` | 💭 |
| AetherSX2 | `xyz.aethersx2.android` | memcards, sstates | 💭 |
| ARMSX2 | — | A folder the user picks | 💭 |
| Azahar (3DS) | — | A SAF folder the user picks (Beta 16+) | 💭 |
| DuckStation | `com.github.stenzek.duckstation` | `Android/data/<pkg>/files` | 💭 |
| PPSSPP | — | User folder: `PSP/SAVEDATA`, `ppsspp.ini` | 📚 |
| Eden (Switch) | `dev.eden.eden_emulator` | `files/nand` | 💭 |
| Flycast | `com.flycast.emulator` | `files/data` | 💭 |
| Cemu | `info.cemu.cemu` | — | 💭 |
| Redream | `io.recompiled.redream` | `files/boot.bin` | 💭 |
| Vita3K | — | `ux0/<titleid>` | 💭 |
| melonDS | — | Saves next to the ROM | 💭 |

Writing into `Android/data` from a PC: Handheld Toolkit stages files to `/sdcard`, then runs `adb shell cp` and `chmod`. Reports of a direct `adb push` conflict (one says permission denied, another says it works). See [android-setup.md](android-setup.md#pushing-config-into-emulators).

## Linux OS paths

| OS | BIOS | Saves / states |
|---|---|---|
| ROCKNIX | `/storage/roms/bios` | `.config/retroarch/saves` (some builds save next to the ROM) |
| Batocera / Knulli | `/userdata/bios` | `/userdata/saves` |
| muOS | `MUOS/bios` | `MUOS/save/file/<core>`, `MUOS/save/state/<core>` |
| MinUI / NextUI | `BIOS/<SYS>/` | `Saves/<system>` |
| spruce | `BIOS/` | `Saves/saves`, `Saves/states/<core>` |
| Onion / Garlic | — | `Saves/CurrentProfile/...` |
| TrimUI stock | `RetroArch/.retroarch/system` | `RetroArch/.retroarch/{saves,states}` |
| Anbernic stock | — | `/saves_RA/Roms/<system>` |

Sources: each OS's docs (📚), see [linux-handheld-os.md](linux-handheld-os.md).

## Community-recommended settings

From the Retro Game Corps Android starter guide (changelog 10 Feb 2026) and Thor dual-screen guide (27 Oct 2025). These are one reviewer's choices, not defaults. 💭

| Emulator | Settings |
|---|---|
| RetroArch | Nightly aarch64 build; N64 input poll EARLY through a content-directory override |
| DuckStation | 3x–5x resolution, PGXP on, Analog controller, widescreen = aspect ratio + hack, CHD images |
| PPSSPP | OpenGL then Vulkan, 3x/4x, combo map Exit = SELECT+START |
| Dolphin | Hybrid ubershaders, compile shaders before starting, Immediately Present XFB, VBI skip, RVZ images; no BIOS |
| NetherSX2 | Build 3668; MTVU off on devices with two big cores |
| ARMSX2 2.9.x | Data on SD; native then 2x; SGSR on Snapdragon; Adreno 830 system driver |
| Azahar | Convert `.3ds` to `.cci`; Vulkan, async shaders, 4x, Disable Right Eye. Thor: Single Screen, Secondary = Bottom |
| melonDS (SapphireRhodonite fork) | OpenGL 4x; Internal = Top, External = Bottom |
| Cemu fork | Wii U GamePad, External Pad Screen |
| DraStic | Thor i18n build; border 14–15% |
| Eden | Turnip driver; install `prod.keys`, then firmware |

- **Dual-screen orientation differs by device:** on the Thor the **top** screen is primary; on the AYANEO Pocket DS and Retroid dual-screen devices it's the reverse. 💭
- From Joey's troubleshooting page: a black screen usually means switching Vulkan/OpenGL (Snapdragon 8 Elite needs Vulkan for many cores); stutter means trying another custom GPU driver. 💭 [joeysretrohandhelds.com](https://joeysretrohandhelds.com/resources/retro-handheld-troubleshooting-common-problems-fixes/)

## BIOS MD5 table

From the libretro `System.dat`; RetroArch looks in its `system/` folder. 📄 [libretro-database](https://github.com/libretro/libretro-database)

| System | File | MD5 | Required? |
|---|---|---|---|
| PS1 | `scph1001.bin` | `924e392ed05558ffdb115408c263dccf` | One PS1 BIOS needed |
| PS1 (JP) | `scph5500.bin` | `8dd7d5296a650fac7319bce665a6a53c` | |
| PS1 (US) | `scph5501.bin` | `490f666e1afb15b7362b406ed1cea246` | |
| PS1 (EU) | `scph5502.bin` | `32736f17079d0b2b7024407c39bd3050` | |
| PS1 | `PSXONPSP660.bin` | `c53ca5908936d412331790f4426c6c33` | |
| PS1 | `ps1_rom.bin` | `81bbe60ba7a3d1cea1d48c14cbcc647b` | |
| PS2 | any dump | no fixed hash | `system/pcsx2/bios`, lowercase; LRPS2 isn't on ARM |
| Saturn | `sega_101.bin` | `85ec9ca47d8f6807718151cbcca8b964` | |
| Saturn | `mpr-17933.bin` | `3240872c70984b6cbfda1586cab68dbe` | |
| Dreamcast | `dc/dc_boot.bin` | `e10c53c2f8b90bab96ead2d368858623` | Optional (HLE) |
| GBA | `gba_bios.bin` | `a860e8c0b6d573d191e4ec7db1b1e4f6` | Optional (`mgba_use_bios`) |
| GB | `gb_bios.bin` | `32fbbd84168d3482956eb3c5051637f5` | Optional |
| GBC | `gbc_bios.bin` | `dbfce9db9deaa2567f6a84fde55f9680` | Optional |
| SGB | `sgb_bios.bin` | `d574d4f9c12f305074798f54c091a8b4` | Optional |
| NDS | `bios7.bin` | `df692a80a5b1bc90728bc3dfc76cd948` | |
| NDS | `bios9.bin` | `a392174eb3e572fed6447e956bde4b25` | |
| NDS | `firmware.bin` | `e45033d9b0fa6b0de071292bba7c9d13` | Optional |
| PC Engine CD | `syscard3.pce` | `38179df8f4ac870017db21ebcbf53114` | |
| Sega CD (US) | `bios_CD_U.bin` | `2efd74e3232ff260e371b99f84024f7f` | |
| Sega CD (EU) | `bios_CD_E.bin` | `e66fa1dc5820d254611fdcdba0662372` | |
| Sega CD (JP) | `bios_CD_J.bin` | `278a9397d192149e84e820ac621a8edd` | |
| Neo Geo | `neogeo.zip` | `00dad01abdbf8ea9e79ad2fe11bdb182` | |
| 3DO | `panafz1.bin` | `f47264dd47fe30f73ab3c010015c155b` | |

No BIOS needed: N64, GameCube/Wii, PSP, 3DS, Wii U (`.wua`). Switch needs `prod.keys`. Vita downloads its firmware in the app. 📚

The GB/GBC/SGB filenames above follow libretro's naming; the agent report gave hashes without them, so check the filenames against `System.dat` before using them.

Machine-readable sources for a checker:
- libretro `System.dat` (name, size, MD5, SHA1).
- RetroDECK's `component_manifest.json` (name, MD5, Required / at least one of / Optional). 📄
- Handheld Toolkit's `bios.json`; it accepts PS1/PS2 files whose hash misses by checking size and a Sony marker. 📄 research-handheld-toolkit.md
- Batocera's EmulationStation BIOS check.

🧠 A "wrong BIOS files" failure came up in a transcript (RetroArch refusing to start); muOS 2606 cores now refuse to start without their BIOS. A hash check on the PC catches both before the card goes in.

## Saves and sync

- **Syncthing / Syncthing-Fork** with the PC as hub is the usual pattern: sync `.srm` saves, not states; keep ROM names identical on every device (a renamed ROM orphans its save). 💭 Retro Game Corps (Aug 2024)
- Scoped storage hides some emulators' save folders from Syncthing (Eden, DuckStation); reaching them needs root. 💭
- Knulli ships Syncthing (port 8384); muOS has Syncthing under Web Services. 📚
- RetroArch Cloud Sync supports WebDAV and iCloud; Android support is unclear. 💭
- **Grout** (RomM client) runs on NextUI, Knulli, MinUI, muOS and TrimUI. 💭
- 1Retro offers cloud sync (Time Extension, Sep 2026). 💭
- Gotchas: force-closing or losing power can corrupt saves; mGBA appends 16 bytes of RTC to Emerald saves (128.02 KB) and the clock can drift; spruce uses a different SNES core (Supafaust), so saves may not move cleanly. 💭

## RetroAchievements

- Enabled in each emulator's settings (RetroArch: Settings > Achievements). Hardcore mode turns off save states, rewind, slow motion and cheats. 📚 [libretro docs](https://docs.libretro.com/guides/retroachievements/)
- Supported in PPSSPP 1.16+ and NetherSX2 1.8+. 💭
- Credentials are entered per emulator. Handheld Toolkit treats the `cheevos` keys as secrets. 📄

## Config packs that already exist

| Pack | What | Licence |
|---|---|---|
| Handheld Toolkit | `apps.json` (38 settings), `bios.json`, `handhelds.json` (103 devices) at `ryanretro.com/static/ratransfer/` | Unknown |
| RJNY Obtainium Emulation Pack (+ Joey's fork) | Obtainium import of emulator sources | Not checked |
| EmuReady | Crowdsourced per-device settings with an API | GPL-3.0 |

## Not determined

- Config formats for Azahar, ARMSX2 and NetherSX2 (would need their source).
- Whether ES-DE or RetroArch config written before first launch is kept or overwritten.
- RetroArch Cloud Sync on Android.
