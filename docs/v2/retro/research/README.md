---
description: Index of the retro handheld research (Linux OSes, Android, frontends, emulator config, custom firmware and its legality, setup gaps), with the CFW legality question answered up front.
tags: [retro, research, index, cfw, legality, android, linux, frontends, emulators]
audience: { human: 70, agent: 30 }
purpose: { research: 60, gestalt: 40 }
---

# Retro handheld research

Research for setting up retro handhelds from the PC: Linux handheld OSes written to an SD card, and Android handhelds driven over ADB. Seven research agents gathered it in December 2026; the docs here are the cross-checked write-up. None of it is a plan. Versions and URLs are "verify at build time".

## Can bootible legally set up CFW on a 3DS or PSP?

**Not legal advice.** Full detail with the statute text is in [cfw-3ds-psp.md](cfw-3ds-psp.md).

- **New Zealand** (Copyright Act 1994, ss 226–226D, read from the primary text):
  - Making or distributing a circumvention tool is banned only if the maker knows or has reason to believe it will likely be used to **infringe copyright**.
  - Publishing how-to information is banned only with **intent** that it be used to infringe.
  - Circumventing for yourself isn't banned.
  - The criminal offence needs **"in the course of business"** and actual knowledge.
  - A free tool that refuses to touch game content is on the side of those facts the law asks about. Whether that's enough is a question for a lawyer.
- **United States** (where GitHub and many users are): §1201's trafficking ban has **no infringement condition**. A tool primarily designed for circumvention can breach it even if nobody pirates anything. No court has ruled on a tool that downloads third-party CFW and copies it to a card. Nintendo has claimed that even linking to circumvention tools is trafficking.
- **Enforcement record:**
  - Prosecutions hit people **selling** devices or paid services.
  - GitHub takedowns hit tools that handle **keys or signatures**, and piracy clients.
  - No takedown was found against free 3DS CFW (Luma3DS, boot9strap, GodMode9, MSET9, hacks.guide) or PSP CFW (ARK-4). They have stayed up for years.
- **What a tool could do anyway:**
  - 3DS: the PC half (MSET9's card prep) is already a script.
  - Every exploit step runs on the console. For the 3DS it is interleaved with pulling and reinserting the card.
  - bootible's existing `guided` model links to the maintained guides instead of automating them.

The decision is Gavin's.

## Docs

| Doc | Covers |
|---|---|
| [cfw-3ds-psp.md](cfw-3ds-psp.md) | 3DS (MSET9) and PSP (ARK-4/5) process, NZ/US/EU/UK/JP/AU law, enforcement history, risk factors |
| [linux-handheld-os.md](linux-handheld-os.md) | muOS, Knulli, ROCKNIX, NextUI/MinUI, spruce, Onion: liveness, devices, install, pre-boot config, updates, footguns. Corrects [trimui-brick.md](../findings/trimui-brick.md) |
| [android-setup.md](android-setup.md) | Google developer verification (ADB is exempt), sideloading, storage grants, pushing config, vendor settings by device family, wireless ADB |
| [frontends.md](frontends.md) | ES-DE, Daijisho, Beacon, NeoStation, Cocoon, Pegasus, LaunchBox, Batocera ES; which ones a PC can seed |
| [emulator-config.md](emulator-config.md) | Config paths (Android and Linux), recommended settings, BIOS MD5 table, saves and sync, RetroAchievements |
| [setup-gaps.md](setup-gaps.md) | Common problems as preflight checks, ROM patching, legal game sources, PC games and streaming on Android, competing tools |

## Findings that cut across the docs

🧠 Synthesis:

- **ADB installs are exempt from Google's developer verification**, so bootible's install-from-PC model keeps working once verification goes global. On-device updaters such as Obtainium don't get that exemption.
- **Little can be configured on a Linux handheld's card before first boot.** Only spruce has a pre-boot Wi-Fi file; Knulli's config partition doesn't exist until first boot; ROCKNIX's is ext4.
- **ES-DE is the most file-seedable frontend**, and its `gamelist.xml` + media is what other frontends import.
- **A PC-side preflight (card health, filesystem, extensions, BIOS hashes, backup) covers most of the common problems** owners report.
- **EmuDeck for Android is the closest competitor.** The SpruceOS Installer is the closest analogue to host-media-prep. No tool covers Linux cards, Windows, SteamOS and Android together.
- **Licences shifted:** NextUI moved to PolyForm Noncommercial; Knulli's brand is non-commercial; ES-DE's Android build is paid and partly closed.
