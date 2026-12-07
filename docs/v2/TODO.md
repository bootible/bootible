---
description: Prioritised work queue for bootible v2, re-baselined 7 Dec 2026 after the browser setup page, the device check page and phone sign-in were merged. Reviewed by humans, executed by agents.
tags: [todo, plan, v2, roadmap]
audience: { human: 50, agent: 50 }
purpose: { plan: 90, reference: 10 }
---

# bootible v2 — TODO

What's next, in the order to do it. Each stage is scoped to be picked up cold in a fresh
session. Each build item in stages 4 and 5 gets its own design and plan when it starts;
this file is the order of work, not those plans.

## Status snapshot (7 Dec 2026)

- **Branch:** work lands on `main` by pull request.
- **Go-live gate:** bootible.dev stays on the coming-soon page, and nothing new goes to
  production, until the macOS and Linux apps are done (Gavin, 7 Dec 2026). Staging
  (`api.staging.bootible.dev`) and Pages branch previews are where things are tried.
- **Live on bootible.dev, not announced:** the browser setup page (`/setup/`), the device
  check page (`/check/`) and the new site at `/preview`.
- **Not on production:** phone sign-in ("Use a saved profile" on `/setup/` answers with an
  error there, and starts working when the production API is deployed) and the device
  check page's "Add to the registry" endpoint.
