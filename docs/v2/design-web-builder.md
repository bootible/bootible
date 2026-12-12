---
description: Design for the "set up in your browser" route. A visitor makes every choice on bootible.dev, then downloads one script for their handheld or sends the setup to it with a short code
tags: [bootible, v2, design, site, web-builder, script, rog-ally, steam-deck, api]
audience: { human: 50, agent: 50 }
purpose: { design: 90, plan: 10 }
---

# Web builder: set up in your browser

*Status: slice one (Download) approved by Gavin on 5 Dec 2026, relayed through the session that started this work. Slice two (Send to my handheld) stays in this design but is not to be planned or built until slice one has run on a real ROG Ally and a real Steam Deck. Slice one is built and merged (5–7 Dec 2026, pull requests 30 to 43); its build plan was deleted once built and is in the git history.*

*As of 7 Dec 2026: the page is served at `bootible.dev/setup/` and has run on a real ROG Ally through seven rounds of fixes. The Windows download is a `.cmd` that runs on a double-click, not a `.ps1`; where this document still says `.ps1`, read `.cmd`. The Steam Deck script has been downloaded on a real Deck and has not been run there. What is still open is in [`TODO.md`](TODO.md).*

## Intent

bootible has four routes to a set-up handheld. Three of them need the app. This is the fourth: nothing to install. A visitor opens bootible.dev, makes the same choices the app offers, and leaves with one script that sets up their handheld.

It replaces the v1 route (a private GitHub repository holding a hand-edited `config.yml`, a GitHub device-code sign-in, and a clone on the device), which Gavin has rejected. The new route must not need a repository, a GitHub sign-in, or configuration typed on the device.

## Goals

- A page at `bootible.dev/setup` where a visitor picks a ROG Ally or Steam Deck, chooses a base (Windows only), apps and settings, and sees a summary of what will be set up.
- **Download your script** gives one file: PowerShell (`.ps1`) for Windows, Bash (`.sh`) for SteamOS. It carries every choice and needs nothing else from bootible.
- **Send to my handheld** saves the choices on bootible.dev under a short code. The code is typed on the handheld, either as one terminal command or as an address in its browser.
- The script shows what it will do before it changes anything, and changes nothing until the owner confirms with one keypress.
- The choosing screens are the app's own screens, not a copy.
- No account needed. Signing in to use a saved profile is optional (`design-web-signin.md`).

## Non-goals

- Android. It has no on-device script; setup runs from a computer over ADB. The device is shown, disabled in place, with a line pointing to the app.
- Saving or editing profiles. They are made in the app. The setup page can load one that is already saved, after a sign-in on a phone (`design-web-signin.md`); the app's own profile section stays hidden on the web.
- Clean installs, install media, Windows edition, the first Windows account and Wi-Fi at install time. The device already has its system on it.
- Wallpaper and lock screen images. The app copies them from the PC's disk; the web has no equivalent in this design.
- Finding the handheld on the network, verifying it afterwards, and anything else that needs the app to reach the device.
- Launching the new landing page. The "In your browser" card is pointed at `/setup`; replacing the coming-soon page stays a separate decision.

## Anti-goals

These would make the route a failure even if it worked.

- **Anything typed on the device beyond the short command and one keypress to confirm.** No flags, no environment variables, no paths, no sign-in, no questions part-way through. A final "press any key to close" on Windows is allowed, so the window does not vanish.
- **A script that changes something before the owner has seen the list.**
- **A preview that does not match what runs.** The list is produced from the same choices as the steps, by the same code.
- **A secret stored on bootible.dev.** Passwords never reach the server.
- **A second copy of the choosing screens** that drifts from the app.

## Constraints

