---
description: Retro frontends on Android, Linux handheld OSes and PC — licence, distribution, where their config lives, and which ones a PC can pre-seed with files.
tags: [frontends, es-de, daijisho, beacon, neostation, cocoon, pegasus, launchbox, gamelist, research, retro]
audience: { human: 50, agent: 50 }
purpose: { research: 75, reference: 25 }
---

# Retro frontends

A frontend is the launcher that lists games and starts the right emulator. For bootible the question is which frontends a PC can set up by writing files, and which only set themselves up through their own first-run screens. Researched December 2026; versions are "verify at build time".

Evidence: 📄 repo or release API, 📚 official docs, 🧠 synthesis, 💭 secondary or unverified.

## Android

| Frontend | Licence / price | Distribution | Config and seeding | Source |
|---|---|---|---|---|
| **ES-DE** 3.5.0 (2026-09-30) | Desktop open source; **Android build paid and partly closed** | Patreon, Galaxy Store (`org.es_de.frontend.galaxy`), AppGallery; not Play | XML in `/ES-DE/` on shared storage: `es_settings.xml`, `custom_systems/es_systems.xml`, gamelists, `downloaded_media`. ROMs default to `/ROMs`. Survives uninstall | 📚 [es-de.org](https://es-de.org), ES-DE Android docs |
| **Daijisho** | Closed app; its GitHub repo (MIT) holds only assets and the `platforms/` JSON the app downloads | Play + GitHub APK; `com.magneticchen.daijishou` | Platform JSON import; SkraperUI or ScreenScraper writing `gamelist.xml` | 📄 repo |
| **Beacon** | About $3 | Play; `com.radikal.gamelauncher` | ScreenScraper + SteamGridDB; no import or export documented | 📚 |
| **NeoStation** | GPL-3.0. Launched closed in late 2025; the source went public on GitHub on 28 Apr 2026 | GitHub Releases (arm64 + armv7 APKs, not marked pre-release; v1.0.0-rc.2 on 22 Nov 2026), Obtainium, website; package `com.neogamelab.neostation` (`android/app/build.gradle.kts`) | First-run wizard (user-data folder, ROM root); imports ES-DE metadata; NeoSync | 📄 [misobadev/neostation-frontend](https://github.com/misobadev/neostation-frontend); 💭 transcript |
| **Jump** (Ryan Retro, who also makes Handheld Toolkit) | $3 one-off | Patreon only; package `com.ryanretro.jump` (read from the 1.9.1 APK's manifest) | Grid, Shelf, Tower and Case views; built-in box, cart and disc art scraper (ROM names must match titles); several folders per console; dual screen incl. Thor. No config or import format found | 📄 APK; 💭 [Retro Dodo](https://retrododo.com/retro-youtuber-announces-a-cool-new-emulation-frontend-called-jump/), [HeldGames](https://heldgames.com/guides/jump-android-frontend) |
| **iiSU** | Alpha v0.0.5 (2026-02-03); founder stepped down, about $5K of donations refunded | `com.iisulauncher` | Dual-screen focus; links ES-DE metadata; RomM experimental | 💭 |
| **Cocoon** (CocoonFE) | Free | GitHub only; 3.0 (2026-07-18) to 3.11 (Oct 2026) | Dual-screen; LaunchBox/IGDB/HLTB scraping; "Enhanced Device Access" works on Thor, Odin 3, RP4 Pro | 📄 releases |
| **Pegasus** | Open source; slow (last weekly #38, 2024-10-05) | GitHub | File-based metafiles; launch lines are user-written `am start`; reads ES gamelists | 📄 |
| **LaunchBox for Android** 1.22 (2026-05-28) | Free to 100 games, then a one-off premium | Direct APK | **"Export to Android" from Windows LaunchBox**: the only first-party PC-to-device pipeline found | 📚 |
| Console Launcher ($5), RESET Collection (`com.retroloungelab.resetcollection`), Titanius | — | — | Not researched in depth | 💭 |

### ES-DE details that matter to a setup tool

- Its bundled Android `es_find_rules.xml` lists **106 emulators** as package/activity pairs (RetroArch: `com.retroarch.aarch64`, `com.retroarch.ra32`, `com.retroarch`, activity `RetroActivityFuture`). `es_systems.xml` launch commands carry intent extras (`%EXTRA_LIBRETRO%`, `%ACTION%`, `%DATA%=%ROMSAF%`). 📄
- Emulators need FileProvider or SAF folder grants before ES-DE can launch them, and those grants go through the device's picker (see [android-setup.md](android-setup.md#storage-and-permissions)).
- There is no `ESDE_APPDATA_DIR` override on Android. ROMs on an SD card: create the folder there and delete the empty default. 📚
- Scrapers: ScreenScraper, TheGamesDB.
- Dual screen: "Launch games on other screen". The Odin 2 reportedly misreports two screens. A third-party "ES-DE Second Screen Companion" exists. 💭
- **Not determined:** the exact `es_settings.xml` path on Android, and whether a pre-written config skips onboarding.

## Linux handheld OSes

- **Knulli / Batocera** EmulationStation: per-system overlays as `es_systems_<name>.cfg` in `/userdata/system/configs/emulationstation/`; the default emulator per system is set in `batocera.conf` (`cps1.emulator=libretro`, `cps1.core=fbneo`). 📚 [Batocera wiki](https://wiki.batocera.org/emulationstation:customize_systems)
- **muOS**: its own launcher; themes, friendly names, folder launch files and core assignment. 📚
- **NextUI / MinUI**: folder-driven (`Roms/<system>/`). NextUI's licence is PolyForm Noncommercial since 2026-08-15. 📚
- **ArkOS** v2.0 (2025-07-31) was its last release; dArkOS continues it (v08272026 per a secondary source). 💭

See [linux-handheld-os.md](linux-handheld-os.md) for where each OS keeps ROMs, BIOS and config.

## PC

ES-DE desktop (free, open source); Playnite; Steam ROM Manager (`userConfigurations.json`). 📚

## What a PC can seed

🧠 Synthesis across the above:

| Seedable by writing files | Through an export or import | Only through the app's own setup |
|---|---|---|
| ES-DE (XML), Pegasus (metafiles), Knulli/Batocera (`.cfg`, `batocera.conf`) | LaunchBox (Windows export), Daijisho (platform JSON import) | NeoStation, Beacon, iiSU, Cocoon, Jump (no documented seed path) |

- The two central launch-definition sets are ES-DE's XML and Daijisho's platform JSON.
- **ES-DE's `gamelist.xml` plus `downloaded_media` is the de facto interchange format**: Pegasus, NeoStation and iiSU all read it.

## Not determined

- ES-DE Android's `es_settings.xml` path and whether seeding bypasses onboarding.
- NeoStation's config format (its source is public, so this is readable).
- How Jump finds emulators, and whether it has any import format.
- Whether Daijisho's platform import can be fired from ADB.
- Config formats for Cocoon, Beacon and Console Launcher.
