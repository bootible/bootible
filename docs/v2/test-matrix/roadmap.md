---
description: Route from the Windows-only app to the full test matrix — each stage ships a piece of support together with the tests that prove it
tags: [bootible, v2, roadmap, test-matrix, macos, linux, android, retro, writer]
audience: { human: 60, agent: 40 }
purpose: { plan: 80, design: 20 }
---

# Support roadmap: from Windows-only to the full matrix

`os-versions.yaml` lists every host and device OS bootible is meant to support. This roadmap is the order in which that support gets built. Each stage ships the feature and its tests together, so a row in the matrix only turns on once bootible can actually do what it tests.

Policy: [support-policy.md](support-policy.md) · Test design: [build-plan.md](build-plan.md) · Targets: `test/matrix/os-versions.yaml`

## Starting point

| Area | What exists | Where |
| --- | --- | --- |
| Host app | Windows portable build only (now an NSIS installer that updates itself) | `packages/app` (`electron-builder --win portable`, now `--win nsis`) |
| Media writer | PowerShell scripts that both decide the layout and write it | `packages/app/resources/prepare-usb.ps1`, `prepare-deck-usb.ps1`, `deck-gpt.ps1` |
| Devices | ROG Ally, Steam Deck, AYN Thor | `registry/devices/` |
| Retro firmware | None in `packages/`; research only | `docs/v2/retro/research/` |
| Tests | Unit, schema and payload checks in CI; VM cases through `ti` on Gavin's PC | `v2-ci.yml`, `test/e2e` |

## Decisions

- **Order of hosts and devices:** macOS, then Linux, then Android, then retro firmware. Android comes after the desktop ports because the Thor is not in hand yet.
- **Writer split:** `core` describes what goes on the media. Each host has a thin writer that only carries that description out.
- **Retro order:** the Linux firmwares come first. The guided PSP and 3DS installs follow them. This replaces "3DS first" in the program plan (`../plan.md`, phase 2).
- **macOS builds are signed and notarised** with bootible's Apple Developer account.
- **R2 lives on the bootible Cloudflare account.** Local tooling uses the `CLOUDFLARE_API_TOKEN_BOOTIBLE` environment variable. CI uses the bucket-scoped `R2_*` secrets.
- **Bazzite is supported** for the Steam Deck setup, so its L3 runs from stage 0.

## The writer split

Today each writer script decides partitions, filesystems and files *and* writes them. With three hosts and about twenty firmwares, that would mean one script per pair.

After the split:

| Piece | Lives in | Knows about | Tested by |
| --- | --- | --- | --- |
| Media plan (partitions, filesystems, labels, files, or an image to flash) | `packages/core`, pure | The device and firmware | Unit tests, and L1 on loop images |
| Host writer | `packages/app`, one per host | Disks on that OS only | A writer test per host runner on an image file |

The two are joined by one data shape, the media plan. A new firmware adds a media plan and no host code. A new host adds a writer and no firmware code.

## Stages

### Stage 0: foundations

Nothing new for users. It sets up the list and tests what already ships.

- `os-versions.yaml` with its schema, loader and registry mapping test. Every target goes in. Only `status: supported` and `preview` rows are tested, and only `supported` ones are offered to people; the rest stay `planned` or `research` until their stage lands.
- Renovate config and its regex test.
- R2 bucket and `bake.yml`, needed first for the SteamOS VM image.
- `matrix.yml` runs L1 on the payloads that ship today: the Windows USB and the Steam Deck. Other targets show their status in the job summary, never as passed.
- The `host` job builds and smoke-tests the packaged app on `windows-latest`. Writer tests on a virtual disk are listed as not run until each host's stage lands.
- QEMU backend for `test/e2e`, with `deck-provision` and `discovery` nightly on SteamOS stable and Bazzite.

Done when every truth statement in [test-matrix-phase-1.md](../plans/test-matrix-phase-1.md) holds.

### Stage 1: media plan in core

- A media plan type in `packages/core`, and generators for the ROG Ally USB and the Steam Deck USB.
- The Windows writer reads a media plan instead of building the layout itself.
- A Linux loop-image writer, used first by L1 in CI. It becomes the shipped Linux writer in stage 3.
- Parity: for the Ally and the Deck, the new path writes the same partitions, filesystems and files as the current scripts. That includes [bootible/bootible#56](https://github.com/bootible/bootible/pull/56)'s full-size rebuild.

Done when the Windows app writes both sticks from media plans, and L1 checks both plans on loop images on every PR.

Plan: [media-plan-stage-1.md](../plans/media-plan-stage-1.md).

### Stage 2: macOS

- A macOS build for Apple Silicon and Intel.
- A macOS writer: `diskutil` for real media, and image files attached with `hdiutil` for tests.
- `host` job: `macos-latest` on every PR, `macos-15-intel` nightly. The macOS rows become supported once they're green.

- Signed and notarised builds. Signing runs on release tags only, never on pull requests.

Done when a signed Mac build writes the Ally and Deck sticks, and the macOS host rows are green.

Plan: [macos-stage-2.md](../plans/macos-stage-2.md). Until it is done, the macOS host rows are `preview`: CI builds and tests them, and the app is not offered on a Mac.

### Stage 3: Linux

- An AppImage for x64 and arm64. It also covers SteamOS desktop mode.
- The stage 1 loop-image writer, extended to real block devices, as the shipped Linux writer.
- `host` job: `ubuntu-latest` on every PR, `ubuntu-24.04-arm` nightly.

Done when Linux writes the Ally and Deck sticks, and the Linux host rows are green.

### Stage 4: Android

- An Android setup path in `core`, built from the v1 ADB work in `config/android/`. The Thor goes first.
- Screens as registry data ([device-displays.md](../plans/device-displays.md)), because emulator and frontend settings depend on them.
- The Android emulator backend for `test/e2e`: API 33 (Android 13) on every PR; API 30, 34, 35 and 36 nightly.

Done when the Thor is set up from the app over ADB, and the Android rows are green in the emulator and on the real Thor.

### Stage 5: retro firmware

One firmware at a time. Each lands as:

- A registry entry.
- A media plan, either extract-to-card or image-flash.
- Its L1 row on every PR for P1, or nightly or weekly for P2 and P3.
- An L2 rootfs check if bootible runs code on the device.

Order: the Linux firmwares first, P1 before P2 before P3 (NextUI, Knulli, ROCKNIX and muOS lead). The guided PSP and 3DS installs come after them.

Done for a firmware when its rows are green and one real device on its chip family has booted the card.

### Stage 6: release gates

- A Windows 11 Enterprise evaluation VM, nightly.
- A self-hosted `ti` runner for Windows 11 Home and Pro, on release tags only.
- A hardware checklist run before each release.

## Open decisions

- **Support policy:** see the open decisions in [support-policy.md](support-policy.md).
