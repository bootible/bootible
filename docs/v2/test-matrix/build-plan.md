---
description: Design for bootible's cross-OS test matrix CI — five test layers, image baking to R2, Renovate-driven OS bumps, cadence, cost, what stays on hardware
tags: [bootible, v2, test-matrix, ci, github-actions, r2, renovate, qemu]
audience: { human: 50, agent: 50 }
purpose: { design: 70, reference: 30 }
---

# Test matrix CI: build plan

bootible tests every host and device OS it targets on free GitHub-hosted runners. Images are baked ahead of time into Cloudflare R2, Renovate tracks OS releases, and only Windows 11 Home/Pro and real hardware stay local.

Live copy (editable): https://claude.ai/artifact/Ui1Av4jqwkX9VjbLqwLrdQ · Policy: [support-policy.md](support-policy.md) · Targets: `test/matrix/os-versions.yaml`

## Why

| What exists | Where it runs | Gap |
| --- | --- | --- |
| `v2 CI`: lint, typecheck, unit tests, build, schema checks | `ubuntu-latest` on every push | Never touches a real OS image |
| `Release`: unsigned NSIS installer and AppImage | `windows-latest` and `ubuntu-latest` on tags | No macOS build |
| `test/e2e` harness | Your PC, Hyper-V through `ti` | Manual, needs elevation, no SteamOS, no retro or Android |

## What: five test layers

No layer installs an OS during a test run.

| Layer | What happens | Catches | Speed (estimate) | Maps to today |
| --- | --- | --- | --- | --- |
| L0 Unit | `npm test`, schema validation, registry pin and link checks | Logic, schema, pin errors | Seconds | `v2 CI` |
| L1 Payload | bootible writes to a disk-image file mounted like a real card or stick; the test checks partitions, filesystems, files | Wrong layout or filesystem, missing files, host writer bugs | 1–2 min | `payload-validate` |
| L2 Rootfs | The OS's files are unpacked and run as a container; bootible's on-device scripts run inside | Old-glibc errors, missing commands, read-only paths | 2–5 min | New |
| L3 VM | A pre-baked VM boots from a throwaway overlay and the real provisioning runs | Services, users, SSH, discovery beacon | 5–15 min | `deck-provision`, `strip-kit`, `bootstrap`, `discovery` |
| L4 Hardware | A real device, before a release | Drivers, Gaming Mode, Decky, vendor kernels | By hand | Manual |

Host OS tests are a separate axis: build, smoke and writer tests run on each host runner. Per-OS payload checks run once, on Linux.

## How

```mermaid
flowchart LR
  A[Renovate PR<br/>bumps os-versions.yaml] --> B[bake.yml<br/>builds that OS only]
  B --> C[R2 bucket<br/>os/version/artifact]
  C --> D[matrix.yml<br/>L1–L3 on new image]
  D -- pass --> E[Merge to main<br/>new baseline]
  D -- tests fail --> F[Fix bootible or pin]
  F -- push to same PR --> A
```