- **Hosting.** `bootible.dev` is a Cloudflare Pages project serving `cloudflare/` as it is, with `cloudflare/_worker.js` in front and no build command. A built page must be committed under `cloudflare/`, as the device-check page is on `feat/device-check`.
- **The choosing screens are uncommitted.** The wizard (`features/wizard`, the adapters, the shared components) and `DESIGN.md` exist only as uncommitted work in the main checkout on `docs/v2`. This design cannot be built from a branch that lacks them. See *Before building*.
- **The generators import Node.** `generateStripScript`, `generateDeckProvision` and their helpers reach `packages/core/src/config.ts`, which imports `node:fs` for one function (`loadArtifact`). They cannot be bundled for a browser until that is split.
- **Windows and downloaded scripts.** Double-clicking a `.ps1` opens an editor. A downloaded file is marked as coming from the internet. Some app installs must run without administrator rights and others with them.
- **SteamOS.** The `deck` user has no password until the owner sets one, and the script needs `sudo`.
- **Look and behaviour.** `DESIGN.md` and `docs/v2/standards/ui-ux-standards.md` apply in full.
- **Project rule.** `CLAUDE.md`: minimal typing on the device; the script handles everything itself.

## Approaches

### What the script is

| | A. Fully generated | B. Embedded config, modules fetched | C. v1 runner with a config file |
|---|---|---|---|
| How | The existing v2 generators turn the choices into one standalone script | A small script carries the choices and downloads bootible's modules at run time | The script downloads `config/rog-ally` or the Ansible playbook and feeds it a config |
| Exists today | Yes: `generateStripScript` (Windows already installed), `generateDeckProvision` (SteamOS) | No | Yes, but tied to the private repository layout |
| On the device | Nothing but the script | A fetch from bootible.dev or GitHub before anything runs | Git or a tarball; Ansible on the Deck; a YAML module on Windows |
| Preview | Must be added | Must be added | Windows has one that still resets winget sources; the Deck's is thin |
| Same result as the app | Yes, same code | Only if kept in step | No, different config keys |

**Chosen: A.** *(My call; Gavin did not object when it was put to him.)* It is the only option where the web and the app cannot drift, and the only one with nothing to fetch from bootible at run time.

### Where the script is made, and how it reaches the handheld

| | 1. Download only | 2. Download, plus a short code | 3. Choices carried in the link |
|---|---|---|---|
| On the handheld's browser | Download | Download | Download |
| On a PC | Move the file yourself | Type a short code on the handheld | Open a very long address on the handheld |
| Stored on bootible.dev | Nothing | Choices without secrets, for a limited time | Nothing |
| Server work | None | An endpoint, storage, a rate limit | None |

**Chosen: 2**, by Gavin on 5 Dec 2026, after saying the visitor may be on either the handheld or a PC. It is built in two slices: Download first, the short code second.

### Where the web builder's source lives

| | a. A web entry in `packages/app` | b. `packages/site`, as the device-check page | c. A new shared UI package |
|---|---|---|---|
| Reuse of the choosing screens | Direct: same files, same Vite features | Deep imports across packages, or copies | Direct, after moving ~40 files |
| Cost | A second Vite config and entry | The standards forbid the copies | A large move on top of ~200 uncommitted files |

**Chosen: a.** *(My call.)* The device-check page shares nothing with the renderer and could live apart. This page is the renderer's choosing screens, so it is built where they are. Option c is the tidier end state and can follow once the app work is committed.

## Design

### The page

`bootible.dev/setup`, a static bundle under `cloudflare/setup/`, served by Pages through the worker's existing fall-through to static files.

Steps, using the app's own order and summary rail:

1. **Platform and device.** ROG Ally and Steam Deck. Android is listed and disabled, with the reason and a link to the app.
2. **Configure.** Windows: base, the base's options, apps, emulators, removals. Steam Deck: apps, emulators, Decky plugins, password managers, option groups.
3. **Access.** Device name, network, streaming, remote access, SSH access, default browser.
4. **Get your setup.** This takes the place of the app's build-media step. It shows the same list the script will show, then:
   - **Download your script**, the primary button. Below it, three lines on how to run the file on the device.
   - **Send to my handheld** (slice two), a secondary action.

What differs from the app, each hidden in place rather than given its own screen:

| App | Web |
|---|---|
| Profiles (load, save, sync) | Hidden |
| SSH: keys found on this PC, generate a key | Hidden. Paste a public key or give a GitHub username |
| Network: address suggested from this PC | Hidden. Typed by hand |
| Wallpaper and lock screen | Hidden |
| Windows account, edition, Wi-Fi, install language | Hidden |
| Streaming: set up this PC as the host | Hidden |
| Theme menu | Follows the system setting only |

