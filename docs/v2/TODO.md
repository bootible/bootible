---
description: Prioritised work queue for bootible v2, re-baselined 27 Nov 2026 after the July hardware round + E2E harness. Reviewed by humans, executed by agents.
tags: [todo, plan, v2, roadmap]
audience: { human: 50, agent: 50 }
purpose: { plan: 90, reference: 10 }
---

# bootible v2 — TODO

What's next, in priority order. Each item is scoped to be picked up cold in a fresh
session. Detailed running context lives in `.claude/session-journal.md`.

## Status snapshot

- **Branch:** `docs/v2` (alpha line; merge to `main` when alpha-ready).
- **Deck Path A (provision-only):** hardware-validated end-to-end on a real Steam Deck.
- **Deck Path B (full reimage):** GPT relocation implemented (`resources/deck-gpt.ps1`,
  Pester-tested); **not yet boot-tested on a Deck.**
- **E2E harness:** `npm run test:e2e` against `ti` Hyper-V VMs — see
  [test/e2e/README.md](../../test/e2e/README.md).
- **Gate:** `npm test` (vitest) + Pester (`tests/*.Tests.ps1`). Run in a separate call
  before committing — the verify-gate stamps after the whole command.

## Build commands

| Goal | Command |
|------|---------|
| Staging exe | `$env:BOOTIBLE_API_BASE="https://api.staging.bootible.dev"; npm run dist -w @bootible/app` |
| Prod exe | `npm run dist -w @bootible/app` |
| Verify | `npm test` (separate call, before any commit) |
| E2E | `npm run test:e2e -- --vm <bazzite\|win11\|win11home>` |

`dist` signs `bootible.exe` with the Certum certificate while SimplySign Desktop is
connected and signed in, and builds it unsigned (with a warning) otherwise
(`packages/app/build/sign.cjs`). Release exes are signed this way and uploaded by hand;
the Release workflow only checks the tag builds.

The built portable lands at `packages/app/dist/bootible.exe`; copy to
`Downloads\bootible.exe` (ask to close the app first if it's running).

---

## 1. ~~Hardware round~~ (done 27–29 Nov 2026)

Deck Path B reimage booted SteamOS with BOOTIBLE readable (27 Nov). ROG clean
install from a stick: Verify 80/80, Greenlight included (29 Nov).

## 2. ~~Decompose `packages/app/src/main/index.ts`~~ (done 27 Nov 2026)

Split into modules under `packages/app/src/main/`; `index.ts` is now 45 lines.

## 3. ~~Merge `docs/v2` → `main` + alpha exe on GitHub~~ (done 30 Nov 2026)

Merged in #25 (47c03ac); pre-release
[v2.0.0-alpha.1](https://github.com/bootible/bootible/releases/tag/v2.0.0-alpha.1)
carries the portable `bootible.exe`. v1 one-liners still serve `main`.

## 4. Android (AYN Thor) — next device family

Research: [research-ayn-thor.md](research-ayn-thor.md), [research-handheld-toolkit.md](research-handheld-toolkit.md).

**Done without a device:**
- the registry entry, shown as a preview in the picker, with an `adb_detect` block (model aliases, AYN settings app, resolution) taken from Handheld Toolkit's catalogue;
- staged device matching (`device-match.ts`: exact, then letters and digits only, then contained; two candidates are told apart by resolution, else neither matches), used for the Ally/Deck too;
- the catalog's `android` install method, with 51 apps; all 26 downloadable ones resolve to an APK live (GitHub, F-Droid, the RetroArch buildbot, ppsspp.org, Eden's feed), the other 25 open in the Play Store;
- the Android setup screen (apps, dual-screen presets, the child-process limit DroidDeck needs, AYN settings), which saves to a profile;
- the android-host executor (`android-plan.ts`, `android-executor.ts`, `adb.ts`):
  - finds adb (bootible's copy, an SDK, or PATH) or downloads Google's platform-tools;
  - reads the device (getprop, packages, `wm size`, settings) and identifies it;
  - plans, dry-runs and applies: APK installs (`adb install -r -g`), Play Store pages, the child-process limit, the AYN button layout;
  - changes only a recognised device; any other device can be previewed;
  - records each setting's undo and can put them back;
- the v1 `android.sh` counter abort, now fixed and ShellChecked.

**Skipped until a Thor has been read** (listed as skipped when applying, never as done):
- performance and fan modes (readable, but how to write them is unknown);
- dual-screen emulator layouts (each emulator's settings file has to be read first).

**Needs a Thor:**
- the ADB capture session listed in the research doc: confirm the model string, `wm size` and the button-layout keys, then lift the preview;
- wireless pairing (`adb pair`) in the app; USB and an already-connected Wi-Fi device work now;
- Verify for Android.

---

## Done since the 30 Jun baseline

- Unified "report back when done" beacon on the Deck (`beaconBlock` in `deck-provision.ts`).
- ROG account-screen convergence (shared Section cards + `ACCESS_LABELS`).
- `GroupedPicker` extracted and adopted on both devices.
- Device class/instance model: `deviceId` → `deviceModel` (migrated on read).
- Renderer decomposition (`features/rog/*`, `features/auth/*`).
- Default-browser picker (both OSes); E2E harness (`test/e2e`).
