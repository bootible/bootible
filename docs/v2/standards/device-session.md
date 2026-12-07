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

- [ ] P1. Scan the code and press **No** on the phone. The handheld says "Your phone said no." and offers a new code.
- [ ] P2. Press "Show a new code". Leave it alone for 10 minutes. The handheld says "This code has run out."
- [ ] P3. Show a new code. Scan it with one phone, then scan the same code with a second phone. Only one of them can approve.
- [ ] P4. Sign in on the phone with one provider button (Google, GitHub, Discord or Twitch). It comes back to the "Allow this device?" page.
- [ ] P5. If an account with an authenticator code exists: sign in with it. The phone asks for the code, then shows the approve page.
- [ ] P6. Show a code, let the handheld's screen dim or sleep for a minute, wake it. The page still answers when the phone approves.
- [ ] P7. If the handheld can be turned to portrait: the code and QR code are both on screen.

## Part 2: Steam Deck, browser setup

The script has been downloaded on a Deck and never run on one.

- [ ] D1. Desktop Mode. Open the address, choose Linux handheld, then Steam Deck.
- [ ] D2. Tick three or four apps, at least one the Deck does not have. Leave streaming off if Sunshine already works on this Deck. The list on the page names everything chosen.
- [ ] D3. Download. Note the browser and any warning.
- [ ] D4. In Konsole, run the line the page shows. It shows a heading that starts "bootible setup for", then a list that matches the page.
- [ ] D5. Press N. It says "Nothing was changed."
- [ ] D6. Run it again and type Y. With no password set for the Deck, it says to run `passwd` and stops. Otherwise it asks for the sudo password once.
- [ ] D7. Only with Sunshine chosen: note when it asks for the Sunshine password, straight after Y or part-way through.
- [ ] D8. It runs to the end and says "Done. Restart to Gaming Mode to see your apps + Decky." Note any step that sat still for more than a minute.
- [ ] D9. The apps are in the application menu. The agent reads `~/.bootible/provision.log` and `~/.bootible/receipt`.
- [ ] D10. Back in Gaming Mode the Deck starts and plays a game.

Count the on-screen keyboard uses.

## Part 3: ROG Ally, browser setup

- [ ] A1. Delete `bootible-setup.cmd` from Downloads. Open the address, choose Windows handheld, then ROG Ally.
- [ ] A2. Pick the same base as last time. Tick two apps that are already installed and one that is not.
- [ ] A3. Download, open the file, type Y, say yes to the Windows permission question. It runs to the end.
- [ ] A4. The agent reads `C:\bootible\strip.log`: "already installed" under the two apps, no "exit code" line, and the Microsoft Store check finds a Store app.
- [ ] A5. Restart the Ally from the Start menu. It starts the way the chosen base says, and the three apps open.
- [ ] A6. On the PC, open Moonlight, click the Ally's name, then Desktop. The Ally's screen shows on the PC. Do not pair again: this Sunshine version locks a device out if it is paired twice. If Moonlight asks for a PIN, stop.
- [ ] A7. Pairing by name and address (the Windows Sunshine change): only on an Ally that has never had Sunshine set up. Choose streaming on the page, run the script, then open Sunshine's web page from the PC by the Ally's name and enter a pairing PIN there.

## Part 4: device check page (the Android test phone, a cable)

On the PC, in Chrome, on the preview address with `/check/` in place of `/setup/`.

- [ ] C1. Plug the phone in and press Check. It shows the make, model and device ID, and nothing that identifies the phone itself.
- [ ] C2. Press "Add to the registry". It says it was added.
- [ ] C3. Press it five more times. The sixth is refused with a wait message.
- [ ] C4. With another adb program holding the phone, press Check. The page says what is in the way.
- [ ] C5. Unplug mid-read. The page says the phone went away.

The agent checks the staging database has the row and that no log entry was written.

## Part 5: Windows app (the staging exe, a USB stick that can be lost)

Riskiest first.

- [ ] W1. USB write: decline the Windows permission question. The app says so and offers to try again.
- [ ] W2. USB write: press Cancel during each phase in turn. Each time the stick is left usable or the app says what state it is in.
- [ ] W3. USB write: close the window mid-write. Opening the app again does not leave a write running.
- [ ] W4. USB write to the end, then a second stick straight after.
- [ ] W5. "Format first" on the factory-image kit.
- [ ] W6. Deck provision and Deck reimage with the same cancel and retry checks.
- [ ] W7. Sign in with email and password, then with one provider, against staging. Set the sync passphrase. Turn two-factor on, then use "Cancel setup" part-way.
- [ ] W8. The unticked sections of [ui-overhaul-test-plan.md](ui-overhaul-test-plan.md): icon and window, setup and Access screens, light and dark theme, colour-blindness, keyboard only, 100 to 200% scaling, a Windows high-contrast theme.

## What to send back

- The step numbers that did not match, with what the screen said.
- Which Deck and which Ally were used.
- Nothing else: the agent reads the logs over SSH. They can hold the device name and network address, so they stay off GitHub.