A reload returns to the device picker, as the app does; keeping the choices across a reload is left for later. Nothing is sent anywhere in slice one. *(My call.)*

The page carries a content security policy in the style of the device-check page: scripts, styles and fonts from its own origin only, and connections only to the hosts it needs.

### Reusing the app's screens

- A web entry (`web.html`, `web-main.ts`) beside the renderer's own, built by a second Vite config into `cloudflare/setup/` with stable file names, and committed. CI fails when the committed output differs from a fresh build, as the device-check page does.
- The feature modules call the desktop through `window.bootible`. On the web a small object with the same shape supplies the catalogue calls from `@bootible/core/browser`: platforms, devices, select device, bases, base plan, app groups, removals, Deck apps, Decky plugins, password managers. It keeps the selected device, as the desktop side does.
- Whether a capability is offered depends on where the UI is running (app or web). This is declared once as data and read by the shared sections. No section is copied and no `if (web)` is scattered through the screens.
- The device adapters stop importing their media step directly, so the web can supply **Get your setup** without bundling the USB and disk code.
- The device list comes from `registry/devices/*.yml`, read at build time and compiled into the bundle.

### Changes to `@bootible/core`

- `loadArtifact` moves out of `config.ts` into its own file, so the generators have no Node import in their graph.
- `REMOVAL_CATALOG` moves out of `strip.ts` into a data module.
- `@bootible/core/browser` gains the generators, `buildConfig`, `resolveModules`, `buildSettings`, the removal catalogue and the new plan function.
- A new pure function, **`describePlan`**, turns a Windows config or a `DeckConfig` into an ordered list of plain lines grouped by heading: apps to install, settings to change, things to remove, access to set up. It is the single source for the page's summary, the script's preview, and the tests.

### The script

Both platforms use the existing generators with a new option that puts a preview and a confirmation in front of the existing steps. The app's own use of the generators is unchanged when the option is off.

**What the owner sees:**

```
bootible setup for this ROG Ally
Made on bootible.dev, 5 Dec 2026

This will:
  Install    Steam, Discord, Moonlight, EmuDeck
  Change     sleep to hibernate after 30 minutes
             Steam Big Picture at sign-in
  Remove     Xbox Game Bar, Clipchamp
  Set up     SSH access (2 keys)

A restore point is taken first. Nothing has changed yet.
Press Y to set up this device, or any other key to stop.
```

- **The answer.** With a keyboard only, typing Y goes ahead and any other key stops. On Windows, where a controller is found, the last line reads "Press A on the controller, or type the letter Y, to set up this device. Press B, or type N, to stop." and only those four answers count. The Deck script does the same where it finds the Deck's controller, reading its raw reports because Steam keeps the buttons from the gamepad device in Desktop Mode. *(Gavin, 7 Dec 2026: A is yes, B is no. Other Linux handhelds are not built yet.)*
- The list is `describePlan` output written into the script as text. It states what the script will do. It does not look at what is already installed. *(My call: a true statement of intent, not a check that could be wrong.)*
- **Wrong device.** Before the preview, the script checks it is on the kind of handheld it was made for, using the registry's detection data for that device. If not, it says "This script was made for a ROG Ally. This does not look like one." and stops with nothing changed. This matches the app's "Run on device", which refuses on an unrecognised machine, and stops a script downloaded on a PC from being run on that PC. *(My call.)*
- **No questions after Y.** The existing Windows script asks for a GitHub username part-way through when no keys are baked in. On this route that prompt is removed; the page collects the username instead.
- **No beacon, no "send back".** The existing scripts end by broadcasting the device's name and address on the local network for the app's "Find my device", and the Windows one asks the owner to send back inventory files. Both are left out on this route, since no app is listening. *(My call.)*
- Any key but Y exits with nothing changed, nothing installed and no folder created.
- This replaces v1's two commands (one to dry run, `bootible` to apply) with one run and one keypress. *(My call; less typing than v1.)*
- Logs and the receipt stay on the device (`C:\bootible`, `~/.bootible`). Nothing is sent anywhere.

