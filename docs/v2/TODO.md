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

## Status snapshot (8 Dec 2026)

- **Branch:** work lands on `main` by pull request.
- **Needs a real device:** every open item that waits on a Deck, an Ally, the Thor, a Mac
  or a phone is gathered in [hardware-tasks.md](hardware-tasks.md) (13 Dec 2026).
- **Go-live gate:** bootible.dev stays on the coming-soon page, and nothing new goes to
  production, until the macOS and Linux apps are done (Gavin, 7 Dec 2026). Staging
  (`api.staging.bootible.dev`) and Pages branch previews are where things are tried.
- **Live on bootible.dev, not announced:** the browser setup page (`/setup/`), the device
  check page (`/check/`) and the new site at `/preview`.
- **Production API:** migrated and deployed on 12 Dec 2026 on Gavin's go-ahead, for the
  setup page's short code. Phone sign-in's routes answer there but a sign-in has not been
  tried on production. `RESEND_API_KEY` was set there on 12 Dec 2026; no email has been
  sent from production to prove it. Migrated and deployed again on 13 Dec 2026 on
  Gavin's go-ahead: migrations `0006` and `0007`, passkeys, and the account space at
  `api.bootible.dev/account`. Checked there without a sign-in only.
- **Device check endpoint on production:** the device check page's "Add to the registry"
  endpoint (`bootible-sightings`) went to production on 13 Dec 2026, because
  `deploy:production` deploys both workers. That was outside the go-ahead given that
  day, which was for the API; told of it, Gavin said to keep it (13 Dec 2026). It has
  not been tried there.