| Piece | Role |
| --- | --- |
| `test/matrix/os-versions.yaml` | The one list of targets and hosts |
| `schemas/os-versions.schema.json` | Validates it, wired into `validate:schemas` |
| `renovate.json` | Regex manager on `# renovate:` comments |
| `.github/workflows/bake.yml` | Weekly, on `workflow_dispatch`, and on PRs that change a bake or bump an image tag (same-repo branches only): bake, upload to R2 with a manifest, record `latest`, `previous` and `sha256` in `os-versions.yaml`. On a PR the record is committed to it; otherwise the run opens a PR. An image version already in R2 is recorded from its manifest, not baked again |
| `test/matrix/bake/targets.mts` | Which targets a run bakes: all of them weekly, the one asked for by hand, and on a PR those whose bake files changed or whose image tag Renovate bumped |
| `test/matrix/bake/steamos/` | Installs Valve's newest repair image in QEMU with Valve's own installer, turns SSH on with the test key, then runs SteamOS's updater to the newest build on the channel |
| `test/matrix/bake/bazzite/` | Builds a qcow2 from the exact `bazzite-deck` tag in `os-versions.yaml` with bootc-image-builder: SSH on, user `deck` with the test key, btrfs root. Boots it once so first-boot jobs are done before any test |
| `.github/workflows/matrix.yml` | Builds the job matrix from the YAML by trigger (pr / nightly / weekly / release) and runs L1–L3 |
| `packages/core/src/media-plan.ts` | The media plan for each stick: base image, partition table, BOOTIBLE partition, file system, label, size cap and every file's text. Every host writer carries these out; L1 builds its payloads from them |
| `packages/app/src/main/linux-image-writer.ts` | Writes a media plan to an image file with loop devices. L1 writes every stick with it, and says which contents (the Windows installer, the WiFi driver) it did not write |
| `packages/core/src/new-gpt.ts` | The new GPT a plan with `table: new-gpt` asks for, as bytes: BOOTIBLE only, from the first 1 MiB boundary, up to the plan's cap |
| `packages/app/src/main/plan-table.ts` | The base image and partition table of a plan, written through raw sectors. The Linux and macOS writers share it, so both write the same table |
| `packages/app/src/main/macos-disk-writer.ts` | Writes a media plan to a whole disk on macOS: the table through `/dev/rdiskN`, then `newfs` and the files. Refuses the startup disk and internal disks other than disk images |
| `test/matrix/hosts/mac-writer.mts` | The macOS host job's writer test: every L1 payload written to a disk image attached with `hdiutil`, then checked as L1 checks it. With `--app`, written through the packaged app's runner instead |
| `packages/app/src/main/mac-disks.ts` | USB disks on macOS for the drive picker (`diskutil list external physical`), and eject |
| `packages/app/src/main/mac-launcher.ts` | The macOS password prompt: `osascript` running the writer as root, with the command passed as an argument |
| `packages/app/src/main/mac-writer-job.ts` | What the Mac writer does as root: the image download and unzip, then the plan, reported in the Windows writer's progress lines |
| `packages/app/src/main/mac-writer-runner.ts` | The Mac writer's process, its own build entry, run by the app's binary in Node mode |
| `packages/app/src/main/windows-iso-link.ts` | The Windows 11 ISO link from Microsoft's download service, the requests Fido makes, for every writer (the Windows writer is handed the link and runs no downloaded script) |
| `packages/app/src/main/update-catalog.ts` | The WiFi driver's address from the Microsoft Update Catalog, for the Mac writer |
| `packages/app/src/main/windows-media.ts` | Windows Setup's files on a FAT32 stick without DISM: the ISO's files copied and the install image split by `wimlib-imagex` |
| `packages/app/scripts/build-wimlib.sh` | Builds `wimlib-imagex` for the Mac and Linux apps from wimlib's checked source, into `packages/app/vendor/` |
| `packages/app/scripts/build-cabextract.sh` | Builds `cabextract` for the Linux app, which unpacks the WiFi driver with it, the same way |
| `packages/app/src/main/linux-iso.ts` | Opens a Windows ISO on Linux through udisks, without administrator rights |
| `test/matrix/stand-in.mts` | Image-file helpers and the stand-in SteamOS recovery image, shared by L1 and the macOS writer test |
| `.github/workflows/matrix.yml` (`host` job) | App build, smoke and writer tests per host runner |
| R2 bucket `bootible-test-images` | Private; keys `<target>/<version>/<artifact>`; 90-day lifecycle |
| `test/e2e` | `--backend ti|qemu` (`android-emulator` comes with phase 4). Under `qemu`, each case boots a fresh overlay of a baked image, and the Linux cases run on any Linux VM the backend has |
| `test/matrix/qemu/net-up.sh` | The tap network the `qemu` backend uses: dnsmasq pins the guest to `10.77.0.10`, with NAT out. QEMU's user network drops the beacon broadcast that the discovery case listens for |
| `.github/workflows/matrix.yml` (`l3` job) | For each qemu target with a baked image: downloads it from R2, checks its `sha256` against the YAML, and runs the `deck-provision` and `discovery` cases. A qemu target with no image yet is listed as not run |

| Bake input | Artifact | Stored in | Used by |
| --- | --- | --- | --- |
| CFW release images | Upstream image, checksum-verified | Actions cache (fetched from GitHub releases) | L1 |
| CFWs with on-device code | Rootfs tarball | Actions cache or R2 | L2 |
| SteamOS, Windows evaluation | qcow2 after install + baseline (SSH on, test key) | R2 | L3 |
| Bazzite | qcow2 built from the OCI image by bootc-image-builder | R2 (the image itself stays on ghcr.io) | L2, L3 |
| Android | AVD snapshot per API level | Actions cache | L3 |

