---
description: Plan — test matrix CI phases 1–3 (os-versions.yaml + schema, Renovate, R2 bake, L1 matrix, host builds, QEMU backend for SteamOS and Bazzite L3)
tags: [bootible, v2, plan, test-matrix, ci, ears]
audience: { human: 40, agent: 60 }
purpose: { plan: 100 }
---

# Plan: Test matrix CI — phases 1–3

**Implements:** stage 0 of `test-matrix/roadmap.md` · `test-matrix/build-plan.md` (How; When) · `test-matrix/support-policy.md` (Enforcement 1, 3, 4)

## Scope

**Covers:**
- `test/matrix/os-versions.yaml`, its schema, and its loader.
- Renovate config for OS bumps, and the bake workflow that moves `previous` and uploads to R2.
- `matrix.yml`: L0, and L1 for the payloads bootible ships (Windows USB, Steam Deck USB).
- The `host` job in `matrix.yml`: app build and smoke test on `windows-latest`; other host rows wired but skipped until their roadmap stage.
- A QEMU backend for `test/e2e`, with SteamOS stable and Bazzite L3 nightly.

**Does not cover:**
- Android emulator runs (phase 4), L2 rootfs (phase 5), Windows evaluation VM and self-hosted `ti` runner (phase 6), hardware gate (phase 7).
- The media plan in core and the macOS, Linux, Android and retro support (roadmap stages 1–5). Their tests join as each stage lands.
- Runtime version detection inside the app (policy Enforcement 2): its own plan.

## Prerequisites (Gavin, outside the repo)

- An R2 bucket `bootible-test-images` with a 90-day lifecycle rule, and an R2 API token scoped to that bucket.
- GitHub Actions secrets: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.
- The Renovate GitHub App installed on `bootible/bootible`.

## Done criteria

### Target list
- The repo **shall** contain `test/matrix/os-versions.yaml` with a `# yaml-language-server: $schema=…` header.
- The repo **shall** publish `schemas/os-versions.schema.json`, and `validate:schemas` **shall** validate the YAML against it.
- If a target lacks `priority`, `model`, `layers` or `versions`, then schema validation **shall** fail.
- A core loader **shall** return typed hosts, targets and retired entries, and **shall** expose the job list for a given trigger (`pr`, `nightly`, `weekly`, `release`).
- Every target in `registry/devices/*.yml` with a known OS **shall** map to at least one target in `os-versions.yaml`; a unit test **shall** fail when one doesn't.

### Renovate and bake
- `renovate.json` **shall** match every `# renovate:` comment in `os-versions.yaml` (a unit test runs the same regex over the file).
- When a PR changes a target's `versions.latest`, `bake.yml` **shall** bake only that target.
- When `bake.yml` sees `latest` change, it **shall** move the old `latest` into `previous` and commit that to the PR branch.
- The bake **shall** verify the upstream checksum where the source publishes one, and record `sha256` in the YAML.
- Where the source publishes no checksum (Valve's repair images), the bake **shall** record its own checksum of the download in the image's R2 manifest.
- Because Renovate can't follow SteamOS, the weekly bake **shall** update the image to the newest build on its channel and, when the version it reaches differs from `latest`, open a PR recording it.
- If a version is already in R2, then the bake **shall not** upload it again and **shall** record the checksum from its manifest.
- If a PR comes from a fork, then `bake.yml` **shall not** run and **shall not** receive R2 secrets.
- `bake.yml` **shall** never change `versions.minimum`.

### Matrix
- On every PR, `matrix.yml` **shall** run L1 for each target whose `layers.l1` is `pr` and whose `status` is `supported`.
- When a target's `status` is not `supported`, the job summary **shall** list it with its status, and **shall not** count it as passed.
- L1 **shall** write bootible's payload to a loop-mounted image file on `ubuntu-latest` and assert partitions, filesystems and files; no case **shall** write to a real block device.
- If a block device is not explicitly named, then the writer under test **shall** refuse to write (existing host-media-prep rule).
- When a nightly or weekly job fails, the workflow **shall** open or update one issue per target and **shall not** block merges.
- When `os-versions.yaml` has `verify: true` on a target, the job summary **shall** say so.

### Hosts
- On every PR, the `host` job **shall** build the app and run a packaged-app smoke test on `windows-latest`.
- Where a host's `status` is not `supported`, the `host` job **shall** report its row as skipped with the reason, until that host's roadmap stage lands.
- Where a host's writer test is not built yet, the run summary **shall** list it as not run, never as passed.

### L3 in CI
- `test/e2e` **shall** accept `--backend qemu` beside `ti`, running the same `deck-provision` and `discovery` cases.
- The qemu backend **shall** boot a throwaway qcow2 overlay on the baked image, so every case starts clean.
- Nightly, `matrix.yml` **shall** run the `deck-provision` and `discovery` cases on SteamOS stable and Bazzite with the qemu backend.
- Every Linux case **shall** keep the test key authorised (the existing `withTiKey` rule applies to the qemu backend too).
- If `/dev/kvm` is missing on the runner, then the job **shall** fail with that reason, not time out.
