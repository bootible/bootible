---
description: Plan — roadmap stage 2, the macOS app and writer, in three pull requests
tags: [bootible, v2, plan, test-matrix, macos, writer, hdiutil, notarisation]
audience: { human: 40, agent: 60 }
purpose: { plan: 100 }
---

# Plan: macOS (roadmap stage 2)

**Implements:** stage 2 of [test-matrix/roadmap.md](../test-matrix/roadmap.md). **Builds on:** the media plans from [media-plan-stage-1.md](media-plan-stage-1.md).

The app is Windows-only in three places: packaging, the writers (PowerShell, run elevated through UAC) and the screens that pick a drive by its Windows drive letter. This stage makes each of them work on a Mac, in three pull requests, so each one can be checked on its own.

## Pull request A: build, host job and writer on disk images

**Covers:**
- A macOS build for Apple Silicon and Intel: `electron-builder` `mac` settings with the hardened runtime, unsigned in CI.
- A `preview` status in `os-versions.yaml`: CI builds and tests the host, and nothing offers it to people yet. Both macOS hosts move from `planned` to `preview`.
- The `host` job packages and smoke-tests the Mac build: `macos-latest` on every PR, `macos-15-intel` nightly.
- A GPT builder in `core` that makes a new table with only the BOOTIBLE partition. `diskutil partitionDisk` adds an EFI partition to every GPT disk, which the Windows stick does not have, so the macOS writer writes the table itself. The Linux image writer uses the same builder instead of `sgdisk`, so L1 checks it with `sgdisk --verify`.
- A macOS writer that carries out a media plan on a whole disk: raw writes to `/dev/rdiskN`, the table from `core`, `newfs_msdos` or `newfs_exfat`, then the files.
- A writer test on the macOS runner: each plan is written to a disk image attached with `hdiutil`, then checked.

**Done when:** the Mac build starts and shows its first screen on both runners, and the writer test passes on `macos-latest` for all three sticks.

## Pull request B1: the app writes the Deck sticks on a Mac

**Covers:**
- Listing USB disks with `diskutil` (`mac-disks.ts`), picking a stick by disk instead of drive letter, and ejecting it.
- One password prompt per write: `osascript` runs the app's own binary in Node mode, as root, on `mac-writer-runner.js` (its own build entry) with a job file only the user can read. The runner speaks the Windows writer's protocol (progress lines, a cancel flag file, a lock file), so the app watches, cancels and picks up a write after a restart exactly as it does on Windows. The lock file holds the runner's process id, because macOS has no file lock that ends with the process.
- The SteamOS image downloaded, unzipped with `ditto` and kept for next time, as the Windows writer does.
- The setup-only Deck stick on a Mac erases the whole disk and writes a new table holding only BOOTIBLE. A Mac picks whole disks, and a stick macOS partitioned has its EFI partition first, so "format the chosen volume" has no safe meaning there.
- Windows-only methods on a Mac: Run on device is left out; the Windows install USB and the factory-image kit's USB copy stay in place, disabled, with the reason (the kit can still be saved to a folder).
- CI on the Mac runner: the packaged runner starts in Node mode, the password prompt's AppleScript compiles, and every L1 payload is written through the packaged app to a disk image. The Ally plan must be refused with the disk untouched.

**Done when:** a Mac writes both Deck sticks from the app and the Deck boots the reimage stick. This needs a real Mac and a spare stick.

## Pull request B2: the Windows installer on a Mac

**Covers:**
- The Windows ISO download. The Windows writer gets its link through Fido, a PowerShell script, so a Mac needs the same requests made from Node.
- The ISO attached with `hdiutil` and its files copied, with `install.wim` split to fit FAT32 by `wimlib`. `wimlib` is GPL/LGPL software that would ship inside the app; whether and how it ships is Gavin's decision.
- The WiFi driver from the Microsoft Update Catalog, fetched from Node rather than PowerShell.

**Done when:** a Mac writes the Ally stick from the app and the Ally installs Windows from it.

## Pull request C: signing and notarisation

**Covers:**
- Release builds signed with bootible's Developer ID and notarised. Signing runs on release tags only, never on pull requests.
- Secrets Gavin creates in GitHub: the Developer ID certificate and its password, and an App Store Connect API key for notarisation.

**Done when:** a release tag produces a notarised build that opens on a Mac with no Gatekeeper warning, and the macOS host rows are `supported`.

## Not covered

- The Linux app (stage 3).
- Universal builds: one build per architecture is smaller, and the runners build each natively.