**Windows (`bootible-setup.cmd`).** Built on `generateStripScript`, which already targets an installed Windows: restore point, the base's modules, opt-in removals, apps, device name, static address, SSH, streaming.

- Two bases are offered: "Tune Windows" and "Tune Windows and start in Steam Big Picture". Each resolves to a module list through `resolveModules`, as the app's "Run on device" does. The third ("Full ROG stripped") is left out: on an installed Windows it resolves to the same steps as the first, so its card would be a duplicate. See "As built".
- One file must do what the kit's `.bat` and `.ps1` do between them. It starts without administrator rights, shows the preview, and on Y runs the administrator part in an elevated copy of itself (one Windows prompt), waits, then finishes the per-user app installs in the original window.
- Run from the short code, there is no file on disk, so the script first saves itself to a temporary folder and continues from there, as `targets/ally.ps1` does today.
- **Remote Desktop** needs Windows Pro, and the web does not ask for the edition. The choice is offered with the note "needs Windows Pro". The script reads the edition on the device; on Home it skips the step and says so in the preview: "Remote Desktop (skipped on Windows Home)". *(My call.)*
- **GitHub username for SSH keys** becomes a setting in the Windows config, as the Deck already has (`githubUser`). The keys are fetched on the device from `github.com/<user>.keys`, which needs no sign-in.

**Steam Deck (`bootible-setup.sh`).** `generateDeckProvision` with the same preview in front. When piped from `curl`, the keypress is read from the terminal, not from the pipe. The existing check for a missing `sudo` password moves ahead of the preview, so the owner is told to run `passwd` before being asked to confirm.

**Secrets.** The only secret on this route is the Sunshine password.

- Download: the page offers "Ask me on the device" (the default) or typing it now. Typed now, it is written into the downloaded file in the browser and never sent anywhere. The page says the file then contains the password, and a script that holds one removes itself after a successful run. Asking on the device exists today on the Deck only; the Windows prompt, and the self-removal on both platforms, are new work. The password is asked for with the preview, before the Y, so nothing interrupts the run.
- Short code: always asked for on the device.

### Send to my handheld (slice two)

**Saving.** `POST https://api.bootible.dev/api/setups`, no credentials. The body is the device and the choices. The API:

- accepts only the known keys and rejects a body with any other, including any key that looks like a secret;
- checks app, module, plugin and removal ids against the catalogue;
- allows five typed values, each with its own strict rule: device name, static address, SSH public keys (key type and base64 only, comment dropped), GitHub username, Sunshine user name. Both actions therefore offer the same choices, apart from the typed-in password;
- uses `normalizeDeckConfig` for the Deck. Windows has no whole-config check today, only `windowsComputerName` and `normalizeStaticIp`, so one is written in core and used by the page and the API alike;
- stores the choices in the API's existing KV namespace with an expiry of 7 days *(my call)*;
- returns a 6-character code from an alphabet without look-alike characters (no 0, O, 1, I, L);
- allows the `bootible.dev` origins only, is rate limited, and logs no body. The API reflects any origin today and does not depend on `@bootible/core`; both change for this endpoint.

**Using the code on the handheld:**

| Typed | Where | Result |
|---|---|---|
| `irm bootible.dev/r/7KQ2MX \| iex` | Windows terminal | The script, generated by the API from the saved choices |
| `curl -fsSL bootible.dev/r/7KQ2MX \| bash` | Konsole | The same for SteamOS |
| `bootible.dev/r/7KQ2MX` | The handheld's browser | The builder opens on the last step with the choices loaded, ready to download or change |

`cloudflare/_worker.js` already tells a browser from a command-line client. For `/r/<code>` it serves the builder to a browser and passes a command-line request to the API, which runs the same generator the page does. The device type is part of the saved choices, so the one address serves PowerShell or Bash as needed. An unknown or expired code gets a short script that prints "This code has expired. Make a new one at bootible.dev/setup" and changes nothing.

