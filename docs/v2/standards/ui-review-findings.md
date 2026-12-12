---
description: Full UI/UX overhaul review of packages/app (renderer, main process, branding, new icon) — findings, colour inventory, component audit and a draft DESIGN.md. Nothing here is fixed yet.
tags: [standards, ui, ux, review, findings, design-system, palette, icon]
audience: { human: 60, agent: 40 }
purpose: { findings: 80, design: 20 }
---

# UI review: bootible desktop app (`packages/app`)

Reviewed 2026-12-01. Nothing has been changed. Findings are numbered so they can be approved by number.

**Stack:** Electron 42, vanilla TypeScript, one hand-written `styles.css` (3,049 lines), no component library.
**Platform/input:** Windows desktop, mouse and keyboard. On-device use (touch, controller) is **not yet answered**; see "Needs your decision".
**Brief:** `docs/v2/standards/ui-ux-standards.md` for behaviour (cited as "brief §N"). No visual brief exists; a draft `DESIGN.md` is at the end, provisional.
**Covered:** all 32 views in the router, the sysbar and footer, all 17 shared components, the whole main process and preload, `styles.css` in full, and docs-site branding. Reviewed from code. The app was also run (at 136% display scaling) and these screens were looked at on screen: welcome, platform, apps, build, setup, provision, done, failed, android, deckbuild, connect. The rest were not visually checked. No USB write, ADB install or sign-in was run, so behaviour during those is read from code.

Paths below are relative to `packages/app/src/`. `html` = `renderer/index.html`, `css` = `renderer/src/styles.css`, `r/` = `renderer/src/`, `m/` = `main/`.

## Outcome (2026-12-01, after `fix all`)

Everything below this section is the review as written, before any fixes. This section records what happened to it. All of it is uncommitted.

**State:** typecheck clean, lint clean, 1,125 tests pass, the app builds. The three flows were walked in the running app at the default size, at 800×560, at a 520px-wide viewport (200% scaling) and with a forced-colours theme emulated.

**Fixed:** findings 1 to 79, with the exceptions listed under "Not done" below. In summary:

- The seven mock screens are deleted. Routes now name tasks: `platform`, `devices`, `home`, `configure`, `apps`, `access`, `media`, `watch`, `verify`, `done`. Old hashes redirect. Windows, Deck and Android all run through the same screens via a capability registry (`lib/capabilities.ts`, `features/wizard/`, one adapter per family).
- One media shell (`MediaBuilder`, `WriteFlow`, `ProgressPanel`, `CompletionPanel`, `UsbSetupFlow` for Android) with a named erase confirmation, cancel, retry, and a completion panel.
- Long operations are tracked jobs: close guard, single instance, PC kept awake, taskbar progress, declined-UAC detection, no 30-minute cut-off, plain-language errors with raw detail folded away.
- The stylesheet is tokenised to `DESIGN.md`: yellow brand, three text greys, semantic colours, one focus ring, forced-colours rules, hover gating, reduced motion. Archivo is bundled.
- Shared components built or completed: `Field`, `Tabs`, `ChoiceCards`, `ConfirmDialog`, `StepList`, an inline-SVG icon set, and the gaps listed for the existing ones.
- Sign-in, two-factor (backup codes, text secret, cancel), account menu, window menu, context menu, saved window bounds, minimum size.
- The new mark is the app icon, in-app logo and favicon, and the docs-site logo and palette.

**Not done:**

