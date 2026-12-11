---
description: Plan — roadmap stage 1, the media plan in core, the Windows writer reading it, and a Linux image writer that L1 runs on every PR
tags: [bootible, v2, plan, test-matrix, media-plan, writer, usb]
audience: { human: 40, agent: 60 }
purpose: { plan: 100 }
---

# Plan: The media plan in core (roadmap stage 1)

**Implements:** stage 1 of [test-matrix/roadmap.md](../test-matrix/roadmap.md) (The writer split; Stage 1).

macOS (stage 2) and Linux (stage 3) each need a writer. Today the layout of each stick is decided inside the Windows PowerShell scripts, so a second host would copy those decisions. This stage moves the decisions into `packages/core` as data, and makes the Windows writer carry them out. A Linux writer for image files reads the same data, so L1 in CI checks the layout the app ships instead of a copy of it.

## Scope

**Covers:**
- A `MediaPlan` type in `packages/core`, and plans for the three sticks the app writes:
  - the ROG Ally Windows install stick (`prepare-usb.ps1`);
  - the Steam Deck reimage stick (`prepare-deck-usb.ps1` and `deck-gpt.ps1`);
  - the Steam Deck setup-only stick (`writeDeckProvisionUsb`).
- The GPT change for the Deck reimage stick, in TypeScript in `core`, beside the PowerShell one.
- The Windows writer reading its partition table, file system, label, size cap and file bytes from the plan.
- A Linux writer that carries out a plan on an image file, in `packages/app`. L1 uses it.

**Does not cover:**
- Writing to real disks from Linux or macOS (stages 2 and 3).
- Putting the Windows installer on a stick from Linux or macOS. The plan names it; only the Windows writer can carry it out until stage 2.
- Retro firmware plans (stage 5).

## The plan

A plan says what the stick holds when it is done. It says nothing about how a host gets there.

| Field | Ally install stick | Deck reimage stick | Deck setup-only stick |
| --- | --- | --- | --- |
| Base image written raw first | None | SteamOS recovery image, 512-byte sectors | None |
| Partition table | New GPT | The image's GPT, moved to the end of the stick | Left as it is |
| BOOTIBLE partition | Basic data, from the start of the stick, at most 32 GiB | Basic data, in the space after the image | The drive the person chose |
| File system and label | FAT32, `BOOTIBLE` | exFAT, `BOOTIBLE` | exFAT, `BOOTIBLE` |
| Contents, in order | Windows installer files with the install image split into 3,800 MB parts; WiFi driver in `$WinPEDriver$\WiFi` if it was found; the bootible files | The bootible files | The bootible files |

Each bootible file in the plan carries the exact bytes to write. A `.ps1` file starts with a UTF-8 byte order mark, which the app adds today when it stages the files. That rule moves into `core`, so every writer writes the same bytes.

## Done criteria

### Core
- `core` **shall** export a `MediaPlan` type and a function per stick that returns its plan from the same input the app gives the bundle builders today.
- Each plan **shall** name its base image, partition table, BOOTIBLE partition, file system, label, size cap and contents.
- Where a file ends in `.ps1`, the plan **shall** give its bytes with a UTF-8 byte order mark; where it does not, the plan **shall** give them without one.
- A file the plan copies from the host (the wallpaper and lock screen) **shall** stay a host path in the plan, not bytes.
- `core` **shall** contain a pure TypeScript GPT relocation that, for the same image bytes and stick size, gives the same bytes as `Invoke-GptRelocation` in `deck-gpt.ps1`. A test **shall** run both on the same image and compare them, and **shall** be skipped with its reason where `pwsh` is not installed.

### Windows writer
- The app **shall** build the plan, write its bootible files to the staging folder from the plan's bytes, and pass the plan to the elevated script as a JSON file.
- `prepare-usb.ps1` **shall** take the file system, label, size cap and split size from the plan.
- `prepare-deck-usb.ps1` **shall** take the label and file system from the plan.
- If the plan file is missing or names a layout the script cannot write, then the script **shall** stop before the disk is erased and say why.
- The setup-only Deck stick **shall** be formatted with the file system and label from its plan.

### Linux image writer
- The writer **shall** write a plan to an image file it is given, and **shall** refuse a path that is a block device.
- It **shall** create the partition table, BOOTIBLE partition, file system and label the plan names, then write the bootible files.
- For the Deck reimage stick it **shall** write the base image raw, move the GPT with the `core` relocation, and leave the base image's partitions byte for byte as they were.
- It **shall** say which contents it did not write (the Windows installer and WiFi driver) instead of reporting them as written.

### L1
- L1 **shall** build each target's plan with `core`, write it with the Linux writer, and check the partitions, file systems, labels and files on the image against the plan.
- The job summary **shall** list the contents L1 did not write, as not checked.

### Parity
- For the Ally and both Deck sticks, the plan **shall** give the same table, partition type, file system, label, size cap, split size and file bytes that the scripts and staging code used before this change. A test **shall** pin those values, taken from the scripts before the change.
- The full-size rebuild from [bootible/bootible#56](https://github.com/bootible/bootible/pull/56) **shall** still apply to the setup-only Deck stick: an earlier 32 GB Windows drive comes out at the stick's full size.

### Real sticks
- Before merge, a signed staging build **shall** write an Ally stick and a Deck reimage stick on Gavin's PC, and each **shall** boot its device's installer. This needs Gavin and a spare stick.

## Enables

- Stage 2: a macOS writer is `diskutil` and `hdiutil` commands that carry out a plan. It needs no layout decisions of its own.
- Stage 3: the Linux image writer gains real block devices and becomes the shipped Linux writer.
- Stage 5: each retro firmware adds a plan and no host code.
