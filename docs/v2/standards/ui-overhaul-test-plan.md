# UI overhaul test plan

What to test in a current staging exe (build one with the staging command in [`../TODO.md`](../TODO.md); this plan was written against `Downloads\bootible-new-icon-staging.exe`, built 5 December 2026, before the UI overhaul was committed). It covers what the overhaul and the first fix round changed. Nothing here has been run on real hardware or against the real service; the automated tests and an on-screen pass in the dev app are the only checks so far.

Order is by risk: the parts that erase disks or touch accounts come first, because they are the ones only you can run.

For any failure, note the screen, what you did, and what it said. The raw error detail is folded under the plain-language message; open it and copy it.

## 1. Before you start

- [ ] Close any running bootible, then start `bootible-new-staging.exe`. SmartScreen may warn because this build is unsigned.
- [ ] The exe, the taskbar button and the window title bar all show the yellow B: black inside, bottom-left cut, thin black edge, no plate behind it. It is sharp, not fuzzy, at every size: taskbar, title bar, Alt+Tab, and Explorer's details, medium and large icon views.
- [ ] The icon holds on a light taskbar as well as a dark one (Settings, Personalisation, Colours).
- [ ] Explorer's large and extra large icon views show the D-pad and four coloured buttons inside the B; smaller views show the plain B.
- [ ] In the app, the header shows the B at 32px and the welcome screen shows the large one with the buttons, in light and dark.
- [ ] Start it a second time while it is open. The first window comes to the front; no second copy opens.
- [ ] Move and resize the window, close it, reopen it. It comes back at the same place and size, and cannot be shrunk below its minimum.

## 2. USB writes (erases a stick)

Use a stick you can lose. Do each once for the ROG Ally kit and once for the Deck.

- [ ] The disk list shows only removable disks, with size and name. Your system disk is not offered.
- [ ] The erase confirmation names the disk you picked, and Cancel there writes nothing.
- [ ] Decline the Windows admin prompt. The app says the prompt was declined and offers Retry, instead of waiting forever.
- [ ] A full write finishes and lands on the completion panel with the next steps.
- [ ] During a write: the taskbar button shows progress and the PC does not sleep.
- [ ] Cancel during each phase (download, write, verify). It stops, says it was cancelled, and the stick is left in a state the app can write again.
- [ ] Pull the stick mid-write. You get a plain-language failure and Retry works after it is back in.
- [ ] Try to close the window mid-write. It asks first, and "keep going" keeps the write running.
- [ ] Write a second stick straight after the first without restarting the app.
- [ ] A long download (slow link) is not cut off after 30 minutes.
- [ ] "Format first" on the factory-image kit.

## 3. Deck provision and reimage

- [ ] Deck USB build end to end, then boot the Deck from it.
- [ ] Deck provision over SSH from the app: steps tick off in the step list, a failed step says which one and why.
- [ ] Deck reimage path, including Cancel and Retry as in section 2.

## 4. Sign-in and account

- [ ] Sign in with email and password.
- [ ] Sign in with a social account.
- [ ] Two-factor setup: QR code, the text secret as an alternative, backup codes shown once.
- [ ] "Cancel setup" in two-factor leaves the account without two-factor. This assumes the server accepts the password you just typed; it is the least certain item on this list.
- [ ] Sign in with a two-factor code, and once with a backup code.
- [ ] Sync passphrase: set it, sign out, sign in, profiles come back.
- [ ] Account menu: sign out works and returns to the welcome screen.
- [ ] A wrong password, and no network, each give a plain message and not a raw error.

## 5. The shared setup screens

Walk each family once: Windows (ROG Ally), Linux (Steam Deck), Android.

- [ ] Platform, then device, then home, configure, apps, access, media. Back and forward work, and the header button returns to the device picker.
- [ ] Each screen has one scrolling area and one primary button.
- [ ] Windows username is required: a blank one blocks the build with a message next to the field. There is no "ally" default.
- [ ] Apps: search, pick and unpick, and the picks survive leaving the screen and coming back.
- [ ] Profiles: save, load, rename and delete from the profile bar.
- [ ] Verify only offers "use the last build's key" for the same device you last built for.
- [ ] Old links: an old address such as `#customise` or `#wifi` lands on the matching new screen.

