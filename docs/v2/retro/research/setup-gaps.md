---
description: What retro handheld owners actually get stuck on, and the adjacent areas a setup tool could cover — preflight checks, ROM hacks and patching, legal game sources, PC games and streaming on Android, and the tools bootible would sit beside.
tags: [pain-points, preflight, rom-hacks, patching, homebrew, dumping, streaming, droiddeck, emudeck, competitors, research, retro]
audience: { human: 60, agent: 40 }
purpose: { research: 85, reference: 15 }
---

# Setup gaps and adjacent areas

The other docs in this folder cover the main setup path. This one covers what owners get stuck on and what sits around that path. Researched December 2026. Reddit wasn't reachable, so the pain points below are **unranked**: they show what goes wrong, not how often.

Evidence: 📄 repo, 📚 official docs, 🧠 synthesis, 💭 secondary or unverified.

## Common problems

From Joey's Retro Handhelds troubleshooting page and the RG35XX guide. 💭 [joeysretrohandhelds.com](https://joeysretrohandhelds.com/resources/retro-handheld-troubleshooting-common-problems-fixes/)

| Symptom | Usual causes |
|---|---|
| Games missing | Wrong folder; `.zip`/`.7z` not supported by that emulator; disc formats (cue/bin, chd, iso) |
| Game won't launch | Missing BIOS (PS1), missing core, corrupt ROM |
| Black screen | Wrong renderer (Snapdragon 8 Elite needs Vulkan for many cores) |
| Stutter | GPU driver; try another custom driver |
| Lost or broken saves | Force-close or power loss; bad ROMs from the bundled card; moved saves whose names don't match the ROM |
| Device won't boot | Failing SD card (Linux devices); a theme or update to undo |
| No Wi-Fi | Many budget Linux devices are 2.4 GHz only |
| Odd launch failures after copying from a Mac | macOS dot-files (`._*`); fix with `dot_clean` |

- Back up the bundled SD card before changing anything; its contents often can't be re-downloaded.
- Advice on FAT32 vs exFAT conflicts between sources.

🧠 Most of these can be checked on the PC before the card goes in: card health, filesystem, file extensions per system, BIOS hashes, a backup of the stock card, a 2.4 GHz warning, dot-file cleanup.

## ROM hacks and patching

- Hacks are distributed as patches (IPS, UPS, BPS, xdelta) and need the **exact base ROM**. 📚
- **UniPatcher** (F-Droid, GPL-3.0) patches on Android and checks the base. 📄
- **PokeDaisy** (v1.3) is a dual-screen GBA Pokémon app for AYN devices that scans the GBA ROM folder; it supports hacks such as Unbound and Seaglass. 💭
- No desktop tool was found that hashes the base, applies the patch and writes the result to a handheld in one step.
- The legality of distributing or linking patches: no authoritative source found. bootible's north star says it "never links" to game content, so whether patches count is Gavin's call.

## Legal game sources

- **Homebrew:** itch.io's homebrew collection ([itch.io/c/946102/homebrew](https://itch.io/c/946102/homebrew)); MAME's free ROMs; GOG for PC games. 📚
- **Dumping your own cartridges:** GB Operator (Epilogue), GBxCart RW, Retrode, INLretro; the Analogue Pocket can dump too (Time Extension, Dec 2025). 💭
- Retro Game Corps' legal guide (US-centric, July 2022) calls dumping your own games "legally defensible" but untested in court. 💭
- **NZ law on dumping your own games was not researched.** The Copyright Act has format-shifting and backup provisions that may apply; not checked.

## PC games and streaming on Android

- **DroidDeck** runs Valve's ARM64 Steam client on Android: no root, Adreno 730+, Android 9+, needs the child-process restriction off (bootible's Android plan already handles that). v0.3.0 added Deck controller emulation, GPU driver management, frame generation and Decky; PCGuide reports v0.3.2. 💭 Notebookcheck, PCGuide
- **GameNative** (Steam, Epic, GOG), **Winlator**, and **GameHub** (closed source) run Windows games. 💭
- **Apollo / Artemis** (Sunshine/Moonlight forks) for streaming from a PC were praised in a transcript. Moonlight pairing needs a PIN entered on the host. 💭
- See [android-setup.md](android-setup.md#from-the-transcripts) for DroidDeck's setup steps.

## Tools bootible would sit beside

| Tool | What it does | Platforms | Licence |
|---|---|---|---|
| **EmuDeck for Android** | Windows app with an Android tab, sets up over USB debugging; open beta from 24 Mar 2026 (per DROIX) | Android (from Windows) | Patreon-funded |
| EmuTran ([mayusi/EmuTran](https://github.com/mayusi/EmuTran)) | On-device setup through Shizuku; Retroid Pocket 6 only; early | Android | MIT |
| Handheld Toolkit | On-device app that ADBs to itself; config, BIOS, device settings | Android | Unknown |
| RetroDECK | Self-contained emulation Flatpak | Linux | — |
| SpruceOS Installer | Formats, downloads and installs spruce to an SD card | Linux handhelds (from PC/Mac/Linux) | — |
| ModMii | Prepares an SD card for a Wii softmod | Wii (from Windows) | — |

🧠 **EmuDeck for Android is the closest competitor**: a desktop app setting up an Android handheld over USB debugging. No tool was found that covers Linux handheld SD cards, Windows handhelds, SteamOS and Android from one desktop app.

## Not determined

- How often each problem happens (no Reddit access).
- The legality of patch distribution, and NZ law on dumping your own games.
- Whether Artemis pairing or the DroidDeck toggle can be automated.
- Odin Tools; netplay, overlays and TV-out.