The page shows the code, the full command for the chosen device, and when it expires. Anyone who has the code can read the choices; they hold no secrets, and the page says so.

### Trust

Today bootible.dev serves three fixed scripts and checks each against a SHA256 in the worker. A script made for one visitor is different every time, so there is no fixed value to check it against.

- **Download.** The script is built in the visitor's browser by code served from bootible.dev over HTTPS, under a content security policy that allows scripts from that origin only. It downloads nothing from bootible when it runs. The generator is open source. The page shows the file's SHA256 beside the download so a file moved between machines can be compared.
- **Short code.** The same trust as today's `bootible.dev/rog`: HTTPS to bootible.dev, with the script built by bootible's own worker from validated choices. Only catalogue ids and the five strictly checked typed values reach the generator, and each is quoted by the generators' existing escaping (`psQuote`, `shq`).
- **What the script fetches.** Only what the choices name: winget and the Microsoft Store, Flathub, the Decky store, GitHub releases for a few tools, EmuDeck, Tailscale. The same sources the app's scripts use.
- **Not signed.** Gavin's Certum certificate signs `bootible.exe` on his own machine. A script made in a browser or a worker cannot be signed with it. The run instructions account for this.

## Release order

*(My call.)*

1. **Slice one: Download.** The core split, `describePlan`, the preview option, the web entry and the last step. Checked on a local preview: pick a device, a base and apps, download, and read the preview. Then one real run on a ROG Ally and a Steam Deck.
2. Point the "In your browser" card on the preview landing page at `/setup`.
3. **Slice two: Send to my handheld.** The endpoint, the `/r/<code>` route, the page's second action. Built against `api.staging.bootible.dev`.
4. Deploys of the site and the API happen only on Gavin's go-ahead.

## Before building

- **The base branch.** The choosing screens must be committed before this work can start from them. Either the uncommitted work in the main checkout is committed to `docs/v2` and this branch is rebased on it, or the build happens in the main checkout after the session working there has finished. Gavin decides which.
- **The device-check branch.** The committed-bundle check in CI, the content security policy pattern, and the rate limit and logging rule for an anonymous endpoint all come from `feat/device-check`, which is ahead of `docs/v2` and not merged. Slice one can copy the pattern from that branch. Slice two should start after it is merged, so both anonymous endpoints share one rule.
- **One to confirm: the Windows file type.** Gavin asked for PowerShell. A `.ps1` is run by pressing and holding it and choosing "Run with PowerShell"; a double-tap opens an editor. A `.cmd` file holding the same PowerShell runs on a double-tap and is still one file. This design shipped `.ps1` as asked. **Settled 6 December 2026 on a real ROG Ally: the file is a `.cmd`.** A default Windows 11 has scripts turned off and its "Run with PowerShell" does not lift that, so the `.ps1` window closed before a line ran. The `.cmd` copies its PowerShell to the temp folder and runs it with scripts allowed for that one run.

## The Windows bases on an installed system

**Decided: option 1, reword**, by Gavin on 5 Dec 2026. The base ids and the modules each resolves to stay as they are; only the wording of the base cards changes where the UI is running on the web, and `describePlan` uses the same wording.

The question was this. In the app, "Raw Windows" and "Raw Windows + Steam Big Picture" mean a clean install with no ASUS or Xbox software. On this route nothing is reinstalled, so those two bases would only apply the floor settings (plus Steam), and the script's keep list still protects Armoury Crate and MyASUS. Offered as they are, the base cards would promise something the script does not do. Three ways out:

| | What the visitor sees | Cost |
|---|---|---|
| 1. Reword for an installed system | The same three, described by what the script does: "Tune Windows", "Tune Windows and start in Steam Big Picture", "Tune and strip the ROG software" | Web-only wording for the base cards |
| 2. No base step | Big Picture and removals become ordinary options | Differs most from the app |
| 3. Make "Raw" true | The two raw bases also remove ASUS and Xbox software | New removal work, and a risk on a device that relies on Armoury Crate |

The wording is declared with the base data, not written into the screen, so the app's "Run on device" can adopt it later.

## Left to the builder