Security: R2 secrets never reach fork PRs; the self-hosted `ti` runner only runs on `workflow_dispatch` and release tags; images stay private (NextUI is PolyForm Noncommercial; Knulli's brand is CC BY-NC-SA).

## When

| Trigger | What runs |
| --- | --- |
| Every PR | L0; L1 for P1; L2 Bazzite; Android 13 emulator; host builds on Windows x64, macOS arm64, Linux x64 |
| PR changing `os-versions.yaml` | Bake that OS, then its full row |
| PR touching SteamOS/Bazzite/Android code | Adds that target's L3 |
| Nightly | P2, L2/L3 for P1, SteamOS beta, other host architectures |
| Weekly | P3, SteamOS preview, guide pin and link checks |
| Release tag | Everything + Windows 11 Home/Pro on `ti` + hardware checklist |

Nightly and weekly failures open one issue per target and never block merges.

Rollout: each test row turns on with the support it tests. The order is in [roadmap.md](roadmap.md).

## Cost and limits

| Item | Free allowance | Likely cost |
| --- | --- | --- |
| Standard runners, public repo | Unlimited | $0 |
| Concurrency (Free plan) | 20 jobs, 5 macOS | $0; macOS may queue |
| Actions cache | 10 GB per repo | $0 |
| R2 storage | 10 GB-month free, then $0.015/GB-month | ~US$0.30–1.05/month for 30–80 GB of baked VMs (estimate) |
| R2 egress | Free | $0 |

### Options considered: Cloudflare Workers Paid (US$5/month)

Rejected for running tests, and it doesn't change storage (R2 is billed separately; the plan adds no R2 allowance).

| Factor | Cloudflare Containers (Workers Paid) | GitHub-hosted runners (public repo) |
| --- | --- | --- |
| Monthly cost | US$5 + usage past the allowance | $0 |
| Included compute | 375 vCPU-minutes, 25 GiB-hours memory | Unlimited minutes |
| CPU architecture | x64 (linux/amd64) only | x64 and arm64, native |
| Can boot VMs (L3) | No: containers already run inside a Firecracker microVM | Yes on Linux (KVM) |
| Largest machine | 4 vCPU, 12 GiB, 20 GB disk | 4 vCPU, 16 GB, 14 GB disk |

Cloudflare use that does fit, on the free Workers tier: a small Worker that serves SteamOS and muOS version lists as Renovate custom datasources. Revisit Containers only if the repo goes private or needs more than 20 parallel jobs, and then only for plain x64 jobs.

## Screens and displays

Screens belong to the device, not the OS: they go in the device registry (`displays`), not `os-versions.yaml`. They become a prerequisite when the retro and Android work writes emulator and frontend settings. Data: `test/matrix/display-profiles.csv` (122 screens, one row per screen). Plan: [device-displays.md](../plans/device-displays.md).

- **Dual screens are not twins.** Thor: 1920×1080 at 120 Hz over 1240×1080 at 60 Hz. AYANEO Pocket DS, Flip DS and Anbernic RG DDS also mix sizes and ratios. The RG DS is the exception (one 640×480 kernel description for both).
- **Many panels are mounted sideways** and rotated by the OS: Steam Deck, Legion Go, GPD Win Mini, ZOTAC Zone, Thor (both), Odin 2 Portal, RG Vita Pro, RG ARC, X55, RGB10 Max 3.
- **A reported mode can lie.** Retroid Pocket Mini V1 reports 1280×960 on a partly hidden 1240×1080 panel.
- **Nominal ratios are often approximate.** 1334×750, 960×544, 854×480, 750×560.

| Layer | What runs | Cadence |
| --- | --- | --- |
| L0 | Each config generator per test profile (10 shape buckets) and per real dual-screen pairing; snapshot tests | Every PR |
| L0 | Every registry device has `displays`; `adb_detect.resolutions` agrees | Every PR |
| L3 | Android emulator at each device's resolution and density; secondary displays for dual-screen devices once confirmed per API level | Nightly |
| Host app | Screenshots at 800×560 and 1280×800, 100% and 200% scaling | Every PR |
| L4 | Thor (real second panel) and Steam Deck (real rotated panel) | Release |

Sources for orientation: Linux `drm_panel_orientation_quirks.c` (x86), mainline panel drivers and arm64 device trees (ARM).

## What can't be virtualised

| Item | Why | Where |
| --- | --- | --- |
| Windows 11 Home/Pro strip kit | Runners are Windows Server; the evaluation is Enterprise | Local `ti` |
| SteamOS Gaming Mode, Decky | Gaming Mode doesn't run under QEMU | Real Deck |
| Retro CFW first boot | Vendor kernels don't boot in QEMU | One device per SoC family |
| Android arm64-only code | Emulator is x86_64 | AYN Thor |
| PSP/3DS guided installs | No usable emulation | Pin and link checks only |
| Physical USB writes | Runners have no USB | Real media per host, pre-release |

## Risks

| Risk | Mitigation |
| --- | --- |
| Nested virtualisation on runners is "not officially supported" | Keep `ti` as fallback; L1/L2 don't need it |
| 14 GB runner disk | Free space first; stream; compress |
| muOS has no stable URL | Manual upload to R2 |
| Windows evaluation expires at 90 days | Re-bake every 60 days |
| Upstream layout change | Bake fails visibly; treat as a signal |
| `verify: true` entries | First bake records real version and checksum |

## Sources

[GitHub-hosted runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) · [Actions limits](https://docs.github.com/en/actions/reference/limits) · [Actions billing](https://docs.github.com/en/billing/managing-billing-for-github-actions/about-billing-for-github-actions) · [R2 pricing](https://developers.cloudflare.com/r2/pricing) · [Containers pricing](https://developers.cloudflare.com/containers/platform/pricing/) · [SteamOS in QEMU/KVM](https://dev.to/retro-1o1/virtualizing-steamos-with-qemukvm-the-steps-nobody-tells-you-2mcm) · [Windows 11 Enterprise evaluation](https://www.microsoft.com/en-us/evalcenter/evaluate-windows-11-enterprise)