| Item | Why |
|---|---|
| Findings 80 to 85 (on-device: controller, 44px targets, UAC with a controller) | Decided: Windows desktop first; on-device comes with the Linux and Android builds. Built on 12 Dec 2026: 80, 81 and 85 in the renderer (controller navigation, 44px targets, a heavier ring), and the first half of 84 (the app says to tap Yes). 82 (the first window fits a handheld's screen) is in pull request 125. 83 (an on-screen keyboard for text boxes, `components/OnScreenKeyboard`) built on 13 Dec 2026. Open: the second half of 84 (on-device apply shows a PowerShell console). None of it has been used with a real controller on a handheld. |
| Landing page logos and palette in `cloudflare/` (part of finding 66) | It is the live bootible.dev site; only its favicon file was replaced. Needs Gavin's decision. |
| Wi-Fi ADB pairing (finding 9) | Not built. The copy no longer promises it. |
| Android dual-screen toggle still only yields a skipped step | Same kind of placeholder as finding 42; left in because it was not listed. |
| A loaded Android profile carrying old performance/fan values shows two skipped steps | No way to clear them yet. |

**Not verified, needs a real device or account:**

- A real USB write, Deck provision and Deck reimage, including: declining the admin prompt, Cancel at each phase, Retry after failure, closing the window mid-write, and a second stick straight after. The two PowerShell scripts gained a `-CancelFile` parameter that has only been syntax-checked.
- "Format first" on the factory-image kit.
- Sign-in, social sign-in, sync passphrase and two-factor against the real service. "Cancel setup" in two-factor assumes the server's disable endpoint accepts the password just typed.
- Android setup against a real handheld.
- The docs site has not been built or viewed.
- A real Windows contrast theme (only the browser's forced-colours emulation was checked).

## Verdict

The biggest problems are not visual. A USB write or Deck reimage cannot be cancelled, hangs forever if the Windows admin prompt is declined, keeps erasing the disk if the window is closed, and leaves no retry afterwards. Nine of the 32 screens are unreachable mock-ups with hard-coded sample data that still open by hash. The brief's "same task, same screen" contract is not met: Deck has seven `deck*` routes, Android has its own single page, and the build screen exists three times.

Visually the app has a real identity (amber, mono read-outs, corner-labelled panels), but there is no design system under it: 13 colour tokens and nothing else, 21 font sizes, 13 radii, no focus ring, no success or warning colour, and three unrelated brand marks across the app and the docs site.

## What's working (keep these)

- A distinct look that is not the stock AI look: amber on near-black, JetBrains Mono read-outs with a slashed zero, the corner-labelled panel.
- The shared components are real for app pickers, profiles, network, SSH, streaming, remote access, disk selection and verify. They are DOM-only, tested and take data and callbacks.
- `StatusMessage` and `DiskPicker` do loading, empty and error-with-retry properly.
- Native primitives where they exist: `<details>` groups, native checkboxes with indeterminate, native select, `role="alert"` on auth errors, real `<button>`s everywhere.
- Layout stability: stable scrollbar gutter, reserved error height, `show: false` until ready, no welcome flash.
- Motion is restrained: 120 to 150ms, no `transition: all`, nothing animating layout.
- Safety that is already right: "Run on device" has a native confirm that names the device and defaults to Cancel; eject checks the drive has really gone; Android has dry run, per-step independence and an undo receipt; the "hasn't been tried on a real Thor" notice is honest.
- Social sign-in through the system browser with a loopback listener and state nonce; fail-closed token storage.
- The 93-logo SVG pipeline with a monogram fallback.
- `needsDevicePick` as a pattern (it needs wider coverage, finding 31).

## Screens covered

| View | What it is | Reached from |
|---|---|---|
| sysbar / footer | Brand button, account chip, "v2 · local" status; tagline and module count | Every view |
| welcome | Sign in, create account, four social buttons, skip | Default when signed out |
| synckey | Sync-key setup, unlock, recovery, reset | After sign-in |
| verifymail | "Check your inbox" | After sign-up, or sign-in before verifying |
| twofa | Six-digit code during sign-in | Sign-in with 2FA on |
| twofasetup | Enable or disable 2FA, QR, backup codes | Sysbar 2FA button |
| platform | Windows / Linux / Android cards | After welcome; brand button |
| devices | Device cards for the platform | platform |
| home | Device summary | devices |
| base | Three base cards (ROG) | home |
| customise | Module toggles, removals, profile load (ROG) | base |
| apps | Grouped app picker (ROG) | customise |
| account | Account, name, network, edition, streaming, RDP, SSH, profile save (ROG) | customise |
| wifi | SSID and password (ROG clean bases) | account |
| build | Tabs: Build USB / Export / Run on device (ROG) | wifi or account |
| watch | Beacon list and SSH verify | build, deckbuild |
| done | Export receipt; also reused for "Applying" and "Blocked" | export, run on device |
| deck | Deck config hub | home (Deck) |
| deckapps, deckemu, deckplugins, deckpm | Four Deck pickers | deck |
| decksetup | Name, network, streaming, remote access, SSH, browser | deck |
| deckbuild | Tabs: Provision USB / Full reimage / Export | decksetup |
| android | Everything for Android on one page | home (Android) |
| verify | Check an existing device over SSH | home, when the device has the capability |
| provision | Dry-run log over mock markup | Only a no-preload fallback |
| bundles, setup, connect, empty, failed, review | Mock screens with hard-coded data | **Unreachable** except by typing the hash |

## Findings

Severity: **Block** = a user cannot do something, or it is inaccessible. **Fix** = visibly wrong or inconsistent. **Polish** = finish and feel.

### Block

| # | Lens | Where | What's wrong (what the user sees) | Fix |
|---|---|---|---|---|
| 1 | Desktop | `m/index.ts:43` | No close guard. Closing the window mid-write quits the app while the hidden elevated writer (`m/usb.ts:310`) keeps erasing the disk unseen. Closing mid-ADB install kills it. | Track active jobs; on close, confirm and name what is running. |
| 2 | States | `m/usb.ts:310-312`, `m/deck-usb.ts:178-182`, `r/features/rog/usbwrite.ts:219-223` | If the Windows admin (UAC) prompt is declined, nothing reads the launcher's result. The screen stays on "Preparing — accept the Windows admin (UAC) prompt…" at 1% forever. | Watch the launcher's exit, emit "Windows permission was declined" with Retry, and time out when no first progress line arrives. |
| 3 | States | `r/features/rog/usbwrite.ts:215-216`, `r/features/deck/media.ts:71-72,177-178` | Starting a write hides the erase checkbox and the Write button, and nothing shows them again. After a failure, a declined prompt or a finished write there is no retry and no second stick without restarting the app. | Restore the controls on error and done, and reset on entering the view. |
| 4 | States | `m/usb.ts:245-317`, `m/adb.ts:170`, `preload/index.ts:122-131`, `r/components/ProgressPanel.ts:10-23` | A USB write, Deck reimage or Android install cannot be cancelled; no cancel exists in main, preload or the UI (brief §3 step 6). | Keep the child handle, add a cancel channel and a Cancel button; where stopping is unsafe, say so. |
| 5 | States | `r/features/rog/stripkit.ts:92-98`, `html:357` | "Format first" erases a drive on a bare checkbox: no confirmation and no drive named. The target is a remembered drive letter that survives Refresh, so it can point at a different stick. If the format fails the copy carries on and ends on "✓ Copied" (brief §4.5). | Confirm in a `<dialog>` that names model, size and letter; clear the selection when the drive leaves the list; stop on format failure. |
| 6 | States | `m/cloud.ts:402-405`, `html:126-136` | A user who lost their authenticator cannot sign in: backup codes are issued at setup but the challenge only accepts a TOTP code. The screen also has no Back, and after a restart answers "No sign-in in progress." with no way out. | Add "Use a backup code" and "Back to sign in". |
| 7 | States | `html:399-462,465-490,517-572,652-677,908-972,383-398` | `bundles`, `setup`, `connect`, `empty`, `failed` and `review` are unreachable mock screens that still open by hash, with fake content: "Installing EmuDeck failed — network timeout", "Step 9 of 14", "14 of 14 steps", "~8 min". `provision` ships a "Skip to result (demo)" button. Confirmed on screen. | Delete them, their handlers (`r/main.ts:84-107,292-299`, `r/features/rog/catalog.ts:273-291`) and about 600 lines of CSS. |
| 8 | States | `r/features/android/connect.ts:301-307,88-91` | During "Set it up" the step list only renders once a result exists, so a multi-minute install shows only "Setting up…". After a dry run, the real run shows live steps under the stale verdict "Dry run: nothing on the device was changed." | Render events live while busy; clear the old result when a run starts. |
| 9 | States | `html:685-686`, `m/adb.ts` | Copy promises "USB cable or Wi-Fi (ADB)" but there is no pairing or connect UI or code. Wi-Fi only works if the user ran `adb connect` themselves. | Add pairing (address, port, code) or drop the Wi-Fi claim. |
| 10 | States | `r/features/android/connect.ts:294` | "Set it up" is disabled until the user has pressed "Check the device", and nothing says so. | Run the check on connect, or show the reason inline. |
| 11 | Access | `r/components/ToggleRow.ts:24`, `r/features/rog/customise.ts:39`, `r/features/deck/pickers.ts:168-185` | ROG customise rows and the 100+ Deck plugin rows put the checkbox in a `div`, not a `label`: no accessible name, and clicking the text does not tick it (on plugins it expands details instead). | Always render a `<label>`. |
| 12 | Access | `r/lib/router.ts:49-58` | Focus never moves on a view change; it is left on a button that is now hidden, so keyboard users re-tab from the header on every screen. The window title never changes. | Focus the new view's `h1` or first field; set `document.title`. |
| 13 | Access | `html:44,46,84,87,131,145,156,163`, `r/features/rog/account.ts:27-35`, `r/components/NetworkSettings.ts:53`, `SshAccessEditor.ts:86,114,134`, `ProfileBar.ts:38,98`, `DeviceReach.ts:57-66`, `PasswordField.ts:27` | Almost no input has a real label; they are named by placeholder or a sibling `div`. A filled field is announced as nothing. The placeholder text is also the lowest-contrast text in the app (finding 44). | Build the `Field` component the brief names (it does not exist) with `<label for>` and `aria-describedby` errors, and adopt it everywhere. |

### Fix: long operations and desktop behaviour

| # | Lens | Where | What's wrong | Fix |
|---|---|---|---|---|
| 14 | Desktop | `m/usb.ts:225` | Progress tailing stops silently after 30 minutes; a slow ISO download freezes on screen with no error. | Tail until the worker exits; show a stalled state. |
| 15 | Desktop | `m/host.ts:22`, `m/usb.ts:36,90,323`, `m/deck-usb.ts:60` | `execFileSync` inside IPC handlers blocks the main process: winget up to 5 minutes per app, format up to 3 minutes waiting on UAC. The window will show "Not Responding" (read from code, not observed). | Use async `execFile`/`spawn` with progress. |
| 16 | Desktop | `m/index.ts:8-20` | No `powerSaveBlocker`, no taskbar progress, no completion notification. Sleep can kill a long write and a minimised write shows nothing. | Hold a power block per job, mirror percent to the taskbar, notify on done or failed. |
| 17 | Desktop | `m/index.ts:34` | No single-instance lock. Two instances share one progress file and can write the same disk; main has no "write already running" guard. | `requestSingleInstanceLock()`; reject a second write. |
| 18 | Desktop | `m/index.ts:12` | Electron's default menu is live in packaged builds (only hidden). Ctrl+R reloads mid-write, Ctrl+W closes, Ctrl+Shift+I opens DevTools. | Custom menu with edit roles only when packaged. |
| 19 | Desktop | `m/index.ts:9-10`, `css:498,1186,1630,2216-2227` | No minimum window size, no saved bounds. At 150 to 200% scaling the 64px side padding and fixed two-column rows squeeze content. | `minWidth`/`minHeight` (about 800×560), persist bounds, collapse padding and columns under 760px. |
| 20 | Desktop | `m/index.ts:16-20`, `r/main.ts:156` | No `setWindowOpenHandler` or `will-navigate`: middle-click opens a bare Electron window and a dropped file replaces the app. | Deny and open externally in main. |
| 21 | Desktop | `m/index.ts:8` | No context menu, so right-click gives no Paste in the email, passphrase and recovery-code fields. | Add a `context-menu` handler with edit roles. |
| 22 | Desktop | `m/ipc.ts:143` | Deck export silently deletes any existing `bootible-deck` folder in the chosen location. | Confirm, or write to a new name. |
| 23 | States | `m/usb.ts:301`, `m/adb.ts:102,121`, `m/ipc.ts:120,128,143-148`, `m/cloud.ts:129,163,179`, `r/components/VerifyReport.ts:21`, `m/android-executor.ts:102,156-160` | Raw error text reaches the screen: PowerShell exception messages, "fetch failed", "Failed (HTTP 500)", "Download failed (404): https://…", ssh stderr, adb output, Electron's "Error invoking remote method…". | Return `{ok, error}` with plain copy and a next step; keep raw text behind a disclosure. |
| 24 | States | `m/usb.ts:352-354`, `m/adb.ts:114-117`, `m/discovery.ts:21-31` | Failures shown as empty: a failed disk scan reads "No removable USB drives found"; an adb failure or an `offline`/`no permissions` device reads "No device found"; a failed beacon bind reads "Listening…" forever (brief §4.4). | Throw or report, and give each its own message. |
| 25 | States | `r/features/deck/media.ts:80-82` | Main sends a specific error ("was the admin prompt declined?") and the renderer overwrites it with "Couldn't start the write." | Only use the generic text when no error arrived. |

### Fix: flows and screens

| # | Lens | Where | What's wrong | Fix |
|---|---|---|---|---|
| 26 | Consistency | `r/lib/router.ts:8-41` | Seven `deck*` routes and a separate `android` page for tasks ROG does on `customise`/`apps`/`account`/`build`. Four Deck picker views against ROG's one. The brief calls these out by name (brief "The contract", §1.2). | One route per task with device in state: configure, apps (with a mode), access, media. |
| 27 | Consistency | `html:310-328,807-825,835-853`, `r/features/rog/usbwrite.ts`, `r/features/deck/media.ts:60,166` | The write block (disk list, erase tick, Write/Eject, progress) exists three times with different id prefixes. `MediaBuilder` from the brief does not exist; `ProgressPanel` is a text updater, not a component. | Build `MediaBuilder` and a real `ProgressPanel`; delete the three static copies. |
| 28 | States | `html:315-318,814,842` | The erase confirmation says "the selected drive"; it never names the disk or says all data is lost, and there is no review step (brief §3 steps 4-5, §4.5). | Put model, size and letter in the label; re-arm it when the disk changes. |
| 29 | States | `r/components/DiskPicker.ts:48-57` | Refresh keeps a selection whose disk has gone. With the erase box still ticked, Write stays enabled for a disk number that may now be a different stick. | On refresh, clear the selection and untick the box if the disk is missing. |
| 30 | States | `html:320`, `r/components/DeviceReach.ts:36`, `r/features/rog/usbwrite.ts:249` | Two primary buttons on the build screen: "Write USB" and "Find my device", the second shown before anything is written. Completion is only a caption, not the shared panel (brief §4.6). | One completion panel after success, holding eject, next steps and find-my-device. |
| 31 | States | `r/lib/nav.ts:3`, `r/lib/session.ts:17`, `r/lib/router.ts:50,75`, `r/main.ts:297`, `r/features/rog/catalog.ts:281` | The device guard omits apps, account, build, wifi, android and the Deck sub-views, so a reload there runs device-less: the profile bar says "This ROG Ally X" and saves are untagged. An unknown hash shows `home` with the hard-coded "ROG Ally X". `usbwrite` and `method` are navigation targets with no view. | Derive the guard from a per-view flag; fall back to `platform`; remove dead targets. |
| 32 | States | `r/features/rog/usbwrite.ts:33-37`, `html:333` | ROG Export sends only modules, base and SSH keys. Picked apps, removals, static IP, edition and streaming are dropped, then "Config exported" is shown. The tab says it saves "to your bootible account and a local file"; it only writes a local file. | Send the full request; make the copy match. |
| 33 | States | `r/features/rog/watch.ts:125-148`, `html:495` | "Blocked" and "Applying" are shown in the `done` view under a ✓ badge. A launched run never reports its outcome. | Give blocked and running their own states. |
| 34 | States | `r/features/rog/build.ts:14-23`, `m/apply.ts:79` | "Run on device" is always offered. On a desktop PC it can only end in "Blocked". | Disable in place with the reason when no handheld is detected (brief "The contract"). |
| 35 | States | `r/main.ts:277-289`, `r/features/deck/media.ts:112-121` | Eject is live before any write and during one. With no disk it does nothing visibly; on Deck its message goes into a hidden element. | Disable until there is something to eject; give it its own status line. |
| 36 | States | `r/features/deck/media.ts:19-25`, `html:504-505`, `r/main.ts:307` | Deck export shows the mock receipt ("14 of 14 steps / .bootible/receipt.md") or a stale ROG one, and "Open files" opens the wrong folder. | Fill the receipt and set the path. |
| 37 | States | `m/ssh.ts:208,217-220`, `r/components/VerifyReport.ts:25` | "Verify existing" reuses the last build's identity file and writes an `ssh <last-build-hostname>` alias to whatever address was typed, then reports "now just ssh X". | Only use the last build when it is the same device. |
| 38 | Input | `html:264,744,759,774,789`, `r/main.ts:63-67` | Picker "Done" pushes a new history entry, so Back on the config screen returns into the picker. | Make Done go back. |
| 39 | Consistency | `html:622-647,582`, `r/main.ts:328` | WiFi is its own screen after the page described as the last one. It has no Back; Skip and Continue do the same thing, so Skip after typing still bakes the WiFi in. | Move WiFi into the Network section; delete the `wifi` view. |
| 40 | Consistency | `r/features/android/index.ts:66-75`, `html:693` | Android's "Set it up" sits above the pickers it applies; the footer holds only Back; there is no completion panel. | Order as configure, then device and apply; primary in the footer; shared done panel. |
| 41 | States | `r/features/android/connect.ts:314-317,80-86,276-278` | The device check runs once per session, so the screen shows a stale "Connected: X"; changing picks leaves the old plan up; every step event rebuilds the section and drops keyboard focus. | Re-check on entry, invalidate the plan on change, patch in place. |
| 42 | States | `r/features/android/index.ts:249` | AYN performance and fan selects change nothing yet. The brief prohibits placeholder UI. | Hide until implemented. |
| 43 | Consistency | `html:174,176,184,186,214,976-977,25`, `r/features/rog/device.ts:11-15,24-31,127`, `preload/index.ts:53` | Chrome that says the wrong thing. "Step 1 of 2" then no counter for six more screens. "More are on the way", "Photos coming later" and disabled "coming soon" cards. "applying over ADB is coming" though it ships. Footer "The missing first hour for Windows handhelds." on Deck and Android screens (confirmed on screen). A static module count. "v2 (dev) · local" with a permanently green LED that reflects nothing. "Ally" hard-coded in copy and the default username for every Windows handheld (`html:468,497,627,655`, `r/lib/rog-state.ts:35`). | Remove the counter, roadmap copy, LED and tagline, or bind each to real state; use the device name. |

### Fix: components, accessibility, colour

| # | Lens | Where | What's wrong | Fix |
|---|---|---|---|---|
| 44 | Access | `css:23`, used at `css:430,1293,2726` and 16 more | `--muted` #5f6671 is 3.1 to 3.4:1 on every surface (computed). It is used for placeholders, read-out values and the 12px "or continue with". Needs 4.5:1. | New muted at 4.8:1 or better (see palette). |
| 45 | Access | `css` (no `:focus-visible` anywhere); `css:1289,1994,2698` | No designed focus ring. Buttons, cards, checkboxes and links get the browser default, measured on screen at under 1px. Three inputs set `outline: none`; two of them replace it with a 1px border-colour change. | One token ring on `:focus-visible` for everything; remove `outline: none`. |
| 46 | Access | `css:21` and raw `#2a2f3a`, `#343943`, `#3a3f48` | Every input, select and unselected card boundary is 1.3 to 1.8:1 against its background (computed). Controls need 3:1. | Add a control-border token near 3:1; keep the faint line for dividers only. |
| 47 | Platform | `css` (no `forced-colors` rule) | In Windows contrast themes the selected tab, disk and card, the custom switches and the input focus shadow lose their only signal. Not rendered; read from code. | A `forced-colors` block giving selected and focused states a real border or outline. |
| 48 | Library | `r/features/rog/build.ts:67-76,85-88`, `r/features/deck/build.ts:26-33`, `css:2153-2166` | Build tabs are buttons with `.is-active`: no tab roles, no `aria-selected`, no arrow keys, built twice with different labels ("Build USB" vs "Provision USB"). | One shared `Tabs` following the ARIA pattern. |
| 49 | Access | `r/components/DiskPicker.ts:63-67`, `html:586-601,920-954`, `r/features/rog/account.ts:47-66` | The drive about to be erased is marked selected by border colour only. Single-choice cards are built two different ways. | Native radios in a `fieldset`, styled as cards, as one `ChoiceCards` component. |
| 50 | Access | `html:324-328,471,550,823,851`, `r/components/ProgressPanel.ts:10-24`, `r/features/rog/provision.ts:82-83` | Progress bars are bare `div`s, status text is not announced, and one bar's `aria-valuenow` is fixed at 62 while it moves. Counts and status lines elsewhere are not live either. | `<progress>` plus an `aria-live="polite"` message. |
| 51 | Library | `r/components/StreamingSettings.ts:26-43`, `RemoteAccessSettings.ts:27-42`, `NetworkSettings.ts:31-37`, `PasswordField.ts:43-49`, `html:357,315,812,840` | Six hand-built copies of the toggle row, three of them inside other shared components. | Give `ToggleRow` `disabled` and `reason`; merge. |
| 52 | Library | `r/features/rog/stripkit.ts:16-54`, `r/features/deck/setup.ts:373-389`, `r/features/rog/customise.ts:104-143`, `r/features/deck/pickers.ts:153-239` | Hand-built lists beside the shared ones: a second disk list with no loading or error state, `deckItemRow`, the removals list, the Decky plugin cards. `GroupedPicker` lacks the search, async states and detail expansion the brief gives it. | Extend `GroupedPicker` and `DiskPicker`; retire the copies. |
| 53 | Library | `html:45-48,83-87,145,163,638`, `r/features/rog/account.ts:96`, `r/main.ts:148-153` | Passwords are handled five ways. The local-account and WiFi passwords go onto the USB with no plaintext warning and no reveal; `PasswordField` has the warning but no reveal and is used in one place. | Move reveal into `PasswordField`; adopt it everywhere. |
| 54 | States | `r/features/deck/pickers.ts:14-250`, `r/features/android/index.ts:52,57`, `r/features/rog/stripkit.ts:11,21`, `r/main.ts:139-141` | About 20 loading and error lines are bare `p.muted` with no retry, and `.muted` has no CSS rule, so they render at full brightness. The base list fails to an empty screen. | Use `StatusMessage`; add its missing success and warning kinds. |
| 55 | States | `r/components/ProfileBar.ts:70-72,84,107-110,126-129` | Load, Delete, Save new and Update do nothing, silently, with no selection or name. Save new does not check for an existing name (brief §3). No dirty state or cloud-sync status (brief §2). | Disable until valid with a reason; check duplicates; add the two states. |
| 56 | States | `r/components/NetworkSettings.ts:83-105`, `m/build-state.ts:20-27`, `r/features/rog/usbwrite.ts:64` | Silent rewrites: an invalid IP is accepted, a bad prefix becomes 24, the device name is cut to 15 characters at build time, a blank username becomes "ally". | Validate inline and show the resulting value. |
| 57 | Consistency | `css:346` | Only the primary button has a disabled style. Disabled ghost buttons, disks and "coming soon" cards look enabled and still lift on hover. | One shared `:disabled` rule. |
| 58 | Consistency | `css:915-925` | `.uw-select` strips the native arrow and adds none, so selects look like text inputs (confirmed on the build screen). The same class styles inputs and textareas. | Split into input and select, with a chevron. |
| 59 | Consistency | `r/features/auth/welcome.ts:110,129-133`, `css:1527-1598,3030` | Success shown as an error: "Reset link sent" appears in red inside `role="alert"`. `.status-error` renders in slate. Success green and failure red are raw hex with no token (finding 62). | Add success, warning and info tokens and message variants. |
| 60 | States | `r/features/auth/welcome.ts:67,155-157,42-50`, `r/main.ts:361-365`, `m/cloud.ts:258` | Sign-in gaps: only the clicked button is disabled, so Enter can run sign-in and sign-up at once; a social button spins for up to five minutes with no "finish in your browser" or Cancel; a signed-in user on a hung network sees a blank window; Sign out and the brand button act instantly mid-write and while the one-time recovery code is showing. | Disable the form while pending; waiting panel with Cancel; fetch timeout with a "Connecting…" state; guard both buttons. |
| 61 | States | `html:151-159`, `r/features/auth/twofa.ts:37,66,86-87`, `html:22,164` | 2FA setup has no text secret (QR only), no Cancel and no "I saved the codes" step. In disable mode the title and subtitle contradict each other. "2FA on" looks like a status but is the button to turn it off, and "Turn off 2FA" is styled as the amber primary. | Add the secret, Cancel and a confirm step; one account menu; danger style. |

### Fix: design system and identity

| # | Lens | Where | What's wrong | Fix |
|---|---|---|---|---|
| 62 | Identity | `css:16-38` and 18 raw hex, 19 raw rgba outside it | 13 colour tokens and no others. No success, warning or info token: green is `#39d98a` ×7 and `#4caf6a` ×2, red is `--danger` and `#e5564a`, yellow `#ffd23f`, orange `#e6a93c`. `--amber` is a slate grey. `--accent-soft` is unused. Ten `var(--x, fallback)` fallbacks carry an older blue palette (`css:2110-2206`). Brief §5.8. | Adopt the palette below; remove raw values and fallbacks. |
| 63 | Identity | `css` | No scales: 21 font sizes (12, 12.5, 13, 13.5, 14, 14.5 …), 13 radii (6, 7, 8, 9, 10, 12 …), about 29 spacing steps, 7 control heights, 13 letter-spacings, about 20 glow shadows. Brief §5.8. | Adopt the token set in the draft DESIGN.md. |
| 64 | Identity | `html:8-13` | Archivo loads from Google Fonts at runtime. Offline or blocked, every heading falls back to Segoe UI, and it is a network call on every launch. JetBrains Mono is bundled. | Bundle Archivo as woff2. |
| 65 | Identity | `html:47,85,321,355,360,495`, `r/features/rog/device.ts:36,150`, `r/components/PasswordField.ts:37` and about 60 more | No icon set. Icons are emoji and unicode: 👁 ⏏ ↻ ✓ ✗ ⚠ ❖ ◈ ★ ◆ and → in 38 places. They render differently per font. | One inline-SVG set using `currentColor`. |
| 66 | Identity | `r/assets/bootible-mark.png`, `../build/icon.ico`, `../../../docs-site/docs/assets/logo.png`, `../../../docs-site/docs/stylesheets/extra.css:4-16` | Three unrelated identities: the app's neon orange-and-pink "B" with a tick, the docs site's cyan boot with a lightning bolt, and a docs palette of purple and cyan (the stock AI look). None matches the new mark. | Replace all with the new mark and palette (see "New icon"). |
| 67 | Consistency | `css` class prefixes | About 25 class families, several no longer meaning their name: `uw-` (USB writer) styles every input, `sk-` (strip kit) styles the build tabs, `deck-field` is used by ROG and Android, `done-` styles the wifi screen. | Rename to component names as each is merged. |

### Polish

| # | Lens | Where | What's wrong | Fix |
|---|---|---|---|---|
| 68 | Motion | `css:339,2326` and 17 more | No hover rule is gated on `(hover: hover)`; hover lift sticks after a tap. | Gate them. |
| 69 | Motion | `css:318-376,1074` | No press feedback on buttons; the progress bar jumps between values. | `:active` scale 0.97; transition the fill. |
| 70 | Motion | `css:482-490,2600-2607,2868,3043` | Reduced-motion handling misses the card lift, switches and both spinners. | One global block. |
| 71 | Identity | `css:235,251,270,300,331` | Home stacks five glows and a blinking cursor. | Keep one. |
| 72 | Consistency | `html:311,355,808,836`, `r/components/DiskPicker.ts:53` | Three refresh controls: a lowercase text link, a "↻ Refresh" button, and a message telling the user to press "Refresh". | One control, inside `DiskPicker`. |
| 73 | Consistency | `html:238-239,577-578,721-723,704-705` | Eyebrows repeat the title. `decksetup` is titled "Account & access" with no account section. `deck` says "your games and SteamOS install stay put" while the flow offers a full reimage. | Rewrite; use the eyebrow for the step. |
| 74 | Consistency | `r/components/StreamingSettings.ts:65,115`, `SshAccessEditor.ts:53,102` | Streaming labelled by product ("Sunshine (host)"), not role (brief §3). "key source(s)" / "key(s)". | Relabel; pluralise properly. |
| 75 | Input | `r/features/deck/build.ts:53`, `r/features/verify/existing.ts:24`, `html:306`, `html:66` | The user types "deck" and an address the app already knows. A chosen local ISO can only be cleared by changing language. Signed-out users click "Continue without an account" on every launch. | Prefill; add "Use download instead"; remember the skip. |
| 76 | Access | `r/components/Section.ts:9`, `GroupedPicker.ts:54`, `html:34-35` | Section titles are not headings; the group select-all checkbox is unnamed; the logo's alt repeats the `h1`. | `h2`; `aria-label`; `alt=""`. |
| 77 | Desktop | `m/index.ts:13`, `m/ipc.ts:90` | Window background `#0b0d12` matches neither background token; the image picker has no parent window and can open behind the app. | Use the token; pass the window. |
| 78 | Code | `css:882-897,1355-1405,2259-2307,185-187` | About 125 lines of dead CSS (old SSH tabs, `usbwrite-body`, `restore`), beyond the mock-screen CSS in finding 7. | Delete. |
| 79 | Layout | `css:498` (seen on apps and build) | Content sits in a left column roughly 500 to 600px wide with the right 40% of the window empty, while the same screens scroll vertically. | Use the width: a summary rail (brief §1.3) or a wider grid. |

### Escalates if bootible is used on the handheld (see decision 1)

These are Polish on a desktop and Block on a 7-inch touch screen with a controller.

| # | Where | What's wrong |
|---|---|---|
| 80 | renderer (no Gamepad API use anywhere) | No controller navigation at all. |
| 81 | `css:2153,1755,2941,2021,2203,2584,2243,1707` | Almost nothing reaches a 44px touch target: tabs 31px, sysbar buttons 24px, plugin info 23px, refresh 20px, checkboxes 13px. |
| 82 | `m/index.ts:10` | The 720px window is taller than the Ally's roughly 672px work area at its default scaling. |
| 83 | auth, account, verify, deck hostname screens | Typing-heavy screens with no on-screen-keyboard help, against the project's minimise-typing rule. |
| 84 | `m/apply.ts:118`, UAC | UAC prompts cannot be answered with a controller, and on-device apply's only progress view is a raw PowerShell console. |
| 85 | `css:45` | The thin default focus ring is invisible at handheld viewing distance. |

## Colour

### Inventory

Tokens (`css:16-38`):

| Token | Value | Uses | Contrast on `--bg` / `--panel` |
|---|---|---|---|
| `--bg` | #0e0f12 | 2 (+5 raw) | background |
| `--bg-2` | #0b0c0f | 6 | background |
| `--panel` | #14161b | 19 | background |
| `--line` | #262a31 | 45 | 1.33 / 1.26 |
| `--ink` | #eceae3 | 20 | 15.9 / 15.0 |
| `--dim` | #8b919c | 49 | 6.05 / 5.71 |
| `--muted` | #5f6671 | 19 | **3.31 / 3.12 (fails)** |
| `--signal` | #f6a623 | 56 | 9.49 / 8.96 |
| `--signal-soft` | amber at 16% | 10 | tint |
| `--accent`, `--accent-soft` | aliases of signal | 8, 0 | |
| `--amber` | #aeb6c2 (a slate grey) | 3 | 9.37 / 8.85 |
| `--mut` | #9aa0a8 | 5 | 7.27 / 6.87 |
| `--danger` | #e5614b | 7 | 5.61 / 5.29 |

Raw values outside the token block: `#39d98a` ×7, `#4ea1ff` ×5, `#0e0f12` ×5, `#2a2f3a` ×4, `#06141a` ×4, `#e5564a` ×3, `#aab` ×3, `#fff` ×2, `#eceae3` ×2, `#4caf6a` ×2, `#3a3f48` ×2, `#343943` ×2, and one each of `#ffd23f`, `#e6a93c`, `#8b919c`, `#181b21`, `#161a22`, `#06121f`; plus 19 distinct `rgba()` values, eight of them amber at different alphas. The main-process window colour `#0b0d12` is a 19th near-black.

Other pairs computed: dark text on the amber button 9.5:1 (good); `--dim` on an amber-tinted row 4.25:1 (just under); `--danger` on an amber-tinted row 3.94:1 (fails); white on `--danger` 3.42:1 (fails if ever used); hover borders `#343943`/`#3a3f48` 1.6 to 1.8:1.

### Does the palette work?

Partly. Amber on near-black is the strongest thing in it: 9.5:1, distinctive, and dark text on the amber button is 9.5:1. Body text is fine. What does not work:

- **Amber does three jobs.** It is the brand, the primary action, selected state, eyebrow labels, "READY" tags and in-progress text. There is no warning colour because amber already means everything else. On a screen like `platform` almost every non-white element is amber, so nothing is emphasised.
- **The neutrals have too many near-identical steps and one failing one.** Five text greys (`--dim`, `--muted`, `--amber`, `--mut`, `#aab`) where three are needed, and `--muted` fails. Three near-blacks within 1.1:1 of each other give no visible layering.
- **Boundaries are invisible.** Every border is under 2:1.
- **Semantics are missing.** No success, warning or info token; two greens and two reds in raw hex.
- **The neutrals are warm-ink on cool-slate** (`#eceae3` on `#0e0f12`), which is deliberate and worth keeping.

### Proposed palette

Contrast computed against the three proposed surfaces (bg / surface / raised).

| Role | Token | Value | Contrast |
|---|---|---|---|
| Window background | `--bg` | #0d0e12 | |
| Panels, cards | `--surface` | #15171d | |
| Inputs, hover, selected rows | `--raised` | #1d2028 | |
| Dividers only | `--line` | #2c303a | 1.5 (decorative) |
| Control borders | `--line-strong` | #5b6270 | 3.15 / 2.92 / 2.66 (needs to go slightly lighter to hold 3:1 on surface and raised; tune when applied) |
| Primary text | `--ink` | #eeecf3 | 16.5 / 15.3 / 13.9 |
| Secondary text | `--dim` | #a3a8b4 | 8.1 / 7.5 / 6.8 |
| Hints, placeholders | `--muted` | #858b98 | 5.6 / 5.2 / 4.8 |
| Brand, primary action, selected | `--brand` | #f5c400 | 11.7 / 10.9 / 9.9 |
| Text on brand | `--on-brand` | #15130a | 11.3 on brand |
| Success | `--success` | #3fca6f | 9.1 / 8.4 / 7.7 |
| Danger | `--danger` | #ff6b6b | 6.9 / 6.5 / 5.9 |
| Info, links | `--info` | #6f94ff | 6.8 / 6.3 / 5.7 |
| Warning | `--warning` | an orange, not yet chosen | must be visibly different from `--brand`; pick and check when approved |

Each semantic colour also gets a `-soft` tint (the colour at about 16% on surface) for message backgrounds. Three text greys replace five. `--amber`, `--mut`, `--accent` and `--accent-soft` go away.

## New icon

Files reviewed: `Bootible-snes-black` and `Bootible-snes-white`, SVG and PNG. Rendered at 16, 32 and 256px on the app background (`#0e0f12`) and on white.

**The mark itself.** A heavy letter B whose counter is a light-grey controller face with a D-pad and four coloured face buttons. It is a much better mark than the current neon B: flat, geometric, one idea, and it says "handheld gaming" without a glow. The SVG is small (5.6 KB) and clean: one B path, one panel path, the D-pad and four circles. Colours: yellow `#F5C400`, red `#E4202E`, blue `#2F5BD8`, green `#1FA34A`, panel `#D4D3DA`, D-pad `#6E6D78`.

**What I found:**

1. **Each variant only works on one background.** The black B on the app's background is 1.1:1; the B disappears and only the grey panel shows. The white B on white does the same. So: white variant on dark surfaces, black variant on light ones. There is no variant that works on both, and a Windows taskbar can be either.
2. **It is not square.** The artwork is 1004×1169. Every icon slot (`.ico`, favicon, taskbar) is square, so it needs a square canvas with padding.
3. **At 16px the detail is gone.** The four face buttons become four single blurred pixels, the D-pad is a grey smudge, and the diagonal cut at the bottom-left reads as a rendering fault. At 32px it holds up: B, panel, D-pad and four coloured dots are all legible. At 256px it is crisp.
4. **The face buttons have a black outline** (7.5-unit stroke). It is fine at size and adds mud at small sizes.
5. **The four-colour diamond is very close to the Super Famicom / PAL SNES button layout and colours.** It is a generic controller motif and the name "snes" is only a file name, but if bootible is ever distributed commercially it is worth a second look. Not a blocker for a personal open-source project.

**What it needs before it can replace the old mark:**

- A **square app-icon version**: the white B on a dark rounded-square plate (the app's `--bg`), so it reads on both light and dark taskbars. This becomes the `.ico` and favicons.
- A **simplified small-size drawing** for 16 and 24px: B plus panel plus four flat dots, no D-pad detail, no button outlines, diagonal cut removed or straightened. Windows uses the 16px frame in the title bar and the 24px one on the taskbar at 100%.
- The two existing variants stay as the in-app and docs logos.

**Where it replaces the old mark:**

| Place | File | Now | Becomes |
|---|---|---|---|
| Sysbar logo, welcome logo, window favicon | `renderer/src/assets/bootible-mark.png` (`r/main.ts:10,51-55`) | 123×140 PNG of the neon B, upscaled on the welcome screen | The white SVG, imported as SVG so it is sharp at any scaling |
| Windows exe, taskbar and window icon | `../build/icon.ico` (`../electron-builder.yml:31`) | 8 frames of the neon B | New `.ico` from the plated version, with hand-tuned 16 and 24 frames |
| Dev window icon | `../build/icon-512.png` (`m/index.ts:15`) | Neon B | Plated version at 512 |
| Brand source | `../build/brand/bootible-mark.png` | 983 KB PNG | The two SVGs |
| Docs site logo and favicon | `docs-site/docs/assets/logo.png`, `favicon.png` (`docs-site/mkdocs.yml:17-18`) | The cyan boot; the favicon is the same 263 KB, 492px file | SVG logo; a real 32/48px favicon |
| Docs site colours | `docs-site/docs/stylesheets/extra.css:4-16` | Purple primary, cyan accent | The app palette |
| Landing page favicon | `cloudflare/_worker.js:152` | `/favicon.png` | New favicon |

I searched the repository for those file names only. READMEs, social preview images and anything hosted outside the repo were not checked.

**Should the palette take its cue from the icon? Yes, with one limit.**

- **Brand colour:** move from amber `#f6a623` to the icon's yellow `#F5C400`. It is the same family, so the app keeps its character, and it is higher contrast (11.7:1 against 9.5:1). The app and its icon then share a colour.
- **Semantics:** the icon's green, red and blue give exactly the three missing roles (success, danger, info). Their icon values are too dark to use as text on the app background (red 4.15:1, blue 3.29:1), so the palette above uses lightened versions of the same hues. The icon keeps the saturated originals.
- **Neutrals:** the icon's greys are faintly violet (`#D4D3DA`, `#6E6D78`). The proposed `--ink` leans the same way.
- **The limit:** the four colours must not become four accents. Yellow is the only brand colour; green, red and blue appear only when something succeeded, failed or is informational. Otherwise every screen turns into the controller.
- **One consequence:** yellow as brand means warning cannot be yellow. Hence the separate orange.

## Shared components

Seventeen components exist. Two the brief names do not: `Field` and `MediaBuilder`. `ProgressPanel` exists in name only.

**Build (new):** `Field`, `MediaBuilder`, a real `ProgressPanel`, `Tabs`, `ChoiceCards`, a completion panel, an icon set.

**Merge into an existing component:**

| Into | What gets merged | Where |
|---|---|---|
| `ToggleRow` | Six hand-built toggle rows | finding 51 |
| `GroupedPicker` | `deckItemRow`, removals list, Decky plugin cards, SSH key list; add search, async states, detail slot | finding 52 |
| `DiskPicker` | Strip-kit disk list; the outside Refresh controls | findings 52, 72 |
| `StatusMessage` | About 20 bare `p.muted` lines; `setSkStatus` (16 calls); eject and profile status lines; add success and warning | finding 54 |
| `PasswordField` | Five password inputs and the reveal handler in `r/main.ts:148-153` | finding 53 |
| One `.panel[data-label]` | `.readout`, `.summary`, `.log`, `.receipt` (four identical CSS blocks, `css:379-402,998-1021,1094-1117,1227-1253`) | |
| One small-button variant | `.account-signout`, `.sk-refresh`, `.plugin-info-btn`, `.img-btn`, `.cz-applink`, `.watch-verify` | |

**Delete:** the six mock views and `provision`'s demo content; the custom span switches (`css:559-590,729-770`) that only the mock `setup` screen uses; the dead CSS in finding 78; the second `hydratePlatforms()` call at `r/features/rog/account.ts:337`.

**Gaps in components that stay:** `ProfileBar` (finding 55), `NetworkSettings` (finding 56, and inferred values are not shown read-only as brief §3 asks), `SshAccessEditor` (no resulting-keys preview), `DeviceReach` (unlabelled inputs, errors in the accent colour), `VerifyReport` (status by glyph and colour only), `MissingPluginsNotice` (removes itself while focused).

## Design brief

### Conflicts with `ui-ux-standards.md`

- "The contract" and §1.2: device-prefixed routes (finding 26).
- §2: `Field` and `MediaBuilder` missing, `ProgressPanel` not a component, hand-built duplicates (findings 13, 27, 51-54).
- §3 media steps 4 to 7: no review step, generic erase confirmation, no cancel, no completion panel (findings 4, 28, 30).
- §4.4: failures rendered as empty (finding 24). §4.5: finding 5. §4.6: finding 30. §4.7: "Build USB" vs "Provision USB" (finding 48).
- §5.8: only colours are tokens (findings 62, 63). The brief's note that `--mut` is undefined is out of date; it is defined now.
- "Every element earns its place": findings 7, 42, 43.

### Draft `DESIGN.md` (provisional, not written)

```md
# Design

Before building or changing UI, read this file. Behaviour rules live in
docs/v2/standards/ui-ux-standards.md; this file covers how it looks.

## Context
- Product: bootible sets up a gaming handheld (Windows, SteamOS, Android) from a PC.
- Users and setting: **STUB** — needs your input (who, how often, how technical).
- Platform and input: Electron on Windows 11, mouse and keyboard. On-device use
  with touch and controller: **STUB** — needs your decision.
- Feel: **STUB** — three adjectives. Not: **STUB** — one product it should not resemble.

## Color
- Brand: `--brand` #f5c400 (the icon's yellow). Primary action, selected state,
  focus ring. Nothing else. Text on it: `--on-brand` #15130a.
- Surfaces: `--bg` #0d0e12, `--surface` #15171d, `--raised` #1d2028.
- Text: `--ink` #eeecf3, `--dim` #a3a8b4, `--muted` #858b98. Three steps only.
- Lines: `--line` #2c303a for dividers; `--line-strong` (about 3:1) for control borders.
- Semantic: `--success` #3fca6f, `--danger` #ff6b6b, `--info` #6f94ff,
  `--warning` (orange, to be chosen). Each has a `-soft` tint. Used only for status.
- Dark theme only. No raw colour values outside the token block.

## Typography
- Sans: Archivo, bundled (400, 600, 800). Mono: JetBrains Mono (slashed zero), bundled.
- Mono is for read-outs, counts, paths and eyebrow labels. Numbers that change
  use tabular figures.
- Scale: 10, 12, 13, 14, 15, 17, 22, then title clamp(30px, 4vw, 44px) and
  hero clamp(48px, 7.5vw, 88px).
- Weights: 400, 600, 800. Line height 1.45 body, 1 for titles.

## Surfaces
- Radius: 6 (chips, small buttons), 8 (inputs, buttons, rows), 12 (cards, panels), full.
- Elevation: borders, not shadows. One glow per screen at most, on the primary action.
- Signature element: the panel with a mono label set into its top border.

## Spacing & layout
- Scale: 4, 8, 12, 16, 20, 24, 32, 40, 56. Page padding 64, 24 under 760px.
- Control heights: 32, 40, 46. Minimum window 800×560.
- Density: comfortable.

## Motion
- 120ms for hover and press, 160ms for state changes, 240ms at most.
- Easing: cubic-bezier(0.23, 1, 0.32, 1). Buttons press to scale 0.97.
- Hover effects only under (hover: hover) and (pointer: fine).
- Everything stops under prefers-reduced-motion.

## Interaction
- One focus ring everywhere on :focus-visible: 2px gap in the surface colour,
  then 2px `--brand`.
- Minimum target 32px with a pointer; **STUB** 44px if on-device use is confirmed.
- One primary button per screen.
- Selected state never relies on colour alone.
- Must hold up in Windows contrast themes and at 100 to 200% scaling.

## Icons
- App mark: white B on dark surfaces, black B on light. Never the black B on
  the app background.
- App icon: the mark on a dark rounded-square plate; simplified drawing at 16 and 24px.
- UI icons: one inline-SVG set using currentColor. No emoji, no unicode glyphs.
- The mark's four button colours are not UI accents.

## Copy
- Labels say what happens ("Write USB", not "Continue").
- Errors say what went wrong and what to do next. No raw system text.
- The device is called by its name, never "Ally" by default.
- **STUB** — voice: needs your input.
```

## Decisions made (2026-12-01)

- **Platform (was decision 1):** Windows desktop app first. Once the look and behaviour are right, macOS follows, then Linux and Android so it can run on the device. Findings 80 to 85 therefore stay as a later stage, not blockers now, but the design system must not rule them out: target sizes, the focus ring and layout are built so on-device use is an extension, and the renderer avoids Windows-only assumptions.
- **Brand colour (was 2):** the icon's yellow `#F5C400`.
- **Route unification (was 4):** in scope for this overhaul.
- **Icon versions (was 5):** produced from the SVG for Gavin's approval. First candidates drawn: a full-detail plated icon for 48px and up, and a simplified one (no diagonal cut, no button outlines, plus-shaped D-pad, larger dots) for 16 to 32px. Awaiting approval; nothing in the repo replaced yet.

## Needs your decision

1. **Does bootible run on the handheld itself, with touch and a controller?** The paste left this unanswered. The code does have an on-device path ("Run on device", hardware detection). If yes, findings 80 to 85 become Block and the 44px target and controller navigation go into the brief.
2. **Brand colour:** move from amber `#f6a623` to the icon's yellow `#F5C400`, or keep amber and let the icon differ?
3. **Mock screens** (`bundles`, `setup`, `connect`, `empty`, `failed`, `review`, and `provision`'s demo): delete outright, or are any of them planned features to keep on a branch?
4. **Route unification** (finding 26) is the largest change here. Do it as part of this overhaul, or fix the screens in place first and unify later?
5. **Icon work:** will you draw the square plated version and the simplified 16/24px version, or should I produce them from the SVG for you to approve?
6. **Docs site:** re-skin it to the app palette and new mark in the same pass, or later?
7. **Welcome screen:** signed-out users see sign-in on every launch. Remember "Continue without an account", or keep prompting?
8. **Draft DESIGN.md:** the STUB lines need your words (users, feel, voice, what it should not look like).

Say `fix all` or `fix 1, 3`, and answer the decisions above.