- **Decky plugin list.** Settled: the store sends no CORS header, so a page cannot read it. The page carries a saved copy of the list (`packages/app/src/renderer/src/web/decky-plugins.json`, refreshed with `npm run refresh:decky -w @bootible/app`), loaded when the picker opens. The script still looks each plugin up in the live store on the Deck.
- **GitHub username for SSH keys.** Settled: the page reads them from `api.github.com/users/<user>/keys`, which does answer web pages, and bakes them into the script; the script also fetches `github.com/<user>.keys` on the device as a fallback.
- **Downloaded-file behaviour on Windows.** A downloaded `.ps1` run by "Run with PowerShell" is refused (see the file type above). What a default Windows 11 does with the downloaded `.cmd` on a double-click, and the exact words for the run instructions, are settled on a real ROG Ally.
- **`yaml`, `ajv` and `hash-wasm` in the bundle.** The generators' graph includes them. Confirm they bundle for a browser and a worker, or cut them from the graph.
- **The rate limit and the logging rule** for the new endpoint follow whatever the device-check endpoint settled on.
- **How "where the UI is running" is declared** in the capability data, within the rule above.
- Tests, per the repo's standards: unit tests for `describePlan` and for the preview (a script lists each chosen item and none that was not chosen; declining changes nothing); the existing generator tests still pass with the option off; component tests for the last step; an API test for the endpoint; the page checked in a browser.

## Verified and not

- Read in the repo (main checkout, as on disk): the worker and its routes; the three generators and their imports; `browser.ts`; the renderer's features, components and bridge calls; the API's bindings; the device-check design and how its bundle is served; `DESIGN.md` and the UI standards.
- Not tested: any generator bundled for a browser or a worker; a downloaded `.ps1` on a real Windows handheld; the single-file elevate-then-return flow; `curl | bash` reading a keypress on SteamOS.

## As built (slice one, 5 Dec 2026)

Slice one (Download) is built on branch `claude/zen-wing-02160e`. Slice two (Send to my handheld) is not planned or built. Where the build differs from the text above, this section wins.

**What the visitor sees that differs from the approved design**

- **Two Windows bases, not three.** Gavin approved three reworded cards. "Tune and strip the ROG software" resolves to the same steps as "Tune Windows" on an installed Windows, so it is not shown. Offering it truthfully needs new removal work (option 3 in the table above).
- **The Sunshine password is asked for on the device**, in the second window, after the Y and the Windows permission prompt. It is never typed into the web page.
- **Removals are the ones ticked on the page and nothing else.** The recommended ones come ticked; every removal is in the list the script shows.
- **Wallpaper and lock screen are not offered** on the web.
- **The Steam Deck check is "is this SteamOS"**, since the registry has no model list for the Deck. Another SteamOS handheld passes it.
- **On the Deck the list is shown before the sudo password check**, so nothing runs before the Y.
- **Decky plugin pictures are not shown** on the web, and the plugin list is a saved copy (above).
- **The rollback snapshot** is listed in the Deck script's preview when it is on.
- **The list names more than the choices.** A fresh review found the script did things the list left out. It now also says: a restore point is taken first (Windows); Copilot is removed and Recall turned off (part of "Windows defaults"); desktop shortcuts the installers add are cleared; Trayscale comes with Tailscale (Deck).
- **The page never takes a Sunshine password.** It takes the user name; the script asks for the password on the device, on Windows and on the Deck. The one exception is a password saved in the person's account and sent by their phone after signing in ([design-web-signin.md](design-web-signin.md), second slice): the script carries that one, sets it, and takes it out of its own file.
- **SSH keys already on the device are kept.** The script adds the chosen keys to them; it never replaces the key file.
- With no file on disk (pasted into a terminal) the Windows script says to save it as a file and stops. The save-itself path belongs to slice two.

**Internals decided during the build**

