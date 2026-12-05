---
description: Build plan for slice one of the web builder. A visitor makes every choice on bootible.dev/setup and downloads one script that previews, then sets up their ROG Ally or Steam Deck
tags: [bootible, v2, plan, site, web-builder, script, rog-ally, steam-deck]
audience: { human: 40, agent: 60 }
purpose: { plan: 100 }
---

# Web Builder (Download) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a local preview of `bootible.dev/setup`, a visitor picks a ROG Ally or Steam Deck, chooses a base and apps, clicks **Download your script** and receives a `.ps1` or `.sh` whose preview lists exactly those choices and changes nothing until Y is pressed.

**Architecture:** Three pieces. (1) `packages/core` gains a browser-safe path to the existing script generators, a `describePlan` function, and a "standalone" option on each generator that puts a device check, the preview and a one-key confirmation in front of the existing steps. (2) `packages/app` gains a web entry that reuses the renderer's choosing screens, with a small object standing in for the desktop bridge and a one-action last step. (3) Vite builds that entry into `cloudflare/setup/`, which Pages serves as static files.

**Tech Stack:** TypeScript, Vite 7, vitest (jsdom for renderer tests), Biome, PowerShell 5.1, Bash.

**Spec:** [`docs/v2/design-web-builder.md`](../design-web-builder.md). Read it first; this plan argues from it. Slice two (Send to my handheld, the short code, `/api/setups`, `/r/<code>`) is in the spec and is **not** part of this plan.

## Decisions the spec left to the builder

| Question | Decision | Why |
|---|---|---|
| How "where the UI is running" is declared | `lib/surface.ts` exports `surface.web` (false in the app; the web entry sets it true before any adapter runs). Only device adapters read it, when they declare capabilities. No screen or shared section reads it | Adapters are already the one place that says what a device offers. A capability an adapter does not declare leaves no trace, so the screens stay unchanged |
| The last step | The shared `MediaBuilder` with one `MediaActionMethod`, **Download your script** | It already exists for one-action outcomes (export, save a kit). No new screen |
| Adapters importing their media step | Left as it is; the spec's "stop importing" is dropped | The USB code only calls the bridge through optional chaining. Bundling it costs bytes, not behaviour, and saves reshaping three adapters |
| Markup for the web page | Generated at build time from the app's own `index.html` by a small Vite plugin: account, sign-in, watch and verify views are removed and the entry script swapped | One source of markup. A hand-kept `web.html` would drift |
| Android on the picker | The picker already leaves out what cannot be set up. On the web a line under the list says Android handhelds are set up with the bootible app, with a link | Matches the picker's own rule ("not a roadmap"); the spec's "disabled in place with a reason" is met by the line |
| Choices surviving a reload | Not in this slice. A reload returns to the device picker, as the app does | The state holds Sets and fetched lists; persisting it is its own piece of work. Spec updated |
| Windows single file | The script starts without administrator rights, shows the preview, and on Y starts an elevated copy of itself with `-Apply`, waits, then runs the per-user installs the elevated pass queued. This is what the kit's `.bat` does today | Reuses `generateTwoPassInstall` in its existing "launcher" mode |
| SHA256 beside the download | Computed in the browser with Web Crypto over the exact bytes saved | No dependency |
| Decky plugin list in a browser | A saved copy of the store's list ships with the page (`web/decky-plugins.json`, `npm run refresh:decky`) | The store sends no CORS header, found in the browser check; a worker pass-through would touch the landing-page owner's file |

## Global Constraints

