---
description: The Linux retro handheld OSes (muOS, Knulli, ROCKNIX, NextUI/MinUI, spruce, Onion…), which devices they run on, how each is installed, what a PC can set on the card before first boot, how they update, and their footguns.
tags: [linux, muos, knulli, rocknix, nextui, minui, spruce, onion, host-media-prep, research, retro]
audience: { human: 50, agent: 50 }
purpose: { research: 70, reference: 30 }
---

# Linux retro handheld OSes

bootible's model for these devices is host-media-prep: write the microSD on the PC, then the user puts it in. This doc surveys the OSes that model would write. It extends [trimui-brick.md](../findings/trimui-brick.md) and corrects it where noted. Researched December 2026; every version is "verify at build time".

Evidence: 📄 repo or release API, 📚 official docs, 🧠 synthesis, 💭 secondary.

## Corrections to the TrimUI Brick findings

- **Knulli moved repo.** `knulli-cfw/distribution` was archived on 16 Jun 2026 after Gladiator II. Releases are now in [knulli-cfw/knulli-linux](https://github.com/knulli-cfw/knulli-linux). The Scarab release (20260511) includes a Brick image, `knulli-a133-trimui-brick-scarab-20260511.img.gz`. 📄
- **spruceOS supports the Brick** from v4.6.0 (2026-11-07), via oakMOSS. 📄 [releases](https://github.com/spruceUI/spruceOS/releases)
- **NextUI changed licence** from GPL-3.0 to PolyForm Noncommercial 1.0.0 on 2026-08-15. 📚 [LoveRetro/NextUI](https://github.com/LoveRetro/NextUI)
- CrossMix: v1.3.0 is still the latest confirmed release, still marked not compatible with the Brick. 📄

## Which OSes are alive

| OS | State | Latest seen | Where releases are | Licence |
|---|---|---|---|---|
| muOS | Alive | 2606.0 "Andromeda" on the site; a `2612_SUPERNOVA` tag (2026-11-29) with one RG35XX-H image | Gofile, MEGA, Filen and torrents; a partial GitHub mirror at [MustardOS/release](https://github.com/MustardOS/release) | Code GPL-3.0; site CC BY-NC |
| Knulli | Alive | Scarab 20260511 | GitHub Releases, `.md5` and `.sha256` per image | Batocera fork; brand CC BY-NC-SA, non-commercial, device makers can't bundle it without permission |
| ROCKNIX | Alive | 20261101 (stable releases are infrequent) | [GitHub Releases](https://github.com/ROCKNIX/distribution/releases), `.sha256` per image; OTA in the OS | Not checked |
| NextUI | Alive | v6.15.0 (2026-10-13) | GitHub Releases | PolyForm Noncommercial |
| MinUI | Slow | 20251127-1 | GitHub Releases | Not checked |
| spruceOS | Alive | v4.6.0 (2026-11-07) | GitHub Releases: full `.7z` plus OTA deltas | Has a LICENSE file; type not checked |
| Onion (Miyoo Mini/Mini+) | Slow | Tag `latest` is **v4.4.0-beta** (2026-01-21); last stable v4.3.1-1 (2024-06-24) | GitHub Releases | GPL-3.0 |
| ArkOS | Archived 30 Dec 2025 | — | — | — |
| dArkOS (ArkOS successor) | Alive, release state unclear | — | — | — |
| JELOS | Dead; became ROCKNIX | — | — | — |

Not determined: AmberELEC, GarlicOS, Koriki, Batocera's own handheld builds.

Sources: GitHub release APIs for each repo (📄); [muos.dev](https://muos.dev), [knulli.org](https://knulli.org/play/install/), [rocknix.org](https://rocknix.org/play/install/), [NextUI docs](https://nextui.loveretro.games/getting-started/installation/), [spruce wiki](https://github.com/spruceUI/spruceOS/wiki/01.-Installation-Instructions), [Onion docs](https://onionui.github.io/docs/installation) (📚).

🧠 Everything alive except muOS publishes on GitHub Releases, so versions, asset names and hashes are machine-readable. muOS has no stable direct download URL.

Asset naming: `knulli-<soc>-<device>-<codename>-<date>.img.gz`, `ROCKNIX-<SoC>.aarch64-<date>[-variant].img.gz`, `MustardOS_<DEVICE>_<release>.img.xz`, `NextUI-<date>-0-{all,base,extras}.zip`. 📄

## Which devices each runs on

| Device family | Knulli | muOS | ROCKNIX | NextUI / MinUI | spruce |
|---|---|---|---|---|---|
| Anbernic H700: RG28XX, RG34XX, RG35XX Plus/H/Pro/SP/2024, RG40XX, RGCubeXX | Yes, one image per model | Yes | Yes (DDR3 and DDR4 variants) | NextUI via `dmenu.bin` over stock | Over a TF1 base OS |
| TrimUI Brick, Smart Pro (+ Smart Pro S) | Yes | Yes since 2508 | No evidence | Yes, incl. Brick Pro | Brick |
| Miyoo Flip | Yes, after device prep | ? | ? | ? | ? |
| Miyoo Mini / Mini+ | No | No | No | MinUI historically | No (Onion is the main option) |
| Miyoo A30 | ? | ? | ? | ? | Yes |
| Powkiddy and RK3326 clones (R36S, RGB30, V90S…) | Many | ? | Yes | No | Some |
| Retroid Pocket 5 / Flip 2 / Mini | Yes (SM8250), after device prep, split 7z image | No | ? | No | No |
| Anbernic RG DS, RG Vita Pro | ? | ? | Yes 💭 | No | No |

"?" means no evidence either way, not unsupported.

## How each installs

| OS | Method | Card | First boot |
|---|---|---|---|
| muOS | Flash an `.img.gz`/`.xz` image. Raspberry Pi Imager, Rufus or USBImager; **not Balena Etcher** (bad flashes) | 16 GB minimum; optional SD2 for saves | Setup menus, then a Factory Reset that looks hung: wait 5–10 minutes |
| Knulli | Flash an image; multi-part `.7z.001/.002` need 7-Zip first | Only the BATOCERA partition is FAT32 and visible to Windows. SHARE (exFAT) **expands on first boot**, so games can't go on before then. Windows offers to format the Linux partitions: refuse | Install runs on first boot; leave any second SD out |
| ROCKNIX | Flash an image; a ROCKNIX Image Burner for Windows exists | OS partition is ext4; a second SD of any filesystem is detected as game storage | Installs, reboots; some devices need boot order set to SD |
| NextUI / MinUI | Extract the zip to the card root (keep `MinUI.zip` zipped) | FAT32 or exFAT, **MBR not GPT** | Installer runs on first boot, then power on again |
| spruceOS | Extract the 7z to a FAT32 card; the cross-platform **SpruceOS Installer** formats, downloads and installs | FAT32; two cards on some devices (TF1 base OS, TF2 spruce) | On the Pocket AIS a one-time setup **writes internal storage and the bootloader** |
| Onion | Extract | — | Stock firmware prerequisites (below) |

🧠 The SpruceOS Installer already does what bootible's host-media-prep does for one OS, and is the closest existing analogue.

## What a PC can set before first boot

| | muOS | Knulli | ROCKNIX | spruce | NextUI |
|---|---|---|---|---|---|
| Wi-Fi | GUI only | `wifi2/wifi3` keys in `SHARE\system\knulli.conf`, which exists only after first boot | GUI only | **`multipass.cfg` at the card root**: up to 5 networks, clear text, deleted once read; A30 is 2.4 GHz only | Not documented |
| BIOS | `MUOS/bios` (+ BIOS Checker) | `/userdata/bios` | `/storage/roms/bios` | `BIOS/` | `BIOS/<SYS>/` |
| ROMs | `ROMS`, any folder names (System Finder maps them) | `/userdata/roms/<code>`, lowercase | — | — | `Roms/<system>/` |
| Emulator / RetroArch config | On the system partition: a reflash wipes it | `batocera.conf` / `knulli.conf` (e.g. `cps1.emulator=libretro`, `cps1.core=fbneo`) | — | — | — |
| Remote access | Web Services: dashboard, Dropbear SSH, Syncthing | SSH as root with a **random** password (Security menu); Samba `\\KNULLI\share`; Syncthing on port 8384, credentials set on first login | SSH and Samba under Network Services | — | — |

🧠 Only spruce has a documented pre-boot Wi-Fi file. On image-flash OSes, little is reachable from Windows before first boot: Knulli's config partition doesn't exist yet, and ROCKNIX's is ext4.

Sources: [muOS first steps](https://muos.dev/installation/first-steps), [Knulli networking](https://knulli.org/configure/networking/) and [Syncthing](https://knulli.org/configure/syncthing/), [ROCKNIX networking](https://rocknix.org/configure/networking/), [spruce Wi-Fi](https://github.com/spruceUI/spruceOS/wiki/14.-WiFi-Configuration), [Batocera systems](https://wiki.batocera.org/emulationstation:customize_systems). 📚

## Updates

- **muOS:** back up (`.muxbak` in `ARCHIVE` since 2606), then flash a fresh image. Core and RetroArch settings live on the system partition, so they are lost unless moved to SD2. 📚 [2606 notes](https://muos.dev/release/current/2606_0)
- **Knulli:** a minor update is `batocera.update` dropped into `boot/` on the BATOCERA drive and renamed `batocera`. Major updates are a reflash with settings reset. **Scarab changed the partition table**: no in-place upgrade from Gladiator II, and old config is incompatible. 📚 [knulli.org/play/update](https://knulli.org/play/update/)
- **ROCKNIX:** OTA from EmulationStation, or a `.tar` into `/storage/.update`. 📚
- **spruce:** OTA, with delta archives. **dArkOS:** online updates. 📄

## Footguns

1. Flashing another model's image: it won't boot. Knulli and ROCKNIX ship one image per model or SoC.
2. Balena Etcher (muOS says don't).
3. Accepting Windows' offer to format a flashed Knulli card's Linux partitions.
4. Copying games to Knulli before first boot: SHARE doesn't exist yet.
5. A second SD in a Knulli device on first boot.
6. muOS's Factory Reset looks like a hang.
7. Upgrading Knulli Gladiator II to Scarab in place.
8. muOS 2606: old `.muxthm` themes need extracting by hand; backups made by October test builds have empty sections that can't be restored; cores now refuse to start without their BIOS.
9. **Onion's stock-firmware prerequisites.** The Mini needs firmware `20220419****` or later; the "Boya" builds `2022 12 16 0314` and `2022 12 24 0121` are bad. The Mini+ needs `20230505****` or later and Onion 4.2+. 📚
10. Onion's GitHub `latest` tag is a beta.
11. spruce on the Pocket AIS writes the device's internal storage and bootloader: the only card prep found that changes the device itself.
12. spruce's `multipass.cfg` leaves Wi-Fi passwords in clear text until first boot.
13. Miyoo Flip and Retroid devices need device-side prep before Knulli.

## Not determined

- Pre-boot Wi-Fi for ROCKNIX, muOS, NextUI, MinUI and Onion; the inside format of `multipass.cfg`.
- Whether Knulli's BATOCERA partition takes any pre-boot settings (Batocera's `batocera-boot.conf` is a lead).
- ROCKNIX's licence, its settings survival across updates, and which board gets which image variant.
- muOS's full device list, and whether 2612 SUPERNOVA is a public release.
