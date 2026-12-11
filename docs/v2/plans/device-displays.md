---
description: Plan — screens as device data (registry `displays` block), schema, seed data from the display-profiles CSV, and display-parameterised tests; prerequisite for the retro and Android config work
tags: [bootible, v2, plan, registry, displays, dual-screen, ears]
audience: { human: 40, agent: 60 }
purpose: { plan: 100 }
---

# Plan: Device displays

**Implements:** `test-matrix/build-plan.md` (Screens and displays) · north star "a device only ever receives content it can actually run" · coding standard 1b (device is data)

**When:** before any generator writes resolution-, ratio- or screen-dependent settings (emulator configs, frontend themes, overlays, dual-screen layouts). Not part of test-matrix phases 1–3.

## Scope

**Covers:**
- A `displays` block in `schemas/device.schema.json` and the typed loader.
- `displays` on every registry device, seeded from `test/matrix/display-profiles.csv`.
- L0 tests that run generators per test profile and per real dual-screen pairing.

**Does not cover:**
- The emulator and frontend generators themselves (their own plans).
- Android emulator multi-display runs (test-matrix phase 4).

## Done criteria

### Schema
- A registry entry **shall** accept `displays`: a list of one or two screens.
- Each screen **shall** require `role` (`primary` | `secondary`), `width`, `height` and `panel_native` (`landscape` | `portrait` | `square` | `unknown`), and **shall** allow `diagonal_in`, `rotation` (0 | 90 | 180 | 270), `refresh_hz`, `touch` and `reported_mode_trustworthy` (default `true`).
- If `displays` has no `primary`, or more than one, then schema validation **shall** fail.
- The schema **shall not** have an aspect-ratio field; the loader **shall** derive it from width and height (reduced by GCD) and **shall** expose both the exact ratio and the nearest nominal one.
- If a device has `adb_detect.resolutions` and `displays`, then a unit test **shall** fail when the primary display's resolution is missing from `adb_detect.resolutions` (either orientation).

### Data
- Every device in `registry/devices/` **shall** carry `displays`, taken from `test/matrix/display-profiles.csv`.
- Where the CSV's source is "Sheet only" or the orientation says "Not checked", the entry **shall** carry a `# verify` comment.
- A dual-screen device **shall** describe each screen separately; the loader **shall not** copy one screen's values to the other.
- The Retroid Pocket Mini V1 entry **shall** set `reported_mode_trustworthy: false`.

### Tests
- For each test profile in the CSV (`4:3 SD`, `4:3 HD`, `3:2`, `1:1`, `16:9 SD`, `16:9 FHD+`, `16:10`, `31:27`, `5:3`, `20:9`), every display-dependent generator **shall** run in a vitest snapshot test.
- For each dual-screen pairing in the registry (at least Thor, AYANEO Pocket DS, AYANEO Flip DS, Anbernic RG DS), dual-screen-aware generators **shall** run with the real pairing.
- If a generator reads a ratio, it **shall** read the exact one; a test **shall** cover 1334×750 and 750×560 so "close to 16:9 / 4:3" can't pass for exact.
- Where `panel_native` is `portrait` and `rotation` is set, any generator that writes boot-time or framebuffer settings **shall** apply the rotation; a test **shall** cover the Steam Deck and Thor cases.