- The script changes nothing before the owner presses Y: no folder, no log file, no restore point, no install. Any other key exits.
- The preview text in the script is produced by `describePlan` from the same config the steps are generated from. No second list.
- Nothing is typed on the device after Y. No questions part-way through. A closing "press any key to close" on Windows is allowed.
- No request to bootible.dev or any bootible service from the page in this slice, and none from the script at run time.
- No beacon broadcast and no "send back" wording on this route. The app's own generated scripts are byte-for-byte unchanged when the standalone option is off; the existing generator tests prove it.
- No account, no profiles, no wallpaper or lock screen, no Windows account, edition, Wi-Fi or install language on the web.
- A password typed on the page goes only into the downloaded file. A script that holds one removes itself after a successful run.
- File names: `bootible-setup.ps1`, `bootible-setup.sh`. The `.ps1` is UTF-8 with a BOM and CRLF line ends; the `.sh` is LF with no BOM.
- Fixed copy: **Download your script**, "Press Y to set up this device, or any other key to stop.", "Nothing has changed yet.", "This script was made for a {device}. This does not look like one."
- Base wording on the web: "Tune Windows", "Tune Windows and start in Steam Big Picture", "Tune and strip the ROG software".
- `DESIGN.md` and `docs/v2/standards/ui-ux-standards.md` apply. Shared components only. One primary button per screen. Plain English, UK/NZ spelling, no te reo Māori.
- Repo rules: fix code, not tests; no suppression comments; `npm run typecheck`, `npx biome check packages` and `npm test` pass.
- No commit, push, merge or deploy without Gavin's own go-ahead. No runs on real devices; Gavin does those. `cloudflare/_worker.js` belongs to another session and is not edited here.

## Review Focus

Conditions the spec implies and no happy-path test would catch. Each has a test in the task that owns the code.

1. **A choice whose name contains a quote, `$`, a backtick or `'`** (an app name, a device name). The preview prints it literally and it cannot break out of the string in either script. (Tasks 3, 4)
2. **Nothing chosen beyond the floor.** The preview still lists the floor changes and never shows an empty heading. (Task 2)
3. **The script run on the wrong machine**, including a desktop PC and a Deck script on other Linux. It stops before the preview with the fixed sentence and exit code 1. (Tasks 3, 4)
4. **`curl … | bash`, where standard input is the script itself.** The keypress is read from `/dev/tty`; with no terminal at all the script stops without changing anything. (Task 4)
5. **Y pressed, then the Windows administrator prompt declined.** The script says nothing was changed and stops; it does not run the per-user installs. (Task 3)

---

## File map

| File | Responsibility |
|---|---|
| `packages/core/src/config-file.ts` (new) | `loadArtifact`, the only Node-reading part of `config.ts` |
| `packages/core/src/removals.ts` (new) | `REMOVAL_CATALOG`, `resolveRemovals`, `KEEP_GUARD`, moved from `strip.ts` |
| `packages/core/src/plan-description.ts` (new) | `describeWindowsPlan`, `describeDeckPlan`, `planLines` |
| `packages/core/src/standalone.ts` (new) | `StandaloneOptions`, and the shared PowerShell and Bash preview blocks |
| `packages/core/src/web-setup.ts` (new) | `buildWindowsSetup`, `buildDeckSetup`: choices in, file out |
| `packages/core/src/strip.ts`, `deck-provision.ts`, `bases.ts`, `provisioning-plan.ts`, `browser.ts`, `index.ts` | Modified as the tasks say |
| `packages/app/src/renderer/src/lib/surface.ts` (new) | Where the UI is running |
| `packages/app/src/renderer/src/web/bridge.ts` (new) | The catalogue half of `window.bootible`, from core |
| `packages/app/src/renderer/src/web/download.ts` (new) | The **Download your script** method and the browser save |
| `packages/app/src/renderer/src/web/main.ts` (new) | The web entry |
| `packages/app/vite.web.config.ts` (new) | Builds the web entry into `cloudflare/setup/` |
| `cloudflare/setup/**` (generated, committed) | What Pages serves |

---

### Task 1: Generators reachable from a browser

**Files:** create `core/src/config-file.ts`, `core/src/removals.ts`, `core/src/browser-safe.test.ts`; modify `core/src/config.ts`, `strip.ts`, `index.ts`, `browser.ts`, and every importer of the moved names.

**Produces:** `@bootible/core/browser` additionally exports `generateStripScript`, `generateDeckProvision`, `buildConfig`, `resolveModules`, `buildSettings`, `REMOVAL_CATALOG`, `BASES`, `baseById`, `baseModuleIds`, `UNIVERSAL_FLOOR`, `APP_GROUPS`, `FLATPAK_APPS`, `PASSWORD_MANAGERS`, `fetchDeckyPlugins`, `PLATFORMS`, `ROADMAP_DEVICES`, `platformForOs`, `deviceProfile`, `deviceSummary`, `usesDeckCarrier`, `androidCatalog`. The main barrel keeps exporting every name it does today.

