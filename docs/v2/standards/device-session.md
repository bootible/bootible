# Real-device session

One sitting that closes every check still waiting on a real device (stage 3 in [TODO.md](../TODO.md)). It replaces the 7 December test run; what that run already passed is not repeated here.

Tick each box as you go. For anything that does not match, note the step number and what the screen said; a photo is fine. Shortest and safest first, so the session can stop after any part.

## Before the session (the agent does these)

- Give the address of a current preview of the setup page. A preview talks to the staging API; bootible.dev talks to the production API, which does not have phone sign-in until launch.
- Put that address in a text file on each handheld's desktop, so nothing is typed.
- Check both handhelds answer over SSH, so logs can be read as the session goes.
- Build a signed staging exe from `main` and put it in Downloads. Say which file it is.
- Say which sign-in providers have keys on staging.

## Part 1: phone sign-in (a handheld, a phone)

On the Ally or the Deck, open the preview address and press "Use a saved profile".

- [x] P1. Scan the code and press **No** on the phone. The handheld says "Your phone said no." and offers a new code.
- [x] P2. Press "Show a new code". Leave it alone for 10 minutes. The handheld says "This code has run out."
- [x] P3. Show a new code. Scan it with one phone, then scan the same code with a second phone. Only one of them can approve.
- [x] P4. Sign in on the phone with one provider button (Google, GitHub, Discord or Twitch). It comes back to the "Allow this device?" page.
- [x] P5. If an account with an authenticator code exists: sign in with it. The phone asks for the code, then shows the approve page.
- [x] P6. Show a code, let the handheld's screen dim or sleep for a minute, wake it. The page still answers when the phone approves.
- [x] P7. If the handheld can be turned to portrait: the code and QR code are both on screen.

## Part 2: Steam Deck, browser setup

The script has been downloaded on a Deck and never run on one.

- [x] D1. Desktop Mode. Open the address, choose Linux handheld, then Steam Deck.
- [x] D2. Tick three or four apps, at least one the Deck does not have. Leave streaming off if Sunshine already works on this Deck. The list on the page names everything chosen.
- [x] D3. Download. Note the browser and any warning.
- [x] D4. In Konsole, run the line the page shows. It shows a heading that starts "bootible setup for", then a list that matches the page.
- [x] D5. Press N. It says "Nothing was changed." Run on 10 December 2026, after the first session, which went straight through with Y.
- [x] D6. Run it again and type Y. With no password set for the Deck, it says to run `passwd` and stops. Otherwise it asks for the sudo password once.
- [ ] D7. Only with Sunshine chosen: note when it asks for the Sunshine password, straight after Y or part-way through. **Not applicable: Sunshine was not chosen.**
- [x] D8. It runs to the end and says "Done. Restart to Gaming Mode to see your apps + Decky." Note any step that sat still for more than a minute.
- [x] D9. The apps are in the application menu. The agent reads `~/.bootible/provision.log` and `~/.bootible/receipt`.
- [x] D10. Back in Gaming Mode the Deck starts and plays a game.

Count the on-screen keyboard uses.

## Part 3: ROG Ally, browser setup

- [x] A1. Delete `bootible-setup.cmd` from Downloads. Open the address, choose Windows handheld, then ROG Ally.
- [x] A2. Pick the same base as last time. Tick two apps that are already installed and one that is not.
- [x] A3. Download, open the file, type Y, say yes to the Windows permission question. It runs to the end.
- [x] A4. The agent reads `C:\bootible\strip.log`: "already installed" under the two apps, no "exit code" line, and the Microsoft Store check finds a Store app.
- [x] A5. Restart the Ally from the Start menu. It starts the way the chosen base says, and the three apps open.
- [x] A6. (Passed on the first run after the Ally was rebuilt; not run again on 8 December.) On the PC, open Moonlight, click the Ally's name, then Desktop. The Ally's screen shows on the PC. Do not pair again: this Sunshine version locks a device out if it is paired twice. If Moonlight asks for a PIN, stop.
- [ ] A7. Pairing by name and address (the Windows Sunshine change): only on an Ally that has never had Sunshine set up. Choose streaming on the page, run the script, then open Sunshine's web page from the PC by the Ally's name and enter a pairing PIN there. **Not run: no Ally without Sunshine was to hand.**

## Part 4: device check page (the Android test phone, a cable)

On the PC, in Chrome, on the preview address with `/check/` in place of `/setup/`.

- [x] C1. Plug the phone in and press Check. It shows the make, model and device ID, and nothing that identifies the phone itself.
- [x] C2. Press "Add to the registry". It says it was added.
- [x] C3. Press it five more times. The sixth is refused with a wait message.
- [x] C4. With another adb program holding the phone, press Check. The page says what is in the way.
- [x] C5. Unplug mid-read. The page says the phone went away.

The agent checks the staging database has the row and that no log entry was written.

