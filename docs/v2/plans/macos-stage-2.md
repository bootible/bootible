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

## Pull request B: the app on a Mac

**Covers:**
- Listing USB disks with `diskutil`, picking a stick by disk instead of drive letter, and ejecting it.
- One administrator prompt per write (`osascript` with administrator privileges) to run the writer, with the same progress, cancel and error handling as the Windows writer.
- The Windows installer on a Mac: the ISO attached with `hdiutil`, its files copied, and the install image split to fit FAT32 with `wimlib`. How `wimlib` reaches the Mac is decided in this PR.
- Features that only make sense on Windows (running setup on this PC) are hidden on a Mac.

**Done when:** a Mac writes the Ally stick and the Deck sticks from the app, and each boots its device's installer. This needs a real Mac and a spare stick.

## Pull request C: signing and notarisation

**Covers:**
- Release builds signed with bootible's Developer ID and notarised. Signing runs on release tags only, never on pull requests.
- Secrets Gavin creates in GitHub: the Developer ID certificate and its password, and an App Store Connect API key for notarisation.

**Done when:** a release tag produces a notarised build that opens on a Mac with no Gatekeeper warning, and the macOS host rows are `supported`.

## Not covered

- The Linux app (stage 3).
- Universal builds: one build per architecture is smaller, and the runners build each natively.