- [ ] Write `browser-safe.test.ts`: starting at `browser.ts`, follow every relative `import`/`export … from` (not `import type`) through `packages/core/src` and assert no file in that graph imports a `node:` module. It fails today once the new exports are added.
- [ ] Move `loadArtifact` to `config-file.ts` and the removal data to `removals.ts`; re-export both from where they were exported before so no caller changes behaviour.
- [ ] Add the exports above to `browser.ts`. If `validate-schema` (ajv, yaml) or `cloud-crypto` (hash-wasm) is in the graph, cut the edge: the generators need only `toB64` and the manifest writers, not schema validation.
- [ ] Run `npx vitest run packages/core` and `npm run typecheck`. Expected: pass, with the existing generator tests untouched.

### Task 2: `describePlan`

**Files:** create `core/src/plan-description.ts`, `plan-description.test.ts`; modify `bases.ts`, `browser.ts`.

**Produces:**

```ts
export type PlanHeading = "Install" | "Change" | "Remove" | "Set up";
export interface PlanSection { heading: PlanHeading; items: string[] }
export function describeWindowsPlan(config: BootibleConfig): PlanSection[];
export function describeDeckPlan(config: Partial<DeckConfig>): PlanSection[];
/** Aligned text lines: the heading on the first item of each section only. */
export function planLines(sections: readonly PlanSection[]): string[];
```

`Base` gains `installedLabel` and `installedDescription` with the three fixed labels above.

- Install: app names from the catalogue (`catalogApp(id).name`), launchers and tools a module installs (Steam, Sunshine, Moonlight, EmuDeck, Decky Loader and each plugin, Proton tools, password managers).
- Change: one line per floor or base module using its catalogue `name`; device name; static address; default browser; "Start in Steam Big Picture".
- Remove: each removal's `name`.
- Set up: SSH access with the key count or "keys from github.com/{user}"; Remote Desktop; Tailscale.
- Sections with no items are omitted. Order is fixed: Install, Change, Remove, Set up.

Tests:
- [ ] A Windows config with apps `discord`, `moonlight`, removal ids for two entries and two SSH keys lists exactly those names and "SSH access (2 keys)", and nothing for an unpicked app.
- [ ] A config with only the floor yields one `Change` section and no others (Review Focus 2).
- [ ] A Deck config with two Flatpak apps, Decky with one plugin and Proton-GE lists exactly those.
- [ ] Every id in `allyCatalog`, `REMOVAL_CATALOG` and the Deck option set produces a line when chosen: a loop over the catalogues, so a new module cannot be silently missing from the preview.
- [ ] `planLines` pads headings to one width and never emits an empty line.

### Task 3: The Windows script, standalone

**Files:** create `core/src/standalone.ts`, `standalone-windows.test.ts`; modify `strip.ts`, `provisioning-plan.ts`, `ally-modules.ts` (SSH GitHub user, Sunshine password prompt, RDP edition check only where a module needs it).

**Produces:**

```ts
export interface StandaloneOptions {
  /** The device's display name, e.g. "ROG Ally". */
  deviceName: string;
  /** The registry entry's detection data for the device check. */
  detect: DeviceEntry["detect"];
  /** Shown as "Made on bootible.dev, {madeOn}". */
  madeOn: string;
}
export function generateStripScript(config: BootibleConfig, standalone?: StandaloneOptions): string;
```

New settings read by the generator: `ssh_github_user` (string), `sunshine_prompt_pass` (boolean).

With `standalone` set, in this order:
1. `param([switch]$Apply)`. When run with no file on disk (`$PSCommandPath` empty), save the running script to `$env:TEMP\bootible-setup.ps1` and re-run it from there.
2. Without `-Apply`: device check, then the preview (`planLines(describeWindowsPlan(config))`), the Sunshine password prompt if `sunshine_prompt_pass`, then one key read. Not Y: exit 0 having written nothing.
3. On Y: `Start-Process powershell -Verb RunAs -Wait` on itself with `-Apply`. If the prompt is declined, print "Nothing was changed." and stop. Afterwards run `$Root\user-installs.ps1` if the elevated pass left one, then remove the script if it holds a password, then "press any key to close".
4. With `-Apply`: the existing body, minus the `Read-Host` GitHub prompt, the beacon and the inventory "send back" lines.
5. Remote Desktop: read the edition (`(Get-CimInstance Win32_OperatingSystem).OperatingSystemSKU` or `EditionID`); on Home, skip with a log line, and the preview shows "Remote Desktop (skipped on Windows Home)".