- The generators gained a `standalone` argument; with it off their output is byte-identical to before (pinned by hash in tests).
- `config.ts` was split: the browser-safe half is `bootible-config.ts`; `loadArtifact` stays in `config.ts`.
- The adapters still import their media steps; a `surface.web` flag makes them leave out what only the app can do.
- The app's shared click handlers moved from `main.ts` to `lib/shell-events.ts` so the page uses the same ones.
- The page is built by `npm run build:web -w @bootible/app` into `cloudflare/setup/` (committed output, since Pages has no build step) and previewed with `npm run dev:web -w @bootible/app`.
- Pasted SSH keys and a GitHub user's keys are merged, where the kit overwrote one with the other.

**Verified**

- In a local preview, both the dev page and the built page with its content security policy: ROG Ally and Steam Deck from platform pick to download; the list on the page matches the list in the downloaded file; no console errors; no sideways overflow at 375 px; light and dark.
- A generated `.ps1` and `.sh` run on a Windows PC that is neither device: both print the wrong-device message, change nothing and create no folder.
- The `.ps1` parses under Windows PowerShell 5.1; the `.sh` passes `bash -n`.

**Known and left for later** (from the review, none changes what a visitor chooses): the Deck asks for the Sunshine password part-way through its run, not straight after the Y; pasted SSH keys are not checked to be key lines; at phone width the list scrolls sideways. The full list is in `.claude/web-builder-ledger.md`.

**Not verified**

- Any run on a real Steam Deck: the Y, the installs, reading a keypress in Konsole. (The ROG Ally runs of 6–7 Dec 2026 are recorded in [`standards/test-run-2026-12-07.md`](standards/test-run-2026-12-07.md).)
- The permission prompt answered by a different administrator account than the one signed in.
- `npm test` fully green in one run: three bash-run tests (`deck-verify`, `deck-provision`) sit at their 5 second limit on this machine and pass when run alone, one of them not every time. Their files are untouched by this work.

## As built (slice two, 12 Dec 2026)

Slice two is built differently from the section above, on Gavin's decision of 12 Dec 2026. Where the two differ, this section wins.

- **No typed command and no `/r/<code>` address.** A command typed on the handheld is what bootible exists to avoid. The handheld opens `bootible.dev/setup`, chooses **Enter a code**, and taps the six characters on a pad of big buttons. A real keyboard works too.
- **The server never makes a script.** `POST /api/setups` stores the choices and returns the code; `POST /api/setups/read` returns the choices for a code. The page loads them into the same screens a saved profile loads into, and the script is made in the browser as it is for a download.
- **What the server accepts.** Only `deviceId`, `pickerKind` and `profile` (`ui`, `baseId`); any other key is refused, as is any key in the choices that names a password, secret, token or credential, and anything over 16,384 characters. It does not check ids against the catalogue: the page that loads the choices does, through the bindings, and no script is made from them on the server.
- **Kept** in the API's KV namespace for 7 days. Codes are 6 characters from 31 with no 0, O, 1, I or L.
- **Limits and logs.** Saves and reads each count against the existing link limit, per address. The code travels in the request body, so the request log holds none, and nothing logs a body.
- **Not deployed.** Until the API is deployed, both buttons on the live page answer "Something went wrong. Try again."

## The Desktop Mode wallpaper (12 Dec 2026)

A script made on the page is one file, so a Steam Deck's Desktop Mode wallpaper is carried inside it (Gavin, 12 Dec 2026). Where this differs from "nothing is uploaded" above, this section wins.

- **In the browser.** The chosen picture is redrawn as a JPEG: no side longer than 3,840 pixels and no more than 3 MB. Redrawing also drops everything a photo carries besides the picture. The JPEG sits in the script as base64 text and is written to `~/.local/share/wallpapers/bootible-wallpaper.jpg` on the Deck.
- **Download uploads nothing.** The picture goes from the page into the file and nowhere else.
- **Send to my handheld uploads it.** The page says so before **Get a code**. The save is a form with the choices and the picture; the API takes only bytes that begin as a JPEG and fit the limit, keeps them in KV under `setup-image:<code>` with the code's own 7 days, and gives them back from `POST /api/setups/wallpaper` with the code in the body. A picture cannot be added to a code afterwards.
- **Not kept across a reload.** The choices are; the picture is too big for the tab's storage, so it is chosen again.
- **Windows handhelds.** Their wallpaper and lock screen are not offered on the page yet.