## 6. Access screen (fix round)

- [ ] Type `gavinmcfall` as the GitHub username. It shows "4 keys from github.com/gavinmcfall.keys", not "no public keys".
- [ ] Type it, leave the screen straight away, come back. The count still fills in.
- [ ] A username with no keys shows the warning; a made-up username shows a lookup failure, not "no keys".
- [ ] Clear the field. The count and any warning go away.
- [ ] Remote Desktop and Tailscale sit side by side at the default window size, and stack when the window is narrow.

## 7. Android

- [ ] Connect a handheld over USB; the device is detected and named.
- [ ] A device not in the registry can preview but not run.
- [ ] A real run installs the picked apps; skipped apps give a reason.
- [ ] Cancel during a run stops it.
- [ ] Known gaps, not bugs: Wi-Fi pairing is not built; the dual-screen toggle only produces a skipped step; an old profile with performance or fan values shows two skipped steps.

## 8. Light and dark theme

- [ ] With Windows set to light (Settings, Personalisation, Colours, "Choose your mode"), the app opens light; set to dark, it opens dark. Switching Windows while the app is open switches the app.
- [ ] View, Theme (press Alt to show the menu bar): Light and Dark override Windows, "Match system" follows it again, and the choice survives a restart.
- [ ] In light: the header shows the black B, the GitHub and Apple sign-in buttons are visible, and no logo in the app lists or the device list is missing.
- [ ] In light: the focus ring and the outline on a selected card are dark amber and easy to see; the primary button is still yellow.
- [ ] No white flash when the app opens in dark, and no dark flash when it opens in light.

## 9. Colour-blindness and screen readers

Checked by simulation and by reading the accessibility tree, not with real users or a real screen reader.

- [ ] Turn on a colour filter (Settings, Accessibility, Colour filters, greyscale). Every success, warning and failure is still clear from its icon or wording.
- [ ] Narrator (Ctrl+Win+Enter): each screen announces its title on arrival, every field and button has a name, and progress and results are read out as they change.

## 10. Keyboard, contrast and scaling

- [ ] Tab through one whole flow without the mouse. Focus is always visible and never trapped; Escape closes dialogs.
- [ ] Turn on a Windows contrast theme (Settings, Accessibility, Contrast themes). Text, borders, focus rings and selected states are all still visible.
- [ ] Set display scaling to 200%. Nothing is cut off and nothing needs sideways scrolling.
- [ ] Turn off animation effects in Windows. The app stops animating.
- [ ] Window menu and right-click menu: copy and paste work in fields.

## 11. Docs site and landing page

These are on disk only and not deployed.

- [ ] Build the docs site locally and open it: new logo and yellow accent in the header, yellow favicon in the tab, in light and dark.
- [ ] Landing page (`npx wrangler pages dev cloudflare --compatibility-date 2026-07-01`, then open the address it prints): the app's dark palette, yellow B in the header, Archivo type, no purple gradient, glow or emoji. Switch the system to light and it follows.
- [ ] The front page is the Coming Soon screen: "bootible is getting its firmware updated", and a firmware-update panel. It shows no commands.
- [ ] `/preview` shows the new site: a full-screen dark hero with the headline "Unbox it. Play it.", a "Download bootible" button and a "Set up in your browser" button, and a "Choose your device" row (ROG Ally, Steam Deck, AYN Thor). Below it: four promises (you choose, see it first, no account, open source), a card for each device with its picture and its ways in, three numbered steps beside an app screen, an "On the way" section, and a closing download button. It says an account is optional and that only a clean install from a USB stick erases the device. No commands appear anywhere. It matches `docs/v2/personas.md`. It is marked not to appear in search results.
- [ ] On `/preview` the hero picture changes between the three devices every few seconds, and a yellow bar fills along the button of the device on show. Pointing at or clicking a device button shows that device and stops the changing. With reduced motion turned on, the picture does not change by itself. Pointing at or clicking one of the three steps changes the app screen beside them.
- [ ] Docs, GitHub and Ko-fi links work on both pages.
- [ ] On a phone-width window nothing scrolls sideways on either page.
- [ ] The old one-line commands are retired: `irm https://bootible.dev/rog | iex` in PowerShell prints three lines saying bootible is now an app, and changes nothing.
- [ ] On `/preview`, pointing at step 3 ("See the list, then say yes") shows the app's "Apply your setup" screen with the Summary panel.