Tests (text assertions on the generated script, plus a parse):
- [ ] Standalone off: output equals the output before this task for the existing fixtures (snapshot taken first).
- [ ] The preview block contains each `planLines` line and the three fixed sentences.
- [ ] No `New-Item`, `Tee-Object`, `Checkpoint-Computer`, `winget` or `reg add` appears before the Y check in the non-`-Apply` path.
- [ ] No `Read-Host 'GitHub username` and no beacon code when standalone is on.
- [ ] A device name of `Kieran's $HOME \`Ally\`` appears single-quoted and escaped (Review Focus 1).
- [ ] The device check uses the registry's detect values and exits 1 with the fixed sentence (Review Focus 3).
- [ ] The declined-elevation branch prints "Nothing was changed." and does not reach `user-installs.ps1` (Review Focus 5).
- [ ] The script parses: run `powershell -NoProfile -Command "[void][System.Management.Automation.Language.Parser]::ParseFile(...)"` and assert zero errors. Where `powershell` is not on the machine the test is skipped with that reason, not failed.

### Task 4: The Steam Deck script, standalone

**Files:** create `core/src/standalone-deck.test.ts`; modify `deck-provision.ts`, `standalone.ts`.

**Produces:** `generateDeckProvision(input: Partial<DeckConfig>, standalone?: StandaloneOptions): string`.

With `standalone` set: device check, then the existing `sudo`/`passwd` check, then the preview and one key read from `/dev/tty` (no terminal: say so and exit 1), and only then the existing header's `mkdir`, log and steps. The beacon block is left out. A script holding a Sunshine password removes itself at the end when `$0` is a regular file.

Tests:
- [ ] Standalone off: output unchanged for the existing fixtures.
- [ ] Nothing that writes (`mkdir`, `tee`, `exec >`, `sudo`, `flatpak`) appears before the confirmation.
- [ ] The key read names `/dev/tty` (Review Focus 4).
- [ ] The preview lines are passed through `shq` and a hostile app or host name stays literal (Review Focus 1).
- [ ] The device check exits 1 with the fixed sentence (Review Focus 3).
- [ ] `bash -n` on the output passes, following the existing bash-script tests' pattern and timeout.

### Task 5: Choices in, file out

**Files:** create `core/src/web-setup.ts`, `web-setup.test.ts`; modify `browser.ts`.

**Produces:**

```ts
export interface SetupFile { filename: string; content: string; plan: PlanSection[] }
export function buildWindowsSetup(req: UsbBuildRequest, device: DeviceEntry, madeOn: string): SetupFile;
export function buildDeckSetup(config: DeckConfig, device: DeviceEntry, madeOn: string): SetupFile;
```

`buildWindowsSetup` does what `main/strip-kit.ts` does (`resolveModules`, `buildConfig`, `buildSettings`, `computer_name`) without the build memory or the image staging, adds a random `build_id` from `crypto.getRandomValues`, forces `edition` out of the module decision so Remote Desktop is decided on the device, and prefixes the BOM and CRLF line ends.

- [ ] Test: a request with base `steam-bp`, two apps and one removal gives `bootible-setup.ps1` starting with the BOM, containing `\r\n` only, whose preview lists Steam, both apps and the removal.
- [ ] Test: a Deck config gives `bootible-setup.sh` with no `\r`.
- [ ] Test: `plan` equals what the script's preview was built from.

### Task 6: The web surface in the adapters

**Files:** create `renderer/src/lib/surface.ts`, `web/download.ts`, `web/download.test.ts`, `features/rog/web.test.ts`, `features/deck/web.test.ts`; modify `features/rog/adapter.ts`, `access.ts`, `configure.ts`, `request.ts`, `features/deck/adapter.ts`, `lib/rog-state.ts`.

**Produces:** `export const surface: { web: boolean }`; `webDownloadMethod(build: () => SetupFile, deviceName: string): MediaActionMethod`.