- **Releases:** the [releases page](https://github.com/bootible/bootible/releases) has the
  Windows, Linux and Android apps from v2.0.0-alpha.2, and the Mac app from
  v2.0.0-alpha.3. The Linux app can write a stick from v2.0.0-alpha.4. All are pre-releases.
- **Hardware-validated:** Deck provision and full reimage, ROG clean install from a stick
  (27–29 Nov); the browser setup page on a real Ally (6–7 Dec); phone sign-in on a PC,
  a phone, a Deck and an Ally against staging (7 Dec); the real-device session
  (7–8 Dec), whose results are in
  [standards/device-session.md](standards/device-session.md).
- **Gate:** `npm test` (vitest) + Pester (`tests/*.Tests.ps1`). Run in a separate call
  before committing — the verify-gate stamps after the whole command.

## Build commands

| Goal | Command |
|------|---------|
| Staging installer | `$env:BOOTIBLE_API_BASE="https://api.staging.bootible.dev"; npm run dist -w @bootible/app` |
| Prod installer | `npm run dist -w @bootible/app` |
| Upload a release | `node packages/app/scripts/release-upload.mjs <tag>` (see `CODE_SIGNING_POLICY.md`) |
| Browser setup page | `npm run build:web -w @bootible/app` (commit `cloudflare/setup`; CI fails on a stale build) |
| Verify | `npm test` (separate call, before any commit) |
| E2E | `npm run test:e2e -- --vm <bazzite\|win11\|win11home>` |

`dist` builds the per-user NSIS installer and signs `bootible.exe`, the installer and
its uninstaller with the Certum certificate while SimplySign Desktop is connected and
signed in, and builds them unsigned (with a warning) otherwise
(`packages/app/build/sign.cjs`). Release installers are signed this way and uploaded
by hand with `packages/app/scripts/release-upload.mjs`, which refuses an unsigned one;
the Release workflow only checks the tag builds. Installed apps refuse an update that
isn't signed by the certificate. The certificate expires 2027-04-16.

The installer lands at `packages/app/dist/bootible-setup-<version>.exe`, beside its
`.blockmap` and `latest.yml`. Running it installs over the copy already installed
(close the app first if it's running).

---

## Stage 0 — Tidy the repo

No device needed.

- [x] Bring the working checkout up to `main`. Done 11 Dec 2026: it is on `main` and
      level with GitHub. The seven untracked drafts were older copies of docs `main`
      already has, and were moved out of the checkout first. The `docs/v2` branch is
      still there, merged and no longer used.
- [x] Commit the stray docs: the two Thor research docs and the 7 Dec test run.
- [x] Remove the leftover worktrees and merged branches. Done 11 Dec 2026: the four
      finished worktrees are gone, and so are the 55 local and 49 GitHub branches that
      were merged into `main`. Left: `docs/v2` (the working checkout is still on it),
      the two test matrix branches with open pull requests, and the local branch
      `test/pr56-on-main`, which is not merged and whose purpose is not recorded.
- [x] Re-baseline this file.
- [x] Bring the stale docs up to date: `design-web-builder.md`, `design-web-signin.md`,
      `plans/README.md`, `verification.md`, the UI test plan's exe name.
- [x] `plan.md` is still the original phase roadmap, marked as a draft; rewrite it or
      point it here. Done 11 Dec 2026: its status line says it is background and points
      here.
- [x] Delete the plans that are built (`plans/README.md`: deleted when realised). The
      browser setup page's plan went first; `web-signin-profiles.md` and
      `device-check-page.md` went on 12 Dec 2026, their stage 3 checks ticked.
      `media-plan-stage-1.md` and `macos-stage-2.md` stay until their real-device
      checks are done. What is left to do, and in what order, is in
      [plans/close-out-2026-12.md](plans/close-out-2026-12.md).
- [x] Go through the open GitHub issues: 8–12 and 14–18 (raised against v1) closed on
      7 Dec 2026; 13 and 20 kept.

## Stage 1 — Decisions for Gavin

One sitting; each comes with a recommendation.

- [x] The wording chosen without him on the phone sign-in screens: kept, with two fixes (7 Dec 2026).
- [x] Passkeys: the last thing built before go-live (stage 6).
- [x] A backup-code path for two-factor on the phone page: added.
- [x] A provider button on the phone page may create a new account.
- [x] Which of Google, GitHub, Discord and Twitch have keys set: all four, on staging
      and production (secret names checked 7 Dec 2026).
- [x] The small icon and the welcome screen: both were already settled in the UI overhaul
      (the yellow B, plain at small sizes; "Continue without an account" is remembered).
- [x] The missing background image: it was the Deck, where bootible sets no wallpaper.
      A Deck wallpaper choice is added to stage 4 (Gavin, 7 Dec 2026).
- [x] Leftovers: the old bootible exes in Downloads went to the Recycle Bin on
      7 Dec 2026. The two Sunshine backup files on the test Ally are removed in the
      real-device session (stage 3).

## Stage 2 — Small fixes

One pull request, no device needed.

Phone sign-in (#46):
- [x] A per-address limit on polls (`LINK_POLL_LIMIT`). It takes effect on staging at
      the next staging API deploy.
- [x] The account's email is read before the code is claimed.
- [x] A long email wraps on the phone page.
- [x] The `cors("/api/**")` rule never matched; it is removed.
- [x] CI watches `test/**`.
- `www.bootible.dev` does not resolve, so it cannot reach the staging API by mistake.
  If it is ever pointed at the site, treat it as production in `web/link.ts` and
  `cloudflare/_worker.js`.

Browser setup page:
- [x] A pasted line that is not a public key, a private key included, was flagged but
      still written into the setup. Only public keys are passed on now.
- [x] At phone width the list of what the script will do scrolled sideways; it wraps.

Tests:
- [x] The tests that run generated scripts under bash timed out on the Windows PC when
      the whole suite ran. The timeout is 30s on Windows (#46).

## Stage 3 — One real-device session

Gavin's hands, one checklist, shortest path first:
[standards/device-session.md](standards/device-session.md). Anything that fails is
fixed before stage 4. It draws on the 7 December test run,
[standards/ui-overhaul-test-plan.md](standards/ui-overhaul-test-plan.md) and
the device check page's build plan (deleted now it is built).

- [x] Phone sign-in on staging: all seven checks passed (7 Dec 2026).
- [x] Deck: the downloaded script ran end to end with no warnings (8 Dec 2026).
- [x] Ally: already-installed logging, the Microsoft Store check, restart and the base
      all passed. Not run: pairing by name and address, which needs an Ally that has
      never had Sunshine.
- [x] Device check page on staging with the Android test phone: passed, once the staging
      device check worker was deployed.
- [x] Windows app: run on 8 Dec 2026. Declined prompt, a second write, erase first, the
      Deck sticks and every sign-in route passed. Cancel during a Windows install write
      and closing the app mid-write failed; the fixes are below.
- [x] The UI test plan: icon and window, setup screens, Access screen and theme were
      run. The rest is to be automated (below).

### Fixes from the session

All of these are done before stage 4. The results, with what each screen said, are in
[standards/device-session.md](standards/device-session.md).

USB writes:
- [x] Windows install write with a Media Creation Tool ISO: handle `install.esd` (it is
      over FAT32's 4 GB limit and is not split today), check the chosen ISO before
      erasing the stick, and stop the copy retrying without limit
      (`resources/prepare-usb.ps1`). Built on 8 December 2026. Proven on
      10 December 2026: a Media Creation Tool ISO with a 6.35 GB `install.esd` was
      written as three `install*.swm` parts, none over 4 GB, and an Ally installed
      Windows 11 Home from the stick and started its setup with nothing typed.
- [x] Cancel stops a step that is running, not only between steps: the Windows media
      copy and split, and the Deck flash loop (`resources/prepare-deck-usb.ps1`).
      Tested with a stand-in program; a Cancel during a real write is still to be seen.
- [x] A write that is still running when the app starts is shown, and its drive cannot
      be picked. "Stop and quit" waits for the write to stop, or says that it goes on.
      Run against a stand-in for the elevated writer; a real write left running and
      found again is still to be seen.
- [x] Keep the downloaded Windows ISO and SteamOS image in the app's own folder, show
      where, and use them again. Clear the app's old folders out of Temp. No automatic
      retries against Microsoft. Built on 9 December 2026: downloads are kept in
      `downloads` in the app's own folder, the image step says so with "Show in folder"
      and "Delete the download", and the app's Temp leftovers go at launch. The app and
      the SteamOS keep step were run with stand-ins. On 13 Dec 2026 a GitHub Windows
      runner (`.github/workflows/windows-real.yml`) kept a real 8.44 GB download from
      Microsoft and a second write used it, with nothing downloaded and the same
      SHA-256. The SteamOS image's keep step is still seen only with stand-ins.
- [x] The Microsoft download error: a button to Microsoft's Windows 11 download page,
      the raw error under "Show details". Name the Media Creation Tool only once its
      ISO works. Built on 9 December 2026: the button reads "Open Microsoft's download
      page", and the message does not name the Media Creation Tool.
- [x] "Write USB" on "Full ROG, stripped" in place of "Copy to USB".
- [x] "Full ROG, stripped" does not prefill the clean install's account name. Ask for
      the Microsoft account email and suggest the Windows account name from it
      ([research-windows-msa-username.md](research-windows-msa-username.md), with its
      test cases, into `packages/core`). The "e.g. ally" example changes with it.
      Built on 9 December 2026: "Find your device" asks for the email wherever
      bootible did not create the account (also a clean install with a Microsoft
      account). The email is kept for that run of the app only. The example is now
      "e.g. sam".
- [x] Check why the Deck setup stick's drive was 32 GB on a 119.5 GB stick. Cause: the
      Windows install write makes a 32 GB drive (FAT32 cannot be larger), and the erase
      for the Deck setup stick and the kit only reformatted that drive. Built on
      9 December 2026: the erase makes the drive again at the stick's full size when it
      is the only drive on a USB stick and is over 1 GB short of it. Run on a real
      119.5 GB stick the same day: a single 32 GB drive came out at 119.5 GB with its
      letter kept, and a stick with several partitions was formatted where it was. The
      first run left the drive at 32 GB because Windows PowerShell 5.1 gives a lone
      partition no Count; fixed before the passing run.

Account:
- [x] A saved sync key is kept with its account and service address, checked against
      the server before sync counts as unlocked, and dropped when a different account
      signs in. Built on 9 December 2026: the key is saved with its account, the
      service address and which key on the server it is. A session that ends by
      itself keeps the key for the same account signing back in. A key saved by an
      earlier build is removed, so the passphrase is asked for once after updating.
- [x] Account menu: a clearer two-factor line, and a sync passphrase entry. The wrong
      passphrase message sits under the field. Built on 9 December 2026: the
      two-factor item reads "Turn on two-factor sign-in" or "Turn off two-factor
      sign-in". The menu says how sync stands ("Sync is on", "Sync is off", "Sync is
      locked on this PC", "Sync couldn't be checked") with one item under it: "Set a
      sync passphrase", "Unlock sync" or "Check sync again".

Screens:
- [x] A GitHub name that does not exist says so, not "has no public keys". Built on
      9 December 2026, in the app and the browser version: "GitHub has no account
      named <name>. Check the spelling."
- [x] One switch for each remote-access tool, on the Access screen and in the apps list,
      on every device. The ROG Access screen gains Tailscale. Done 9 Dec 2026: Sunshine,
      Moonlight and Tailscale on Windows handhelds and on SteamOS, each one switch seen
      in both places. Android has no Access screen.
- [x] The large and extra large Explorer icons are soft. Checked on
      10 December 2026 and closed as not a bootible fault: the exe carries its own
      image at 96 and 256 pixels, the image Windows hands out for the exe is sharp at
      both, and in Explorer other programs' icons are just as soft beside it.
- [x] Starting the exe a second time takes about ten seconds to bring the window forward.
      Found on 10 December 2026 to be worse than slow: the packager's launcher
      deleted and unpacked its folder on every start, so a second start removed most
      of the open copy's files (85 down to 8, the USB writer scripts among them). The
      launcher now checks for an open copy first and hands over to it. Measured on
      the fixed exe: the second start ends in 0.15 seconds and all 85 files stay.
      The first start still unpacks, about 6 seconds.

Browser pages:
- [x] The run command on "Your script is in your downloads" is a code block with a copy
      button. Done 9 Dec 2026 (the SteamOS script; the Windows one is double-clicked, so
      it has no command).
- [x] The device check page opened on a handheld hides the button and says to open the
      page on a computer. Done 9 Dec 2026: any Android browser, and any small touch
      screen.
- [x] The device check page sends screen sizes (`SEND_SCREENS` in
      `packages/site/src/readout.ts`). Done 9 Dec 2026: the flag is gone and the default
      display's size is sent. A second screen is still to be read (the Thor item below).
- [x] `deploy:staging` deploys the device check worker as well as the API, or the build
      commands say that it does not. Done 9 Dec 2026: `deploy:staging` and
      `deploy:production` each deploy both workers; `deploy:api:*` and
      `deploy:sightings:*` deploy one.

Tests:
- [x] Automated accessibility checks on every screen: names on fields and buttons, a
      title on arrival, results and progress read out, no state shown by colour alone,
      contrast in light and dark, a keyboard-only walk, a contrast theme, 200% scaling,
      reduced motion, copy and paste. Done 9 Dec 2026: `npm run test:a11y` walks 18
      screens of the built app and runs on every pull request. `test/a11y/README.md`
      lists what it checks and what it does not reach.
- [x] Accessibility checks for the screens the walk does not reach: sync key, two-step
      setup, done, the write progress panel, and the Edit menu's copy and paste.
      Done 11 Dec 2026: the walk now checks 27 screens and found nothing to fix. It
      reaches these through a stand-in account service, USB drive and write, listed in
      `test/a11y/README.md` with what is still not reached (the sync key's unlock and
      reset modes, turning two-step off, the Deck and Android progress panels). The
      Edit menu is checked by `packages/app/src/main/menu.test.ts`.
- [x] A screen reader test that captures what is spoken and checks its order, by
      driving a screen reader or by recording and transcribing it. One listen-through by
      a person stays on the launch list. Researched 9 Dec 2026 in
      `research-screen-reader-capture.md`: drive real NVDA with Guidepup, not audio.
      The trial was run on 11 Dec 2026 and it works: NVDA reads the app's window and
      Guidepup returns the speech in order (written up at the top of that file).
      Built 11 Dec 2026: `npm run test:sr` takes NVDA through sign-in, the platform
      screen and into the model list, and passed three runs in a row. It needs the
      keyboard, so a person runs it on a Windows PC before a release; it is not on
      pull requests. `test/sr/README.md` has the setup and what it does not cover.
- [x] Take the screen reader test past the model list: configure, apps, access and
      build media, and the account screens. Done 11 Dec 2026: the journey is now 18
      steps on the Windows path, through a stand-in write (cancelled, then finished),
      sign-in, the sync passphrase and two-factor setup. Not covered: Linux and Android,
      the emulator picker, "Verify existing device" and creating an account.
- [ ] Listen with NVDA to five places where the test's speech log has less than the
      screen shows (`test/sr/README.md` lists them). The log cannot say whether NVDA
      stayed silent or the capture missed it:
      the first text field or radio button of a section, logged as the section's name
      alone (Email on sign-in, Base, Device name, Target drive), though NVDA gives the
      full name when asked what has focus; "Cancelled. The USB drive was not changed."
      after Cancel; the "USB ready" title when a write finishes; the heading of the
      screen opened from the account menu; and the "Build USB" tab panel, logged with
      the whole panel's text.
- [x] A test with a slow fake writer for Cancel and for closing the app mid-write.
      Built 11 Dec 2026 in `packages/app/src/main/elevated-writer.test.ts`: Cancel
      before the erase, after it and at the Windows permission prompt, and closing
      the window with Keep running and with Stop and quit. Not covered: "Quit
      anyway" after a write has not stopped for 30 seconds, and the real PowerShell
      writer scripts.

Left over:
- [x] Remove the two Sunshine backup files on the test Ally. Removed on
      10 December 2026: the old settings folder and the saved pairings file are gone
      from `C:\bootible`.
- [x] Not run in the session, all run on 10 December 2026. Setting a sync passphrase
      for the first time passed on a new staging account: set a generated passphrase,
      sign out, sign in and enter it, sign out, sign in with the recovery code and set
      a new passphrase. The script's "N" answer on the Deck was run on 10 December 2026 and said "Nothing
      was changed." Cancel in each phase of a healthy Windows
      install write was run on 10 December 2026 and passed: during the download (the
      stick was not changed), during the copy and during the image conversion (both
      gave "Cancelled. The USB drive was erased and is not finished, so write it again
      before you use it."). After each one nothing was left running and the ISO was
      unmounted.
- [ ] See the sign-in install notice on a real handheld. Built 11 Dec 2026 (Gavin
      chose both a notification and a window): after the third failed try the
      handheld shows a Windows notification and a window that stays in front until OK
      is pressed, naming the apps by their winget ids. The script and its wording are
      tested. Gavin ran the notice on a Windows 11 PC on 11 Dec 2026 and both showed,
      the notification under the name Windows PowerShell. Not yet seen on a
      handheld, in a game or in the full-screen Xbox experience.
- [x] Tell the person on the device when an app left for sign-in still has not
      installed. Seen on 10 December 2026: Chrome failed in setup and again at sign-in
      (winget exit -1978335215) and nothing on the Ally said so. The sign-in installs
      now try again at the next two sign-ins and write a readable log, and Verify in
      the app reports the app as not installed; there is still nothing on the device's
      own screen.
- [x] The app's own Windows download was very slow in one real run on
      10 December 2026 (reported as 0.4% in five minutes on a 1 Gbps wired link), and
      Microsoft then refused a download link. Not measured and not explained; measure
      the transfer the next time Microsoft gives a link. Measured on a GitHub Windows
      runner on 13 Dec 2026: 30.2 MB/s (253 Mbit/s), with the speed in the summary of
      every weekly run. A runner is not a home connection, so the slow run is still
      not explained.
- [x] Every Deck install run on a real Deck OLED over SSH (11 Dec 2026), on SteamOS
      3.9.5: a script with every choice on (39 apps, Decky and its plugins, the Proton
      tools, EmuDeck, Sunshine, Remote Desktop, Tailscale, SSH, StickDeck, the Waydroid
      installer, four password managers), run four times: on top of what was there,
      from nothing after 45 apps were uninstalled, and twice more with everything
      already there. Three faults found and fixed: Thunderbird's Flathub id was
      retired, so Verify could never pass it; a second run called 1Password a
      failure; the Waydroid installer staged was empty and its launcher pointed at a
      file that was not there, while the script said it was staged. After the fixes
      the script reports no warnings and Verify passes all 62 checks.
- [x] Clean reimage of the Deck (factory restore, SteamOS 3.9.8, 11 Dec 2026): setup
      from the app, then "Verify over SSH": all 61 checks passed. Decky and 30
      plugins installed from nothing, and the Deck came back at its fixed address.
- [x] Emuchievements from the Decky store (2.0.5) crashes Game Mode on the current
      Steam client whenever a game's page opens; the restore put it back. Setup now
      installs a pinned fixed build (2.0.14, checked against its SHA-256) while
      the store still offers 2.0.5, replaces 2.0.5 where it is already installed,
      and Verify fails 2.0.5 by name. `DECKY_PLUGIN_PINS` in `deck-apps.ts`.
- [x] Game Theme Music came out of setup without its helper program, `yt-dlp`
      (real Deck, 11 Dec 2026). A store zip can leave a helper out and list it in
      `package.json` (`remote_binary`) for the installer to download; Decky does
      that, and bootible's own unpacking did not. Setup now downloads each listed
      helper and checks it against the plugin's checksum, a plugin on the Deck
      with a helper missing is installed again, and Verify fails it by name.
      Verify had passed it: 61 of 61.
- [x] Game Theme Music 1.7.1-1 (the store's newest, October 2025) does not load on
      the current Steam client, helper or no helper: Steam's log says "Error
      loading plugin Game Theme Music (v1.7.1-1) TypeError: Cannot convert a
      Symbol value to a string". Its repo was archived in June 2025. Setup now
      installs release 1.8.2-1 of the MegalonVII fork while the store still
      offers 1.7.1-1, checked against a pinned checksum, and Verify fails the
      store's version. Gavin installed that build by hand from the ZIP on
      11 Dec 2026 and it loads. Its zip unpacks into a folder named "Game Theme
      Music", so setup removes the store's "SDH-GameThemeMusic" folder first;
      otherwise Decky would list the plugin twice.
- [ ] Take the Game Theme Music pin out once the Decky store offers a build newer
      than 1.7.1-1 that loads. The pin stops applying by itself when the store's
      version changes, so a new store build that is still broken would need a
      new pin.
- [ ] The Game Theme Music pin's install has not run end to end from bootible on
      a Deck (setup there needs the sudo password); the by-hand install of the
      same zip is what was seen working.
- [x] Verify fails a plugin that Steam could not load (12 Dec 2026). Decky
      writes "Error loading plugin <name> (v<version>) <reason>" to
      `~/.local/share/Steam/logs/cef_log.txt`; the plugin check reads it and says
      "Steam could not load it: <reason>". Only a line about the installed
      version counts, a later "Loaded <name>" clears it, and no log is not a
      failure. Tested against the line a real Deck wrote for Game Theme Music.
- [ ] The "Loaded <name>" line that clears a load error has not been seen in a
      real Deck's log. Its wording was wrong as first written and was corrected
      on 12 Dec 2026 from Decky's source (`frontend/src/plugin-loader.tsx`, read
      that day): Decky writes "Loaded <name> (v<version>) in <n>ms", and the
      check looked for the name followed by the end of the message, so a plugin
      that failed once and then loaded in the same Steam session kept failing
      Verify. The check now takes Decky's line with or without a version. Still
      not seen in a capture from a Deck.
- [ ] Take the Emuchievements pin out once the Decky store offers a build newer
      than 2.0.5. The script already goes back to the store by itself then; the
      pin is only dead weight. The fix is merged upstream (EmuDeck/Emuchievements,
      4 Dec 2026) but no build of it is published.
- [ ] The Emuchievements pin's install has not run end to end on a Deck: it needs
      the sudo password. Checked on the real Deck so far: the script parses, the
      download matches its checksum, and Verify fails the 2.0.5 that is there.
- [ ] Not covered by those runs, so to see on the clean reimage: Decky installed
      from nothing (it was already there); Tailscale installed from nothing (left
      alone so it need not be signed in again); the Deck's name and a fixed address
      (left alone so the SSH connection held); the sudo password question (the Deck
      had a temporary no-password rule); the Sunshine password question; and running
      the staged EmuDeck, Waydroid and StickDeck launchers by hand.
- [x] Every Windows install run on a real ROG Xbox Ally X over SSH (11 Dec 2026),
      Windows 11 Home: the script bootible.dev makes, with all 64 apps, Sunshine,
      Moonlight, the tuning and 22 removals, run twice. The half that follows the
      Windows permission prompt and the per-account installs were each started in
      the signed-in session by a scheduled task; the first window, its question and
      the permission prompt were not run. Run 1 took 26 minutes and put on 26 apps
      that were not there. Faults found and fixed: Chrome's winget package failed
      its hash check on both 10 and 11 December, so Chrome now comes from the
      package whose download address carries the version; Razer Synapse was logged
      as installed when winget had only opened Razer's own installer; the first
      window said "Setup is done." when four apps had not installed; Verify
      skipped the restore point, with a wrong reason, because it looked for the
      kit's name for it. Verify after the fixes: 116 checks, 111 pass.
- [x] Three apps did not install on Windows through winget, seen on both runs:
      ES-DE (winget's download address answers 404), Dolphin (winget only lists
      version 5.0 from 2016, and its address answers 403) and 8BitDo Ultimate
      Software (404). Gavin's call, 11 December 2026: install them another way.
      Each now comes from its maker's own site (`makerDownload` in the catalog):
      a page there names the current download, and bootible runs it (ES-DE's
      installer) or unpacks it into the person's own programs folder with a
      Start menu shortcut (Dolphin, 8BitDo). Run on the test Ally: all three
      installed, Verify 57 of 57, and a second run left them as they were.
- [x] The three maker downloads depend on a page each maker can change. If one
      moves, the log says "its page names no download" and Verify fails that
      app. A weekly job (`.github/workflows/maker-pages.yml`) now asks each page
      the way the device script does and opens an issue when a page names no
      download or the download is gone. Run from a PC on 12 Dec 2026: all three
      answered. The workflow itself has not run on GitHub yet.
- [x] Dolphin and 8BitDo are unpacked into the programs folder of whoever
      approved the Windows permission prompt. On a handheld with one account
      that is the person; with a separate administrator account it would not be.
      A GitHub Windows runner with a second, elevated administrator in the
      person's session showed it on 13 Dec 2026: both apps went to the approver's
      profile. Fixed: the device script unpacks them into the folders of the owner
      of the desktop in its session, and the runner checks that weekly.
- [ ] Not covered on the Ally, so to see on the clean reimage: the first window
      with A pressed and the Windows permission prompt; the removals taking apps
      off (they were already gone); Razer's installer finished by hand. The log
      line that named runstrip.bat is fixed (14 Dec 2026): no setup has one, so
      it now says the apps install for your account when the window is done, and
      `windows-real.yml` (job `ally-setup`) checks the log on a Windows runner.
      Playnite failed to go back on in run 2 only because the test removed it
      while it was running.

## Stage 4 — Finish "no typing on the handheld"

- [ ] Saved passwords unlocked on the phone (the second slice in
      [design-web-signin.md](design-web-signin.md)), so the script stops asking for the
      Sunshine password on the handheld. Built 12 Dec 2026 and tested in the repository
      only. On staging since 12 Dec 2026: migration `0006` is applied and the API is
      deployed, and its new routes answer (the phone script is served, a new request
      has no passwords to collect, a signed-out send is refused). The page to test
      from is `bootible-a2h.pages.dev/setup`, which follows main and uses the staging
      API. Production has had the same routes since its 13 Dec 2026 deploy.
      Still to do, in order: one run with
      a real phone and a handheld (scan, allow, type the sync passphrase, pick a profile,
      download, run, and see the script set the password and take it out of its file);
      the same on production; then delete
      [plans/phone-unlock-passwords.md](plans/phone-unlock-passwords.md).
- [x] The "Send to my handheld" short code (slice two in
      [design-web-builder.md](design-web-builder.md)). Built 12 Dec 2026, as
      six taps and no typed command (Gavin, 12 Dec 2026): the last step's
      **Send to my handheld** saves the choices for 7 days and shows a
      6-character code; **Enter a code** on the first screen is a pad of big
      buttons that loads them. bootible's server keeps choices only and never
      makes a script. Passwords are refused by the server and never sent by the
      page. Reads and saves are limited per address, and the code travels in
      the request body so it is not in the request log. Tested with stand-ins
      for the server's store and the browser. Seen end to end on staging
      (12 Dec 2026, Chrome on a PC, the pull request's preview page): Steam
      Deck choices with two ticks changed and a device name typed, **Get a
      code** gave a code, and in a fresh tab **Enter a code** refused a wrong
      code and loaded the right one onto the last step with the same choices.
      Merged and live on 12 Dec 2026 after the production API was deployed:
      on `bootible.dev/setup` a Windows handheld's choices gave a code, and a
      fresh tab loaded them from it onto the last step. Not seen on a
      handheld's own browser.
- [x] Keep the choices on the browser setup page across a reload. Built 12 Dec
      2026 (`web/keep.ts`), on the close-out plan's default: a reload returns to
      the same step with every choice as it was. The choices are kept in that
      browser tab only and go when it closes. Passwords are never written down
      and never read back. Seen in Chrome on a PC, on the pull request's preview
      page, for the Steam Deck: two ticks changed on **Choose what gets set up**
      and a device name and Sunshine user name typed on the next step all came
      back after a real reload, on the same step, and what the tab kept held no
      password. The Windows handheld route was seen on 12 Dec 2026 in a
      Chromium browser on a PC: a base picked, two ticks changed and a device
      name typed came back after a real reload on the same step, all 116 tick
      boxes as they were, and what the tab kept held no password field's
      contents. Not seen: any browser on a handheld. With a GitHub name in the choices the first screen
      after a reload waits up to five seconds for GitHub.

- [x] A desktop wallpaper choice for the Deck, in the app. Gaming Mode has no
      wallpaper, so this is the Desktop Mode one. The Deck's **Personalise**
      section has **Choose Desktop Mode wallpaper…**; the image goes on the stick
      beside `provision.sh`, the script copies it to
      `~/.local/share/wallpapers/` and sets it with `plasma-apply-wallpaperimage`,
      and Verify checks the image is there and the desktop uses it. Only the
      file's name is written to the stick, never its path on the PC.
- [x] The Deck wallpaper step seen working on a real Deck (12 Dec 2026): the
      step from the generated script, run on its own in Desktop Mode with the
      image beside it, set the wallpaper, and Gavin saw it on the desktop.
- [x] The Deck wallpaper through a stick, end to end (real Deck, 12 Dec 2026):
      picked in the app, the stick carried `wallpaper.jpg` beside `provision.sh`
      and `config.json` named it by file name only, the whole script ran with
      "wallpaper set (Desktop Mode)" and 0 warnings, and Verify generated from
      the Deck's saved choices gave 63 of 63, the wallpaper check among them.
      The same run left the fixed Emuchievements and Game Theme Music builds as
      they were ("already installed").
- [x] Verify from the app itself (**Verify over SSH**) with the wallpaper and
      keyboard checks in it: Gavin ran it against his Deck on 12 Dec 2026, with
      the exe built from main at b48f380, and it passed.
- [x] The Desktop Mode keyboard was cut off at display scales above 100%
      (Gavin, 12 Dec 2026). Setup now installs "Fit the Steam keyboard", on by
      default: 96 dpi for X11 apps makes the keyboard the screen's width, a KWin
      rule pins it above the panel, and a watcher re-applies both at login and
      on every scale change (`deck-keyboard-fit.ts`). On a real Deck the step
      held at 100%, 125%, 135% and 150%. Steam's own switch and `xrdb` changed
      nothing; `[Xwayland] Scale` would blur every X11 app.
- [x] The keyboard fit through a restart of the Deck (12 Dec 2026): at 135% the
      watcher ran once in the new session, the dpi figure and the rule were in
      place, and Gavin saw the keyboard fit.
- [x] Proton-GE got HTTP 403 on a stick run (Gavin, 12 Dec 2026): GitHub's API
      allows 60 lookups an hour per address without a sign-in, and the Deck's
      address had none left. Proton-GE and StickDeck now read the newest release
      from where github.com sends `releases/latest`, which is not limited, and
      ask the API for the file list only as the fallback, for when a project
      renames its files (Gavin, 12 Dec 2026). Proton-GE is left alone when the
      newest one is already on the Deck (it was downloaded again, about 600 MB,
      on every run). Seen on the real Deck with the API still refusing:
      "GE-Proton11-17 is already installed". Both lookups return the right file
      against real GitHub from a PC; the fallback has not run on a Deck.
- [ ] The new Proton-GE download has not run on a Deck: only the lookup and the
      "already installed" path have, since the Deck already had the newest one.
- [x] The keyboard fit and the Proton-GE fix through a stick (Gavin's Deck, 12
      Dec 2026, exe built from main at 9f573bb): the record shows "Proton-GE
      GE-Proton11-17 is already installed; left as it is", "StickDeck installed",
      "wallpaper set (Desktop Mode)", "the Steam keyboard fits the screen at any
      display scale" and "provision finished; 0 warning(s)". The Deck's saved
      choices now hold the keyboard fit, and the checks generated from them, run
      over SSH, gave 64 of 64, the keyboard and wallpaper checks among them.
- [ ] The keyboard fit's switch has not been looked at in the running app. On
      the browser setup page it was read on 12 Dec 2026: **Fit the Steam
      keyboard**, ticked by default for the Steam Deck, with its one-line
      warning that Steam's own windows stay at 100% size. The app draws the same
      screen from the same code, but its window was not opened.
- [x] A stick swapped while the Deck sleeps comes back unreadable (12 Dec 2026):
      the Deck slept with the stick mounted, the stick was rewritten on the PC
      and put back, and on waking the Deck wrote its remembered boot record over
      the new one (main and backup exFAT boot records then had different volume
      serials, so the checksum failed and neither SteamOS nor Windows would
      mount it). Writing the stick again fixed it. Not an app fault; the stick's
      README now says to eject the stick on the Deck before taking it out, and
      not to take it out or rewrite it while the Deck sleeps with it in.
- [x] "Windows blocked access to the drive or folder" on the Watching for your
      device screen (Gavin, 12 Dec 2026). The detail was `bind EACCES
      0.0.0.0:50474`: a game on the PC held the UDP port bootible listens on, and
      Windows answers EACCES for that, which the drive rule caught. The screen
      now names the program ("World of Warcraft is using the network port...").
- [x] The port bootible listens on for devices moved from 50474 to 24474
      (Gavin's decision, 12 Dec 2026). 50474 is inside the range Windows and
      macOS hand out to any program that asks for a free port (49152 to 65535),
      and Linux's starts at 32768; 24474 is below both and has no service
      registered on it. The app still listens on 50474 when it is free, so sticks
      already written are heard, and it is no longer an error when it is not.
      Tried on the PC with the game still holding 50474: the listener started
      and heard a test announcement on 24474.
- [x] The new port through a device (Gavin's Deck, 12 Dec 2026, exe built from
      main at b48f380): the stick's setup script and the Deck's announcer both
      use 24474, the record shows 51 steps and "provision finished; 0
      warning(s)", and on the PC bootible held both 24474 and 50474. Gavin then
      ran **Verify over SSH** from the app and it passed.
- [ ] No Ally has announced itself on 24474 yet.
- [ ] The keyboard fit costs X11 apps their scaling: Steam's own windows draw at
      100% size while the desktop is scaled. With a second screen the keyboard's
      place is left to Steam. The keyboard's Move key is overridden by the rule.
      The stick's README still has the person lower the scale before the first
      run, since the fix is not there until setup has run.
- [ ] The Deck wallpaper for a script made on the browser page. Built 12 Dec
      2026 (Gavin: carried in the script for a download, kept for 7 days for a
      short code). **Choose Desktop Mode wallpaper…** is on the page's second
      step. The picture is redrawn in the browser as a JPEG no longer than
      3,840 pixels on a side and no heavier than 3 MB, which also drops where
      and when a photo was taken, and it is carried inside the downloaded
      script. **Send to my handheld** uploads it beside the choices and says so
      first; it is kept in the API's key-value store under the same code and
      goes when the code does.
      Seen in Chrome on a PC, on the pull request's preview page: an 8 MB,
      5,000 by 3,000 picture became a 373 KB, 3,840 by 2,304 JPEG inside a
      528,000-character script; a text file was refused with a message; the
      list on the last step named the wallpaper. Tests run the script's
      wallpaper step under bash and get the same bytes back.
      Seen on staging, 12 Dec 2026 (API deployed from the branch): **Get a
      code** uploaded the picture and gave a code; a fresh page took the code
      with six taps, read the choices and then the picture (373,039 bytes,
      3,840 by 2,304), and the script it downloaded carried it.
      The production API has the routes since its 13 Dec 2026 deploy (an
      unknown code is answered "gone").
      Not ticked: the script has not run on a Deck; a Windows handheld's
      wallpaper and lock screen are still not offered on the page.
- [ ] Answer yes or no with the controller (Gavin, 7 Dec 2026). Wherever a setup script
      running on the handheld asks a yes or no question, A means yes and B means no,
      beside the keyboard. Windows: controller A and B. Linux and the Deck: evtest
      code 304 `BTN_SOUTH` (A) is yes, code 305 `BTN_EAST` (B) is no.
      Windows built 11 Dec 2026: where Windows reports a controller (XInput) the
      script asks for A or Y, and B or N; other keys and buttons are ignored, a button
      already held does not count, and a button pressed while another window is in
      front does not count. With no controller the wording and keys are as before.
      Tested with stand-in buttons.
      Deck built 11 Dec 2026, and not as first written: on a real Deck OLED in
      Desktop Mode, A and B sent nothing on the gamepad device, so codes 304 and
      305 never arrive there (Steam keeps the buttons and types Enter and Escape).
      The script reads the controller's raw reports instead, which the signed-in
      user may read: byte 8 has A as 0x80 and B as 0x20. The prompt code was run on
      that Deck and took A as yes and B as no. Not ticked, for three reasons:
      - Not pressed on a real Ally. Two things to see there: that the Ally's own
        buttons reach the script when Armoury Crate is in its desktop control mode,
        and that the script's window counts as "in front" in Windows Terminal.
      - On the Deck only the prompt code was run, not a whole setup script from
        Konsole. To see there: that the Enter Steam types for A does not reach the
        sudo password question that follows. The Deck does not check which window
        is in front. Only the Deck OLED was read; the LCD Deck is assumed the same.
      - Other Linux handhelds are not built. Codes 304 and 305 may be right there.

- [ ] A choice of streaming host and client (Gavin, 8 Dec 2026): Apollo beside
      Sunshine, and Artemis beside Moonlight. Artemis Qt
      (github.com/wjbeckett/artemis, GPL-3.0) has Windows, macOS, Linux, Flathub and
      Steam Deck builds; Android is a separate project.
      Looked up on 12 Dec 2026, and it needs Gavin's decision before any build:
      - Apollo is a Windows program only, so it could sit beside Sunshine on the
        Ally and never on the Deck. winget has it (`ClassicOldSong.Apollo`,
        0.4.6). Its last full release is July 2025.
      - Artemis Qt has no full release, only development builds, the newest
        from August 2025. It is not on Flathub or winget, so it would install
        from a development file on GitHub.
      - Artemis for Android is already in the app list.
      - Apollo added to the Windows app list on 12 Dec 2026 (Gavin: yes to
        Apollo, no Artemis Qt). It installs from its GitHub release, not winget:
        winget lists its installer as a portable program, so winget would copy
        the installer and never run it. The installer's kind (NSIS, silent with
        `/S`) and its name in Windows' installed list ("Apollo") were read from
        Apollo's source. The install, the check that finds it afterwards, and
        Apollo beside Sunshine are checked on a GitHub Windows runner
        (`windows-real.yml`, job `ally-setup`, 14 Dec 2026). On some runs
        Apollo's own installer crashes part way (0xC0000374) after writing its
        installed-list entry. That showed two faults, both fixed: the retry at
        the next sign-in was not queued when the profile had no RunOnce key,
        though the log said it was; and Verify called the half-installed Apollo
        installed. The runner also showed the two run one at a time: Apollo's
        service will not start while Sunshine's runs, and runs on Sunshine's
        ports when alone. Both start with Windows, so after a restart either
        could win. Gavin chose on 15 Dec 2026: with both picked, the streaming
        section asks which one "Starts with Windows" (Sunshine unless Apollo
        is chosen); the setup stops the other and sets it to start by hand,
        and Verify checks "Only <chosen> starts with Windows". If Apollo's
        installer is put off to the next sign-in, its service can't be set
        then, and Verify says so. Not yet run on the runner or an Ally.
        Streaming with Apollo is not covered. Its login is
        not set for the person as Sunshine's is; Apollo asks on first open.

## Stage 5 — macOS, then Linux (the go-live gate)

- [x] The media plan in core, so the macOS and Linux writers carry out the same
      layouts as Windows ([media-plan-stage-1.md](plans/media-plan-stage-1.md),
      test matrix roadmap stage 1). Built and merged (pull request 97). A real
      Deck stick written by a build with it ran clean on 12 Dec 2026, and a real
      Ally installed Windows by itself from a Mac-written one on 16 Dec 2026.
- [ ] macOS app, with notarization ([macos-stage-2.md](plans/macos-stage-2.md), test
      matrix roadmap stage 2, in four pull requests). A (merged): the Mac build,
      its CI host job and the macOS writer tested on disk images. B1 (merged,
      pull request 100): the app
      writing the Deck sticks on a Mac behind one password prompt; a Deck booted
      one into SteamOS recovery on 16 Dec 2026. B2 (merged, pull request 104): the
      Windows installer on a Mac (the
      ISO download without Fido, and `wimlib`, built from source and shipped with
      its licence and source, to split the install image); an Ally installed
      Windows by itself from one on 16 Dec 2026. C: signing and notarisation on release
      tags, with the shipped `wimlib-imagex` signed inside the app, and the
      app's own updates on macOS. Built; Gavin's Developer ID (team 22QHPCRB6C)
      and App Store Connect key are in hand. Needs a release tag's Mac build
      opened on a real Mac to finish: one "downloaded from the Internet"
      question saying Apple checked it, then it opens. CI already checks a
      quarantined copy from each dmg and zip with `syspolicy_check`.
- [ ] Linux app, with packaging, so bootible can run on the handheld itself. Built:
      the AppImage, and all the sticks written from Linux, the Windows installer
      included (pull requests 121, 179 and 184). CI writes them to loop devices and
      opens the app on SteamOS, Bazzite, CachyOS Handheld and ChimeraOS. Left: the
      app on a real machine, writing a real stick. A Deck in Desktop Mode can do it
      without being wiped. Plans: [Linux Mint](test-matrix/linux-mint-test-plan.md)
      and [the Deck](test-matrix/linux-steam-deck-test-plan.md).
      The Linux Mint tester's alpha.5 run (18 Dec 2026, Mint 22.3, Cinnamon): every
      test passed except 7, where the computer was offered the same streaming app as
      the handheld, not the other end. Fixed, with the wording and summary notes from
      the same report. Still open from it, each needing a look on a real Cinnamon
      desktop:
      - [ ] After a Windows stick is written, the desktop asks for the password again
            to delete a loop device, with no word from bootible about why. Either
            avoid the prompt or say beforehand what it is for.
      - [ ] While bootible waits for the person during a long write, nothing on a
            Cinnamon desktop draws the eye. The app flashes its window and sends a
            notification (`job-shell.ts`) only when its window isn't focused; check
            what Cinnamon shows, and whether the password could be asked for once,
            at the start.
      - [ ] On the SteamOS stick, 15 to 20 seconds pass between bootible saying the
            password will be asked for and the prompt appearing. Find where they go.
- [ ] Controller navigation, 44px targets and the admin prompt with a controller
      (UI review findings 80–85), which arrive with the on-device build.
      Built in the renderer on 12 Dec 2026 and checked in a browser at 1280×800
      and 1280×672, not yet with a real controller on a handheld:
      - 80: the D-pad or left stick moves focus to the nearest control, A presses,
        B is Back, the bumpers change tab, the right stick scrolls and Menu goes to
        the screen's main button (`lib/controller.ts`). Only controllers with the
        standard layout are listened to, so a flight stick or wheel does nothing.
      - 81: with a finger or a controller every control is at least 44px
        (`lib/input-mode.ts` marks the page, `styles.css` raises the control tokens).
      - 85: a controller gets a ring twice as heavy.
      - 84, first half: the app says "Tap Yes on the screen." for the Windows
        permission prompt when a finger or controller is in use. A controller still
        cannot answer that prompt itself: Windows shows it outside the app.
      - A window 720px tall or shorter gives its height to the content (smaller
        bars, padding and title).
      The write screen was measured the same way on 12 Dec 2026, with stand-in
      drives and no real write: choosing a drive, the erase tick box, **Write
      USB**, waiting, progress with **Cancel**, the finished panel with **Eject**,
      the erase question, the three tabs and the app's sign-in, two-factor and
      sync passphrase screens. Nothing was under 44px and everything could be
      reached with the D-pad. Not measured: the done, watch and verify screens
      with real results in them, the saved profile list and the account menu.
      82 (the window was taller than the Ally's work area) is in pull request
      125, 83 (an on-screen keyboard for text boxes) in 133, and 84's second
      half (on-device apply without a PowerShell console, with its steps shown
      in the app) in 136, all merged by 13 Dec 2026 and none tried on a real
      handheld yet. Left: one run with a real controller on a Deck and an Ally,
      in [handheld-test-plan.md](test-matrix/handheld-test-plan.md).
- [ ] Auto-update. Built for Windows, Linux, the Mac and Android (pull requests 151,
      152 and 161), and checked in CI on Windows and an Android emulator. Left: one
      real update between two releases.

## Stage 6 — Launch

- [x] Set `RESEND_API_KEY` on the production API. Set by Gavin on 12 Dec 2026 and
      listed among production's secrets. Not proven by a sent email: the first
      sign-up on production is the check.
- [ ] Passkeys, as the last build step. Gavin, 13 Dec 2026: a passkey belongs to
      `bootible.dev`, and the phone page is built before passkeys inside the apps.
  - [x] The account system and the phone pages: **Use a passkey** to sign in and
        **Add a passkey** after allowing a device. Built 13 Dec 2026, tested against
        the real account system with a software passkey; see "Passkeys on the phone
        pages" in [design-web-signin.md](design-web-signin.md).
  - [x] Migration `0007` and the API on staging (13 Dec 2026). Gavin added a
        passkey there from his phone the same day.
  - [x] On a real phone: sign in with the passkey (Gavin, staging, 13 Dec 2026).
  - [x] Migration `0007` and the API on production (13 Dec 2026, on Gavin's
        go-ahead, with migration `0006`). No passkey has been added there yet.
  - [x] A place to see and remove the account's passkeys: `/passkeys` on the
        API's address, built 13 Dec 2026.
  - [ ] The account space, on the web and in the app: passkeys, password,
        email, two-factor, sync passphrase, sign-ins, linked providers and
        deleting the account. Designed in `design-account-space.md`
        (13 Dec 2026). It replaces the `/passkeys` page.
    - [x] Step 1: the web page at `/account`, with Passkeys and Where you're
          signed in (13 Dec 2026).
    - [x] Step 2: Password and Two-factor sign-in, and a password asked
          for before a passkey is removed (13 Dec 2026).
    - [x] Step 3: Email, changed by a link sent to the new address
          (13 Dec 2026).
    - [x] Step 4: Other ways to sign in, linking and unlinking Google,
          GitHub, Discord and Twitch (13 Dec 2026).
    - [x] Step 5: Delete account, which now removes everything held for
          it and asks for proof (13 Dec 2026).
    - [x] Step 6: Sync passphrase on the web: change it, set a new one
          with the recovery code, get a new recovery code (13 Dec 2026).
    - [x] Steps 1 to 6 looked at on staging with a real account, the sync
          passphrase against a real key (13 Dec 2026, a test account that
          was deleted at the end; Gavin linked the four providers on his own).
    - [x] On production (13 Dec 2026, Gavin's go-ahead). Not yet used there
          with a sign-in.
    - [ ] The account page asks for Cloudflare's analytics script and its own
          rules block it: one console error on every load. Stop asking for it.
    - [ ] After a new email is confirmed, the page shows the new address but
          does not say it changed.
    - [ ] The recovery code wraps onto two lines in its dialog.
    - [x] Step 7: the app's Account screen, opened by **Manage account**
          in the account menu (13 Dec 2026). Not yet seen in the app's window.
    - [ ] The app's menu and its Account screen both turn two-factor on and
          off: keep one.
    - [ ] In the app: add a passkey, link a provider, get a new recovery code.
  - [ ] Passkeys inside the apps: Android (Credential Manager and a Digital Asset
        Links file on `bootible.dev`), Windows (a native call from the app), Mac
        (Associated Domains, after Apple signing). Linux has no system passkeys,
        so it keeps the phone.
- [ ] Close what is left of the 12 gaps in [personas.md](personas.md) ("What the
      current site and app get wrong"). Checked against the code on 12 Dec 2026:
      4 are closed, 7 partly and 1 is open, listed in
      [findings-launch-claims.md](findings-launch-claims.md). The open one and
      most of the part-closed ones need the Linux and Android apps. Two are one
      sentence each (choose now for a device still on its way; back up before
      an erasing install) and wait for the launch copy.
- [x] Production, in this order: migrate the database, deploy the API, confirm
      `POST https://api.bootible.dev/api/link` with `Origin: https://bootible.dev`
      answers 200; deploy the device check endpoint (`bootible-sightings`).
      Done 12 Dec 2026 on Gavin's go-ahead: migrations 0002 to 0005 applied (the
      database held no users or profiles), the API deployed, and the link route
      answers 200 for bootible.dev and 403 for another origin. The device
      check endpoint was not part of that go-ahead; it went out on 13 Dec 2026
      with the next API deploy (see the top of this file).
- [x] Check every claim on `/preview` against what shipped. Done from source on
      12 Dec 2026: 31 claims, 8 lines not true yet, each with what would make it
      true, in [findings-launch-claims.md](findings-launch-claims.md). The page
      is not changed. Two lines need the network and were not judged (what is
      on GitHub Releases, what the docs site says).
- [x] Before `/preview` is promoted, make its 8 untrue lines true or reword
      them (13 Dec 2026). The Linux and Android apps are built, so "For
      Windows, Linux and Android" stays. Reworded: the Deck loses "On the Deck
      itself" (the Linux app can't set up the machine it runs on); the Thor
      itself installs apps one confirm at a time; the Thor is cable only until
      wireless pairing exists; the Thor Lite is not named; the Ally stick
      follows a factory restore; recommended items start ticked. Check again on
      the day, since "macOS is on the way" stops being true and the Thor lines
      are unproven until a real Thor runs them.
- [ ] Promote `/preview` to the home page.
- [ ] One listen-through of the app with Narrator.
- [ ] Renew the signing certificate if launch is near 2027-04-16.

## When the AYN Thor arrives

In hand. Research:
[research-ayn-thor.md](research-ayn-thor.md),
[research-ayn-thor-setup.md](research-ayn-thor-setup.md),
[research-ayn-thor-video-settings.md](research-ayn-thor-video-settings.md),
[research-handheld-toolkit.md](research-handheld-toolkit.md).

- [x] The ADB capture session (18 Dec 2026): `registry/devices/ayn-thor.yml` holds
      what was read.
- [x] Lift the preview (18 Dec 2026): app installs passed on a real Thor, from the
      Android app and from the PC over the cable.
- [ ] Device check page: record the real make, model and codename; find the command that
      reports both screens; extend the redaction list from the dump. (Screen sizes are
      sent: Gavin, 8 Dec 2026.)
- [ ] Wireless pairing (`adb pair`) in the app; USB and an already-connected Wi-Fi device
      work now.
- [ ] Verify for Android.
- [x] Performance and fan modes: set over the cable by the PC app (18 Dec 2026).
- [ ] L2/R2 mode and the 80% charge limit could be set the same way. The keys are in
      [research-ayn-thor-setup.md](research-ayn-thor-setup.md); which L2/R2 number is
      which mode still has to be read.
- [ ] Dual-screen emulator layouts (each emulator's settings file has to be read
      first). Listed as skipped when applying, never as done.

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
