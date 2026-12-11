---
description: Which host and device OS versions bootible supports (N, N-1 and a stated minimum), how far back each OS family reaches, retired OSes, and how the policy is enforced
tags: [bootible, v2, test-matrix, support-policy, versions]
audience: { human: 60, agent: 40 }
purpose: { reference: 70, policy: 30 }
---

# OS version support policy

bootible supports the current and previous version of every OS it touches, above a stated minimum. Anything older gets a clear warning or refusal, never a half-finished setup.

Live copy (editable): https://claude.ai/artifact/YNQPBo6hPQgrB1MNJcwaey · Target list: `test/matrix/os-versions.yaml` (also the [Test Matrix sheet](https://claude.ai/artifact/FCbkbSkLR1DSbwXrRdqD1N)).

## Scope

- **Host OSes:** where the bootible desktop app runs (Windows, macOS, Linux).
- **Device OSes:** what bootible sets up or writes onto a handheld (Windows 11, SteamOS, Bazzite, Android, retro custom firmware).

## The rule: N, N-1 and a minimum

| Field | Meaning | Who changes it |
| --- | --- | --- |
| `latest` (N) | The newest stable release | Renovate, through a PR |
| `previous` (N-1) | The release before it | The bake workflow, when `latest` changes |
| `minimum` | The oldest version bootible will act on | A person, deliberately, with a release note |

| Level | Applies to | Promise |
| --- | --- | --- |
| Supported | N and N-1 | Tested in CI. Bugs are fixed. |
| Best-effort | Between N-1 and the minimum | Not tested. bootible runs, warns once, and bug reports are welcome. |
| Unsupported | Below the minimum, or a retired OS | bootible says so plainly and stops before writing anything. |

The minimum matters more than the spread. The oldest supported version sets the oldest C library (glibc) on-device code must run against, and old releases can behave differently on the same hardware: Knulli Gladiator II won't boot on revised H700 units where Scarab does.

## Host OS support

| Host | Supported | Minimum | Level today | Notes |
| --- | --- | --- | --- | --- |
| Windows 11 x64 | 25H2, 24H2 | 24H2 | Supported | The only host today. |
| Windows 11 arm64 | 25H2, 24H2 | 24H2 | Planned | Needs an arm64 build. |
| Windows 10 22H2 | Open decision | Open decision | Unsupported for now | Microsoft support ended October 2025. No CI runner. |
| macOS, Apple Silicon | macOS 26, 15 | macOS 13 | Planned | Electron 44 drops macOS 12. |
| macOS, Intel | macOS 15 (26 where the Mac allows) | macOS 13 | Planned | Ends when GitHub retires its last Intel macOS runner (fall 2027). |
| Linux x64 | glibc 2.35+ | Ubuntu 22.04 | Planned | AppImage. Covers SteamOS desktop mode. |
| Linux arm64 | glibc 2.35+ | Ubuntu 22.04 | Planned | Future on-handheld use. 32-bit ARM can't run Electron 44+. |

A host is "Supported" only once its CI row runs green on every PR (P1) or every night (P2).

## Device OS support by family

| Family | How users update | Supported | Minimum | Tested on PRs | Tested nightly or weekly |
| --- | --- | --- | --- | --- | --- |
| Windows 11 (Home, Pro) | Automatic feature updates | 25H2, 24H2 | 24H2 | Payload checks | Local Hyper-V before a release; Enterprise evaluation VM nightly |
| SteamOS | Automatic, three channels | Stable N and N-1 | Previous stable | Payload checks | Stable VM nightly, Beta nightly, Preview weekly |
| Bazzite | Automatic image updates with rollback | Current and previous major | Previous major | Container checks | VM nightly |
| ChimeraOS, CachyOS Handheld | Automatic or package updates | Current only | Current | None | Weekly |
| Android | Rarely; tracked by Android version | Android 11 to the newest | Android 11 (API 30) | Android 13 emulator | 11, 14, 15, 16 nightly; 17 weekly |
| Image-flash CFW (ROCKNIX, Knulli, muOS, dArkOS) | OTA or reflash, often skipped | Latest and previous | Set per OS (Knulli: Scarab) | Payload checks | Rootfs checks nightly |
| Extract-to-card CFW (NextUI, MinUI, spruce, Onion) | Copy files; many never do | Latest and previous | Latest and previous | Payload checks for P1 | Nightly or weekly |
| R36S clone images | Almost never updated | Latest, plus the image clones ship with | Oldest image still shipping | None | Weekly |
| Vendor stock firmware | Rarely updated | Whatever currently ships | Current shipping firmware | None | Hardware only, before a release |
| Guided devices (PSP, 3DS) | Guides and tools change upstream | The pinned tool versions | The pinned tool versions | None | Weekly pin and link checks |

Windows 11 23H2 Home and Pro left Microsoft support in November 2025, so 24H2 is the Windows minimum.

## Retired OSes

| Retired OS | Status | Point users to |
| --- | --- | --- |
| JELOS | Discontinued | ROCKNIX |
| ArkOS (original) | Repo archived 30 Dec 2025 | dArkOS |
| HoloISO | Archived Feb 2024 | SteamOS or Bazzite |
| SteamFork | Discontinued | SteamOS or Bazzite |
| 351ELEC | Superseded | AmberELEC |
| GarlicOS | Legacy, original RG35XX only | Stock or MinUI |
| Windows 11 23H2 and earlier | Out of Microsoft support | 24H2 or later |

## Enforcement

1. **One file holds the versions.** `test/matrix/os-versions.yaml`. CI, the app's version checks and the matrix sheet read from it.
2. **bootible checks the version before acting.** It reads the OS's own marker (`/etc/os-release`, a CFW version file on the card, `getprop` over ADB, the Windows build number), compares it with the file, and shows the support level before any write.
3. **Renovate moves N; the bake moves N-1.** A new release opens a PR that bumps `latest`; the bake job moves the old `latest` into `previous` on the same PR. SteamOS has no release feed Renovate can read, so its weekly bake installs the newest build and opens that PR itself.
4. **The minimum only moves on purpose.** Raising it needs a PR naming the reason, a release-note line, and one release of warning first.

## Open decisions

- [ ] Windows 10 22H2 as a host: best-effort or unsupported?
- [ ] Audience: early adopters (N only) or general users with R36S clones and stock devices (keep the long tail)?
- [ ] Intel Macs after fall 2027: end support, or best-effort?
- [ ] Android 17: add once an emulator image exists, or wait for a shipping device?
- [ ] Opt-in anonymous version reporting, once there are enough users?

## Sources

- [Electron breaking changes](https://electronjs.org/docs/latest/breaking-changes)
- [GitHub: macOS 13 runner closing and Intel deprecation](https://github.blog/changelog/2025-09-19-github-actions-macos-13-runner-image-is-closing-down/)
- [SteamOS versions as of Oct 2026](https://www.fosslinux.com/164346/steamos-on-pc-replace-your-linux-distro.htm) (secondary; verify against Valve)
- Retro OS versions: [linux-handheld-os.md](../retro/research/linux-handheld-os.md)