On `surface.web`:
- Windows: `profileLoad`, `profileSave`, `images`, `account`, `edition` are not declared; `network` has no `infer` and no `wifi`; `streaming.showHost` is false; `ssh` has no host keys and no `generateKey`; the Remote Desktop option is enabled with the note "Needs Windows Pro. Skipped on Windows Home."; base cards use `installedLabel` and `installedDescription`; `media` returns the download method; `mediaBlockers` returns none; `home.flow` reads "preview, confirm, set up".
- Steam Deck: the same removals of profile and host-only capabilities; `media` returns the download method.
- The request sent to `buildWindowsSetup` carries `sshGithubUser` and `sunshinePromptPass`.

The download method: `intro` says what the file is and that it shows a preview first; `guide()` shows the plan (same `planLines`) and the three run steps for the device; `run()` saves the file through a Blob and an `<a download>`, then returns `{ kind: "done", receipt }` with the file name, its size and its SHA256.

Tests (jsdom):
- [ ] With `surface.web` true the Windows adapter declares none of the five hidden capabilities and its media is one method labelled "Download your script"; with it false the declarations equal today's.
- [ ] The same for the Deck adapter.
- [ ] `run()` produces a Blob whose text equals `SetupFile.content` and a receipt whose SHA256 matches a digest of those bytes.

### Task 7: The web entry and its build

**Files:** create `renderer/src/web/bridge.ts`, `web/bridge.test.ts`, `web/main.ts`, `web/web.css`, `packages/app/vite.web.config.ts`; modify `packages/app/package.json` (script `build:web`), `packages/app/src/renderer/src/features/rog/device.ts` (the Android line), root `.gitattributes` if generated files need fixed line ends, `.claude/launch.json` (a `web` preview entry).

**Produces:** `createWebBridge(registry: DeviceEntry[]): Partial<BootibleApi>`; `npm run build:web -w @bootible/app` writes `cloudflare/setup/index.html` and assets with stable names.

- `bridge.ts` implements `version`, `getPlatforms`, `getDevices`, `selectDevice` (remembering the pick), `getBases`, `getBasePlan`, `getAppGroups`, `getRemovals`, `getDeckApps`, `getDeckyPlugins`, `getDeckPasswordManagers` from `@bootible/core/browser`, following `main/registry.ts` line for line. Android devices report `coming-soon`.
- `vite.web.config.ts`: `root` is the renderer folder; a plugin reads the registry YAML at build time into `__REGISTRY__`; a `transformIndexHtml` step removes the `welcome`, `synckey`, `verifymail`, `twofa`, `twofasetup`, `watch` and `verify` views, the account button, menu and sign-out dialog, the boot-wait panel and the "Verify existing device" control, sets `<body data-view="platform">`, adds the content security policy and swaps the script for `web/main.ts`; `base: "/setup/"`; output `../../cloudflare/setup`, emptied first; file names without hashes.
- `web/main.ts`: sets `surface.web`, installs the bridge on `window.bootible`, imports the same styles, the Windows and Deck adapters, registers the `platform`, `devices`, `configure`, `apps`, `access` and `media` routes, the delegated click handlers the choosing screens need, and calls `syncFromHash()`. No account code is imported.
- `web/web.css`: lets the page scroll as a web page (the app shell fixes `html, body` to the window).

Tests and checks:
- [ ] `bridge.test.ts`: platforms list Windows and Linux as ready; `getDevices("windows")` includes the ROG Ally; `getBasePlan("steam-bp")` matches `main/registry.ts` for the same input; `selectDevice("ayn-thor")` returns null.
- [ ] `npm run build:web -w @bootible/app` succeeds and the output contains no `node:` import and no reference to `features/auth`.
- [ ] In the browser preview: pick ROG Ally, base "Tune Windows and start in Steam Big Picture", two apps; reach the last step; the plan lists them; Download saves `bootible-setup.ps1`; the console is clean. Repeat for Steam Deck. Check at 800×560 and 375 wide, light and dark.

### Task 8: Whole-change checks

- [ ] `npm run typecheck`, `npx biome check packages`, `npm test`. The bash-script tests in `packages/core` may time out under load; re-run those files alone before calling a failure real.
- [ ] `electron-vite build` for the app still succeeds (the app is unchanged on screen).
- [ ] Run the downloaded `.ps1` on this PC and confirm it stops at the device check with the fixed sentence. Run the `.sh` under Git Bash with `bash -n` only. No run on a real handheld.
- [ ] Update `docs/v2/design-web-builder.md` where the build changed a decision, and `docs/v2/TODO.md`.
- [ ] Report to Gavin what is and is not verified, and ask before any commit.