## Part 5: Windows app (the staging exe, a USB stick that can be lost)

Riskiest first.

- [x] W1. USB write: decline the Windows permission question. The app says so and offers to try again.
- [ ] W2. USB write: press Cancel during each phase in turn. Each time the stick is left usable or the app says what state it is in. **Failed. See the results below.**
- [ ] W3. USB write: close the window mid-write. Opening the app again does not leave a write running. **Failed. See the results below.**
- [x] W4. USB write to the end, then a second stick straight after.
- [x] W5. "Format first" on the factory-image kit.
- [x] W6. Deck provision and Deck reimage with the same cancel and retry checks.
- [x] W7. Sign in with email and password, then with one provider, against staging. Set the sync passphrase. Turn two-factor on, then use "Cancel setup" part-way.
- [ ] W8. The unticked sections of [ui-overhaul-test-plan.md](ui-overhaul-test-plan.md): icon and window, setup and Access screens, light and dark theme, colour-blindness, keyboard only, 100 to 200% scaling, a Windows high-contrast theme. **Part run, part left for automated tests. See the results below.**

## Results, 7 and 8 December 2026

Run by Gavin on a Steam Deck, a ROG Ally, an Android test phone and a Windows PC, against
the staging API, with the signed staging exe built from `main` at `b1f6e25`. The fixes are
listed in [TODO.md](../TODO.md) under stage 3.

Parts 1 to 4 passed, with these notes:

- Part 2: the Deck script ran to the end with no warnings. Two requests came out of it:
  the run command on the "Your script is in your downloads" screen should be a code block
  with a copy button, and the yes or no question should take the controller (already a
  stage 4 item).
- Part 4: opened on the phone itself by mistake, the Check button did nothing and the
  page did not say why. "Add to the registry" failed until the staging device check
  worker was deployed: `deploy:staging` deploys the API only.

Part 5, the Windows app:

| Step | Result | What happened |
| --- | --- | --- |
| W1 | Passed | Declining the Windows prompt gives a plain message, the raw error under "Show details", and "Try again". |
| W2 | Failed | Windows install write. Microsoft refused the automatic ISO download from this address (its message code 715-123130), and the app's error gave no link to download it by hand. With an ISO from the Media Creation Tool, the write stopped for good at "Copying Windows media": that ISO holds a 5.92 GB `install.esd`, the stick is FAT32 (4 GB a file), the script only splits `install.wim`, and the copy retries without limit. Cancel then sat on "Stopping", because the script looks for a cancel only between steps. Ending the copy by hand let the script report "Cancelled". |
| W3 | Failed | Deck "Full reimage". Closing the window warns first, which is right. After "Stop and quit" the app closed at once, but the write went on for about three minutes with no window. The app, opened again, showed nothing running and offered the same drive. |
| W4 | Passed | "Full ROG, stripped": written, ejected, plugged back in, found by Refresh, written again. Four of the five files were bit-identical between the two writes; the script differs only by its build ID, which is new on every write by design. |
| W5 | Passed | "Erase first" reformatted the stick and left only `bootible-prep`. |
| W6 | Passed, with notes | Deck setup stick: decline, try again and a full write all correct. Full reimage: Cancel during the download left the stick untouched. Cancel during the flash was honest about the stick's state but waited for the whole 7.6 GB image to finish. The download is not kept for the next write, and the unpacked image is left in the Temp folder. |
| W7 | Passed, with one fault | Email and password, all four providers, two-factor on and off, "Cancel setup" part-way, a backup code and the sync passphrase all work. Fault: a sync key saved on the PC in June was trusted without a check, so the first sign-in never asked for the passphrase. Setting a passphrase for the first time was not tested. |
| W8 | Part run | Icon and window: the large and extra large Explorer icons are soft, and starting the exe a second time took about ten seconds to bring the window forward. Setup screens: passed. Access screen: a GitHub name that does not exist is reported as having no keys, and the ROG Access screen has no Tailscale option. Light and dark: passed. Colour filter, screen reader, keyboard only, contrast theme, 200% scaling, reduced motion and copy and paste were not run by hand; they are to be automated (Gavin, 8 Dec 2026). |

Wording and product decisions made during the session (Gavin, 8 Dec 2026):

- "Write USB" is the name of the button on every device. "Copy to USB" on "Full ROG,
  stripped" goes.
- The app asks for the Microsoft account email and suggests the Windows account name from
  it, as Windows does: [research-windows-msa-username.md](../research-windows-msa-username.md).
- Every remote-access tool is one switch, shown on the Access screen and in the apps
  list, always in the same state, on every device.
- The device check page sends screen sizes.
- The Microsoft download error gives a button to Microsoft's Windows 11 download page.

## What to send back

- The step numbers that did not match, with what the screen said.
- Which Deck and which Ally were used.
- Nothing else: the agent reads the logs over SSH. They can hold the device name and network address, so they stay off GitHub.