## 12. Browser setup on a real device

The page at `bootible.dev/setup` makes one file to run on the device. It has only been run on a PC that is neither device, where it correctly refuses. These runs are the first on real hardware. Do the ROG Ally list and the Steam Deck list; each stands alone.

Before either:

- [ ] On a PC, open `https://bootible.dev/setup` and `https://bootible.dev/setup/` (with and without the last slash). Both show the "Set up in your browser" page, with no console errors.

### ROG Ally (Windows)

1. [ ] On the Ally, open `https://bootible.dev/setup/` in Edge. Choose Windows handheld, then ROG Ally.
2. [ ] Pick a base, tick three or four apps, tick one removal, and turn on streaming (Sunshine) with a user name. The list on the page names everything you chose.
3. [ ] Download. A file named `bootible-setup.cmd` lands in Downloads. Note whether the browser warns about it, and the exact words. (The first run on a real Ally used a `.ps1`; Chrome warned that the file type can harm the device.)
4. [ ] Double-click the file. Note whether Windows blocks it, asks a question, or closes the window at once. (The `.ps1` closed at once: a default Windows 11 has scripts turned off, so "Run with PowerShell" refused it before it ran.)
5. [ ] The window shows a heading that starts "bootible setup for" and names the device, then a list. The list matches the list on the page, line for line.
6. [ ] Press N (any key but Y). The window says nothing changed. Check that `C:\bootible` does not exist and none of the apps were installed.
7. [ ] Run the file again and type the letter Y on the keyboard (the Y button on the device is not the Y key). Windows asks for permission once. Say yes. A second window opens and the first one waits.
8. [ ] The second window asks for the Sunshine password. Type one. It then runs to the end with no other question.
9. [ ] When it finishes: the apps you ticked are installed, the removal is gone, a restore point named for bootible exists (search Windows for "Create a restore point", then System Restore), and `C:\bootible\strip.log` exists and ends without an error.
10. [ ] Restart the Ally. It starts the way the base you picked says it should (the desktop, or Steam Big Picture), and Sunshine accepts the user name and password you set.

### Steam Deck (SteamOS)

1. [ ] On the Deck, switch to Desktop Mode and open `https://bootible.dev/setup/` in the browser. Choose Linux handheld, then Steam Deck. Tick three or four apps and turn on streaming (Sunshine) with a user name. The list on the page names everything you chose.
2. [ ] Download. A file named `bootible-setup.sh` lands in Downloads.
3. [ ] Open Konsole and run `bash ~/Downloads/bootible-setup.sh`. It shows a heading that starts "bootible setup for" and names the device, then a list that matches the page. Press N: it says nothing changed, and `~/.bootible` does not exist.
4. [ ] Run it again and type the letter Y on the keyboard (not the Y button). If no sudo password is set, it tells you to run `passwd` first and stops. Otherwise it asks for the sudo password once.
5. [ ] It asks for the Sunshine password (note when: straight after Y, or part-way through), then runs to the end.
6. [ ] When it finishes: the apps you ticked are in the application menu, `~/.bootible/provision.log` ends without an error and `~/.bootible/receipt` has no WARN lines, and after returning to Gaming Mode the Deck still starts and plays a game.

### What to send back

For any step that does not match: the step number, what the screen said (a photo is fine), and the log file (`C:\bootible\strip.log` or the newest file in `~/.bootible`). Both logs can hold the device name and network address, so send them privately.

## Not covered here

- Using bootible on the handheld itself (controller, larger targets). That comes with the Linux and Android builds.
- The other session's Android catalog and installer changes, which are in this exe but are not part of the UI overhaul.