- **Windows app:** pre-release
  [v2.0.0-alpha.1](https://github.com/bootible/bootible/releases/tag/v2.0.0-alpha.1).
- **Hardware-validated:** Deck provision and full reimage, ROG clean install from a stick
  (27–29 Nov); the browser setup page on a real Ally (6–7 Dec); phone sign-in on a PC,
  a phone, a Deck and an Ally against staging (7 Dec).
- **Gate:** `npm test` (vitest) + Pester (`tests/*.Tests.ps1`). Run in a separate call
  before committing — the verify-gate stamps after the whole command.

## Build commands

| Goal | Command |
|------|---------|
| Staging exe | `$env:BOOTIBLE_API_BASE="https://api.staging.bootible.dev"; npm run dist -w @bootible/app` |
| Prod exe | `npm run dist -w @bootible/app` |
| Browser setup page | `npm run build:web -w @bootible/app` (commit `cloudflare/setup`; CI fails on a stale build) |
| Verify | `npm test` (separate call, before any commit) |
| E2E | `npm run test:e2e -- --vm <bazzite\|win11\|win11home>` |

`dist` signs `bootible.exe` with the Certum certificate while SimplySign Desktop is
connected and signed in, and builds it unsigned (with a warning) otherwise
(`packages/app/build/sign.cjs`). Release exes are signed this way and uploaded by hand;
the Release workflow only checks the tag builds. The certificate expires 2027-04-16.

The built portable lands at `packages/app/dist/bootible.exe`; copy to
`Downloads\bootible.exe` (ask to close the app first if it's running).

---

## Stage 0 — Tidy the repo

No device needed.

- [ ] Bring the working checkout up to `main`. It sits on `docs/v2`, well behind, with
      older untracked drafts of four docs that `main` already has.
- [x] Commit the stray docs: the two Thor research docs and the 7 Dec test run.
- [ ] Remove the leftover worktrees and merged branches. The two worktrees with changes
      (`device-check`, `post-merge`) hold line-ending differences only.
- [x] Re-baseline this file.
- [x] Bring the stale docs up to date: `design-web-builder.md`, `design-web-signin.md`,
      `plans/README.md`, `verification.md`, the UI test plan's exe name.
- [ ] `plan.md` is still the original phase roadmap, marked as a draft; rewrite it or
      point it here.
- [ ] Delete the plans that are built (`plans/README.md`: deleted when realised). The
      browser setup page's plan is gone. `web-signin-profiles.md` goes once stage 3's
      checks pass; `device-check-page.md` once its staging checks are ticked.
- [ ] Go through the open GitHub issues (8–18 and 20, mostly from v1): close or keep each.

## Stage 1 — Decisions for Gavin

One sitting; each comes with a recommendation.

- [ ] The wording chosen without him on the phone sign-in screens (about 16 lines).
- [ ] Passkeys for phone sign-in.
- [ ] A backup-code path for two-factor on the phone page.
- [ ] Whether "Continue with Google" (and the other providers) may create a new account
      from the phone page. The design says no sign-up on the phone.
- [ ] Which of Google, GitHub, Discord and Twitch have keys set on staging and production.
- [ ] The small icon (four candidates rendered 2 Dec) and whether the welcome screen
      remembers "Continue without an account".
- [ ] The missing background image on the setup page.
- [ ] Leftovers: two Sunshine backup files on the test Ally, two staging exes of unknown
      or stale content in Downloads.

## Stage 2 — Small fixes

One pull request, no device needed.

Phone sign-in:
- [ ] The poll route has no per-address limit.
- [ ] The account's email is read after the code is claimed; read it before.
- [ ] A long email can overflow the phone page.
- [ ] `www.bootible.dev`, or any future alias, would use the staging API.
- [ ] The `cors("/api/**")` rule never matches; a fix must keep the token-read paths out.
- [ ] `.github/workflows/v2-ci.yml` does not watch `test/**`.

Browser setup page:
- [ ] The "On the Deck itself" card says something untrue.
- [ ] Pasted SSH keys are not checked to be key lines.
- [ ] At phone width the app list scrolls sideways.
- [ ] A reload loses the choices.

Tests:
- [ ] The bash-run tests in `packages/core` (`deck-verify`, one in `deck-provision`) time
      out on the Windows PC under load; they pass alone and in CI.

## Stage 3 — One real-device session

Gavin's hands, one checklist, shortest path first. Anything that fails is fixed before
stage 4. The open lists are in
[standards/test-run-2026-12-07.md](standards/test-run-2026-12-07.md),
[standards/ui-overhaul-test-plan.md](standards/ui-overhaul-test-plan.md) and
[plans/device-check-page.md](plans/device-check-page.md) (Task 6).

- [ ] Phone sign-in on staging: press No; let a code run out; one provider; an account
      with an authenticator code; the same code on a second phone; polling after the
      handheld's screen sleeps; a portrait screen.
- [ ] Deck: run the downloaded script end to end (the D list). It has never been run.
- [ ] Ally: A3 (already-installed logging), A6 (Microsoft Store check), A7 (restart and
      confirm the base), A8 (a Moonlight stream; do not pair again), and the Windows
      Sunshine change for pairing by name and address.
- [ ] Device check page on staging with the Android test phone: 204, 400 on an extra
      `serial` key, 429 on the sixth post, no log entries, each failure state.
- [ ] Windows app: USB write when the admin prompt is declined, Cancel at each phase,
      Retry, closing the window mid-write, a second stick straight after; Deck provision
      and reimage with the same checks; sign-in, a provider sign-in, the sync passphrase
      and two-factor against the real service.
- [ ] The unticked sections of the UI test plan: icon and window, setup and Access
      screens, theme, colour-blindness, keyboard, 100–200% scaling, a real Windows
      high-contrast theme.

## Stage 4 — Finish "no typing on the handheld"

- [ ] Saved passwords unlocked on the phone (the second slice in
      [design-web-signin.md](design-web-signin.md)), so the script stops asking for the
      Sunshine password on the handheld.
- [ ] The "Send to my handheld" short code (slice two in
      [design-web-builder.md](design-web-builder.md)), with a rate limit and logging rule
      like the device check endpoint's.

## Stage 5 — macOS, then Linux (the go-live gate)

- [ ] macOS app, with notarization.
- [ ] Linux app, with packaging, so bootible can run on the handheld itself.
- [ ] Controller navigation, 44px targets and the admin prompt with a controller
      (UI review findings 80–85), which arrive with the on-device build.
- [ ] Auto-update.

## Stage 6 — Launch

- [ ] Check the 12 gaps in [personas.md](personas.md) ("What the current site and app
      get wrong") against the site and app, and close what is left.
- [ ] Production, in this order: migrate the database, deploy the API, confirm
      `POST https://api.bootible.dev/api/link` with `Origin: https://bootible.dev`
      answers 200; deploy the device check endpoint (`bootible-sightings`).
- [ ] Promote `/preview` to the home page.
- [ ] Renew the signing certificate if launch is near 2027-04-16.

## When the AYN Thor arrives

Shipped 5 Dec 2026, not in hand. Slots in whenever it lands. Research:
[research-ayn-thor.md](research-ayn-thor.md),
[research-ayn-thor-setup.md](research-ayn-thor-setup.md),
[research-ayn-thor-video-settings.md](research-ayn-thor-video-settings.md),
[research-handheld-toolkit.md](research-handheld-toolkit.md).

- [ ] The ADB capture session listed in the research doc: confirm the model string,
      `wm size` and the button-layout keys, correct `registry/devices/ayn-thor.yml`, then
      lift the preview.
- [ ] Device check page: record the real make, model and codename; find the command that
      reports both screens; extend the redaction list from the dump; Gavin's yes or no on
      sending screen sizes (`SEND_SCREENS`).
- [ ] Wireless pairing (`adb pair`) in the app; USB and an already-connected Wi-Fi device
      work now.
- [ ] Verify for Android.
- [ ] Performance and fan modes (how to write them is unknown; reading OdinTools' source
      needs no device) and dual-screen emulator layouts (each emulator's settings file
      has to be read first). Both are listed as skipped when applying, never as done.

## Parked

Not in this plan: other device families (TrimUI, 3DS, PSP) and the custom-firmware
decision, which is Gavin's; sync backends (S3, SMB/NFS, RomM); the LLM layer; a
double-click launcher on the BOOTIBLE partition.

---

## Done

- Hardware round (27–29 Nov 2026): Deck reimage booted SteamOS with BOOTIBLE readable;
  ROG clean install from a stick, Verify 80/80.
- `packages/app/src/main/index.ts` split into modules (27 Nov).
- `docs/v2` merged to `main` and the alpha exe released (30 Nov, #25).
- Android without a device (1 Dec): registry entry as a preview, staged device matching,
  the `android` install method with 51 apps, the Android setup screen, the android-host
  executor (find or download adb, read, plan, dry-run, apply, undo).
- App UI overhaul and `DESIGN.md` (1–2 Dec).
- The v1 one-line setup retired; the new site at `/preview`; the browser setup page and
  seven rounds of fixes from real Ally runs (5–7 Dec, #30–#43).
- The device check page and registry sightings (#29).
- Phone sign-in: use a saved profile by scanning with a phone (7 Dec, #44).
