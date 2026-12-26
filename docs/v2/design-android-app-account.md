---
description: Design for signing in to a bootible account inside the on-device Android app by scanning a QR code with a phone, then loading a saved profile and running the parts of it a device can do for itself
tags: [bootible, v2, design, android, on-device, accounts, sign-in, qr, profiles, api]
audience: { human: 50, agent: 50 }
purpose: { design: 90, plan: 10 }
---

# The Android app: sign in and load a saved profile

*Status: APPROVED by Gavin, 21 Dec 2026, with one change to what was proposed: a profile can be changed and saved from the handheld, because a signed-in device can be signed out from the website and the apps. Built: the app list (step 1), and from step 2 the QR sign-in, the saved-profile list, load and run with **Choose APK…**, and the signed-in devices list; from step 4, the Cocoon pictures from the account. Not built: saving from the handheld (step 3), an APK from the account, and the settings behind a permission (step 5). See [Decisions](#decisions).*

## Intent

A person builds a profile for their Android handheld in the bootible app on their PC and saves it to their account. Later, holding the handheld with no PC near, they open the bootible app on it, sign in without typing, pick that profile and run it.

Today the app on the handheld has no account and no profiles (`android/app/src/main/java/dev/bootible/android/ui/`: a list of apps to tick, an install progress screen, a Play Store list). It also lays its app list out differently from the PC app, so the two read as different products.

## Goals

- Signing in needs no typing on the handheld: the app shows a QR code, a phone scans it, the person signs in and approves on the phone.
- The app lists the account's saved profiles for Android handhelds. One press loads a profile's choices into the app list.
- The app runs every part of the profile a device can do for itself, and names each part it cannot, with the reason.
- The app list has the same groups, the same words and the same choices as the PC app's Android list.
- A profile changed on the handheld can be saved back to the account, or saved as a new one.
- A person can see every device signed in to their account, and sign any of them out, from the website and from the apps.
- The app still works with no account, exactly as it does now.

## Non-goals

- Changing a profile for another kind of device (a ROG Ally, a Steam Deck) from the handheld.
- Changing saved passwords from the handheld. They stay locked with the sync key, which the handheld never holds.
- Doing what Android only allows over a cable (see [What a device can do for itself](#what-a-device-can-do-for-itself)).
- Passkeys inside the app. They belong to the phone page, which this design reuses.
- A full account session on the handheld.

## Anti-goals

- **Typing on the handheld.** No email, password, code, passphrase or address.
- **A password or key the server can read.** Saved passwords and file keys stay locked with the sync key.
- **A failure that only means "this needs a PC".** A part the device cannot do is a skip with its reason, never a failure.

## How it works for the person

1. On the handheld, in the bootible app: **Use a saved profile**.
2. The app shows a QR code and four characters, for example `7KQ2`, with "Scan this with your phone".
3. The phone opens the link, signs in if it is not signed in, and asks: "The bootible app on an AYN Thor wants to read your saved profiles. Does it show 7KQ2?" with **Yes, allow** and **No**.
4. The app changes by itself to the list of profiles, under "Signed in as <email>".
5. One press on a profile loads it. The app list shows the profile's apps ticked, and a line says how much of the profile this device can do, for example "12 apps and Obtainium. 4 settings need the bootible app on a PC."
6. **Install** runs it. The result lists each part: done, skipped with its reason, or failed with its reason.
7. If they changed any choices, **Save changes** puts them back in the account, and **Save as new** keeps the original as it was.

Next time the app is opened it is still signed in, and the profile list is one press away.

## Design

### Signing in: the link request, reused

The setup page already signs a handheld in this way (`design-web-signin.md`): `POST /api/link`, the phone pages at `/link/<id>`, and `GET /api/link/<id>` to collect. The app uses the same three calls and the same phone pages. Nothing new is added to the account system.

Three changes to the API:

| Change | Why |
|---|---|
| The link routes accept a request with no `Origin` header | They refuse it today (`originAllowed` returns false for none). A browser always sends one, and the allowed-origin rule still applies to it. An app sends none. The rule protects a browser's user from another website; it never stopped a program, which can send any header |
| Start says what is asking: `{"client":"android","device":"AYN Thor"}` | So the phone's approve page names the device, and the account space can list it |
| A second kind of token: a **device token** | See below |

The app draws the QR code itself. It has no QR encoder today, so one small library is added (ZXing's core is the usual choice; the version is checked when it is built).

### What the handheld holds

A **device token**: a random value whose hash is held in D1 against the account, like the profile-reading token, with these differences.

| | Setup page's token | App's device token |
|---|---|---|
| Reads | profiles | profiles; in the second slice, the account's files |
| Writes | nothing | Android profiles: save changes, save as new. Nothing else |
| Lasts | one hour | 30 days from its last use *(my call)* |
| Kept | in the page's memory | in the app's own storage, encrypted with a key in the Android Keystore |
| Ended by | closing the tab | **Sign out** on the device, on the website or in another app, or a factory reset |

The setup page's token is short because a browser may be on a borrowed device. The app is installed on the person's own handheld, and scanning a code each time they open it would be the kind of friction the project exists to remove. What limits it is its reach and the sign-out below: it reads profiles and writes Android profiles, and cannot touch a password, the key material, an account setting, or a profile for another kind of device.

### Signed-in devices

Saving from a handheld is allowed because the person can take a device's access away from anywhere (Gavin, 21 Dec 2026).

- The account space (`/account`, `design-account-space.md`) lists every device signed in: "bootible on AYN Thor, last used <day>", with **Sign out**. It lists the PC apps' sign-ins in the same list.
- The PC app and the handheld app show the same list, each marking its own entry "This device", with **Sign out** on the others. The handheld app can end only its own token from its own screen *(my call)*: a list that lets a read-and-write token sign other devices out would let a lost handheld lock the owner out.
- **Sign out** deletes the token's row. The device's next call is refused and it shows the QR code again.

### From a profile to a run

A saved profile holds the device, and the choices as `ui_json`. For an Android handheld the choices are an `AndroidConfig` (`packages/core/src/android-config.ts`).

- The app reads the Android part of `ui_json` in one place, a new `core/Profile.kt`. It reads what it understands and ignores the rest, as the catalogue reader already does.
- It keeps the profile as it arrived. A save changes only the fields the app drew and sends everything else back untouched, so a choice the handheld app does not know (a new setting, a part only the PC shows) is never lost by saving from the handheld.
- A profile is only as good as that reader. To stop the two drifting, `packages/core` writes one example profile as a fixture; a test in `packages/core` and a test in `android/` both read it and must agree on what it means. This is the pattern the catalogue export already uses (`android-export.test.ts`).
- Profiles for another family (ROG Ally, Steam Deck) are listed, disabled, with "This one is for a ROG Ally." A profile for another Android handheld is offered, with a line saying which device it was made for.
- An app the profile names that this build of the catalogue does not have is listed as skipped: "Not in this version of bootible. Update the app."

### Saving from the handheld

The server keeps profiles as versioned rows and does not merge (`docs/v2/cloud/design.md`); `PUT /api/profiles/<id>` already exists for the PC app.

- `PUT /api/profiles/<id>` learns the device token, for a profile whose device is an Android handheld only. A profile for a ROG Ally or a Steam Deck can hold SSH keys and a Windows account name, and a handheld's token cannot change it.
- A token never receives `secrets_enc`, so it cannot send it back. For a save from a device token the server keeps the stored `secrets_enc` as it is.
- The app sends the version it loaded (`expect_version`). The server replaces the profile only if it is still at that version, in one statement, and sets the next version and the time itself. If it has moved, the server answers 409 with the version it has, and the app says "This profile was changed on another device" and offers **Load the newer one** or **Save as new**.
- A save changes the name and the choices only. The device the profile is for, what it was made from and `secrets_enc` stay as stored, whatever the app sends. A deleted profile is not brought back.
- Without `expect_version` the save adds a profile, for an Android handheld only, and never over an id the account already has.
- The server knows which devices are Android handhelds from a list of its own (`packages/api/src/android-devices.ts`), kept in step with `registry/devices` by a test, because a Worker cannot read the registry when it runs.
- **Save as new** makes a profile with a new id, named by the person from a short list of suggestions ("<name> (AYN Thor)") so nothing is typed.
- Deleting a profile stays on the PC app *(my call)*.

### What a device can do for itself

Read from `packages/core/src/android-plan.ts`, which is what the PC app runs over the cable.

| Part of a profile | On the device | How, or why not |
|---|---|---|
| Apps from GitHub, F-Droid, a maker's site | Yes | The app does this today |
| Play Store apps from the catalogue | Yes | The Play Store list, today |
| Play Store apps of the person's own (`storeApps`) | Yes | Added to the same list |
| Obtainium: the chosen apps and the person's own links | Yes | With "Manage all GitHub and GitLab apps with Obtainium" on and Obtainium chosen, bootible installs Obtainium and leaves the apps it follows for Obtainium to install: installed by bootible first, each needed updating again in Obtainium before Obtainium managed it. The PC step opens an Obtainium link on the device; an app can open the same link. The "already given" stamp is kept in the app's own storage, not in `/sdcard/.bootible` |
| An app the person brings the APK for (EmuDeck, ES-DE) | Yes | First slice: **Choose APK…** opens Android's file picker. Second slice: fetched from the account (see below) |
| Auto-rotate | Yes, with a permission | A standard Android setting. Needs "Modify system settings", which the person allows once on a system screen |
| ES-DE rules for EmuDeck's builds | Yes, with a permission | A file in the ES-DE folder. Needs "All files access", allowed once on a system screen |
| Child-process limit | No | A global setting. Android lets no installed app change it; only the cable can |
| AYN performance mode, fan mode, controller layout | No | AYN's own keys in system settings. Android lets an app write only its standard keys |
| Dual-screen layout in Azahar | No *(not checked)* | The PC step changes Azahar's own files. Android keeps one app out of another's files. Marked no until read on a device |
| Cocoon backgrounds | Yes, with a permission | The PC app keeps the two pictures in the account, and the profile names them. The app fetches them and writes Cocoon's theme folder, which is on shared storage. Needs "All files access", allowed once on a system screen. A profile saved before pictures were kept names none, and stays under **Needs a PC** until it is saved again on the PC |

The "No" rows are shown together under **Needs a PC**, each with its reason and the same wording the PC app uses for the step. The first slice does the plain "Yes" rows; the two "with a permission" rows are the third slice, because each adds a system permission screen and should be tried on a real device first.

### Files kept in the account (second slice)

The account can keep a person's own files, encrypted (`docs/v2/cloud/design-account-files.md`): EmuDeck's and ES-DE's APKs, and the pictures for Cocoon's two screens. Two things stand between the handheld and them:

- Each file's key is locked with the sync key, which only the sync passphrase opens.
- The device token cannot read files.

Both are solved the way saved passwords already are for the setup page (`design-web-signin.md`, "Saved passwords").

1. The app makes a one-time P-256 key pair and puts the public half after the `#` of the QR address (`#k=`), where the server never sees it.
2. After **Yes, allow**, the phone asks **Send your saved files too?** and takes the sync passphrase. It opens each file's key and name, locks them for the handheld's public half, and leaves the bundle with the server, which cannot open it.
3. The app collects the bundle once from `GET /api/link/<id>/secrets`, with the request's secret, and opens it with its private half. It is signed in from **Yes, allow** on; while the phone asks, it says so and offers **Continue without them**, and it stops waiting by itself after ten minutes.
4. The device token gains two reads: `GET /api/files` and `GET /api/files/<id>/chunks/<index>`. The app fetches the chunks and decrypts them with the file's key.

A phone that opens an address with no `#k=` (an older app) is not asked, and nothing is held for it. An account with no kept files is not asked either.

The keys sent are those of every kept file, so they cover the APKs a person added in the bootible app on a PC for apps sold by their makers (EmuDeck, ES-DE), kept as `apk-<app id>`. Under such an app the handheld names the account's file and the run installs it (`core/AccountApks.kt`); a file chosen on the device is used first. With no key on the device the row offers only **Choose APK…**, as before.

The handheld keeps the file keys in its Keystore-encrypted storage, so it does not need the phone again for the same files. A file kept in the account after the handheld signed in has no key on the handheld. The app then says so beside the part that needs it, with **Scan to get your files**, which is the same sign-in again: a new device token and a new bundle, and the old token signed out.

#### Pictures for Cocoon

- The PC app keeps a chosen picture under the id `cocoon-` plus the first 32 hex characters of the picture's SHA-256, so two profiles with different pictures never share an id, and the same picture is kept once.
- The profile names them in `cocoonBackgroundFiles` (`top`, `bottom`), beside the paths in `cocoonBackgrounds`. The paths still mean something only on the PC they were chosen on; the ids mean the same everywhere.
- On a PC where a path is not there, the plan uses the account's copy, as it does for an APK.
- On the handheld the app writes what the PC writes over the cable: the pictures as `main.<ending>` and `external.<ending>` in `/sdcard/Cocoon/themes/bootible-b0071b1e/wallpapers`, `theme.json`, and the marker file. It cannot stop another app, so the result says "Close Cocoon and open it again, then pick the bootible theme".
- Skips, each with its reason and never a failure: Cocoon's folder is not there yet (open Cocoon once), "All files access" is not allowed (with a button to the system screen), no key for a picture (with **Scan to get your files**), the account no longer holds a picture.

*Trade-off:* a picture no profile names any more stays in the account, counted against its 500 MB, until the person removes it. Nothing clears these yet.

### The same app list

The PC app's Android list was regrouped in alpha.11. The handheld app reads the same catalogue export but draws it its own way. To close the gap:

- The export already carries which app sits under which (`android.under`) and which apps the person brings (`android.source.kind` is `byo`). The app draws ES-DE Companion as a tick box under ES-DE, and a "You bring the APK" run inside a group.
- Obtainium's row carries "Manage all GitHub and GitLab apps with Obtainium".
- The words for groups, notes and reasons come from the export, not from strings written a second time in Kotlin.

This part needs no account and can ship on its own.

### One page per thing

Gavin, 23 Dec 2026: page the app like the PC app, one page per thing, so nothing is lost down a long list.

Choosing is a run of pages (`core/Steps.kt`), in this order:

1. **Sign in and saved profiles.**
2. One page for each group of apps, in the catalogue's order, with the emulators after the rest.
3. **Dual screen and Android options**: the dual-screen layouts and Android's child-process limit, worded as in the PC app.
4. **Device settings**: controller style, performance mode, fan mode and auto-rotate, one choice of each. The choices and their names come from the catalogue export (`settings`), so they are the PC app's.
5. **More apps from GitHub or GitLab**: the person's own projects for Obtainium. An address is copied in the browser and added with **Paste a link**; nothing is typed.
6. **Personalise**: the pictures the loaded profile keeps for Cocoon, with **Set backgrounds now**.
7. **Save your choices**: **Save changes** puts what is on the pages in the loaded profile; under **Save as new** each offered name is a button that keeps them as a new profile.

Android lets no installed app change what pages 3 and 4 hold, so both pages say that the settings are kept in the saved profile and set by the bootible app on a PC over the USB cable. They are chosen on the handheld so a profile saved from it carries them. After a run, the settings a loaded profile still needs a PC for are listed from what is on the pages at that moment, not from what the profile held when it was loaded.

Gavin, 23 Dec 2026: let the person change these by hand from the pages. Each setting that has a screen of its own in the device's settings has a button that opens it (`SettingsOpener`, `core/Settings.kt`), with a line saying what to change there:

- **Open Developer options** for the child-process limit. Android 14 has a switch for it; before that it is under Feature flags.
- **Open AYN settings** for the controller style, performance mode and fan mode, on AYN handhelds only. It opens the main screen of AYN's settings app; AYN gives no way to open one setting.
- **Open auto-rotate settings**.

The dual-screen layouts have no screen to open. This app sets them itself, as the next section says. bootible does not read back what the person changed by hand, so a run still lists the settings above as left for a PC.

### Settings are a run's last step

Gavin, 23 Dec 2026: with Obtainium installing the followed apps in its own time, a setting for an app that isn't installed yet was skipped and needed a second run. So the settings this device makes itself (Cocoon's backgrounds) are a step of their own on the finished run, with **Update settings**:

- When a run left apps to Obtainium, nothing is tried. The step says "Check Obtainium has finished installing apps before updating settings." and waits for the button.
- When nothing was left to Obtainium, the settings are made straight after the apps, as before.
- Either way the button stays, so a step that was skipped can be run again once its reason is put right. Each skip says its reason and, where there is one, has the button that fixes it (**Allow file access**, **Scan to get your files**). An error bootible didn't expect is a skip with what went wrong, never a crash or a silent stop.
- A run stopped before its settings were made still offers them.

### What a run leaves is numbered

Gavin, 24 Dec 2026: a finished run left him on "Finish in the Play Store" with **Give Obtainium the list** as a note above the apps. He didn't take it for a step, so Obtainium got no list and its apps were never installed. Android lets bootible do none of what is left by itself, so the finished run says what is left and in what order (`core/Finish.kt`):

1. **Obtainium**: give it the list, then install each app there. Done when every app left for it is on the device; the step counts them ("3 of 25 installed"). With only the person's own projects to hand over, done once the list is given.
2. **Settings**: **Update settings**. Done when each setting was made. A skipped one keeps the step open, with its reason.
3. **Play Store**: the apps to install from their pages. Done when none is left.

- Settings come before the Play Store because they wait on Obtainium's apps only, and a Play Store app the person doesn't own would otherwise hold them back for good.
- A step is there only when the run has it. Two or more are numbered, each with **Done**, **Do this next** or **To do** in words.
- The title says how many steps are left ("2 steps left"), names the one that is left ("Finish in Obtainium", "Update your settings", "Finish in the Play Store"), then says "Finished".
- The step to do next has the screen's main button and the controller's focus, while it is Obtainium or the settings. **Done** and **Back to apps** are ordinary buttons until then. Nothing is locked: any step's button works at any time.

### Dual-screen layouts are set on the device

Gavin, 23 Dec 2026: the setting promised a layout in five emulators and bootible sets one in Azahar only. Two changes:

- The words under **Set up dual-screen layouts** say what happens, emulator by emulator: Azahar is set to show the game on the top screen and the touch screen on the bottom, Azahar RF and WatermelonDS use both screens without being set, and the rest are not set yet. The sentence is built in one place (`dualScreenHelp` in core's `android-config.ts`), shown by the PC app, and carried to this app in the catalogue (`settings.dualScreenHelp`), so the two cannot drift apart. `DUAL_SCREEN_SET` and `DUAL_SCREEN_SELF` are the lists behind it, and `dualScreenSteps` in the PC's plan reads the same lists.
- Azahar's layout is one of the settings of **Update settings** (`core/Azahar.kt`, `platform/Azahar.kt`). It needs the same file access as Cocoon's backgrounds. bootible looks for `config/config.ini` in the folders of the device's storage, up to two folders down, and one folder down on a card: the places the PC app looks. A file is Azahar's when it has a `secondary_display_layout` line, which no other Citra fork writes. Each one whose `layout_option` is not `1` (Single Screen), or whose `secondary_display_layout` is not `4` (Opposite Screen, Azahar's default, which a person may have changed), is rewritten with only those two lines changed, after Azahar is ended in the background so it cannot write the old values back.
- It is skipped with its reason, never failed: Android 10 or older (the PC app can set it), file access not allowed (**Allow file access** is beside it), storage that could not be read, no settings file yet (Azahar not installed or not opened), or a file that could not be written.
- A run has the Settings step when Azahar is ticked and the layouts setting is on, with or without Cocoon pictures. The step is no longer listed as left for a PC.

Not checked on a real device: Azahar was not installed on the Thor when this was built, so where it keeps its file there was not confirmed.

Saving from the pages:

- A save sends the ticked apps, the two pages of settings, Obtainium's setting and the person's own projects. Every other key of the loaded profile is sent back as it arrived (`savedUi` in `core/Profile.kt`): the pictures, the person's own Play Store apps, the APK paths, apps this version of bootible does not have, and anything a newer bootible added.
- The names offered for a new profile are the loaded profile's name with the device's after it, the device's name, and the device's name with the day. A name the account already uses gets a number.
- A new profile is for the loaded profile's device, else for this device when bootible knows it. On a device bootible does not know, with no profile loaded, the page says a new profile can't be kept.
- A device that is not signed in gets **Sign in** on the page in place of the save buttons.
- When the server refuses the token for a save, the app asks for the profile list before it signs the device out: a server from before handhelds could save refuses a save the same way and still answers a read.

- **Back** and **Next** turn the page. On a controller L1 and R1 do the same from wherever the focus is, and B goes back a page.
- **Install** and the count of everything chosen are on every page. A page of apps also counts its own, and its **Recommended** and **Clear** act on that page only.
- A page that is not the account's says which profile is in use.

### Two screens, and one

Gavin, 21 Dec 2026: make full use of both screens, and it must work on a device with one. Gavin, 23 Dec 2026: on two screens the bottom one has the login and saved profiles; it does not list what is already chosen.

- **Every stage is whole on one screen.** A device with one screen gets every control and every fact, on that screen. This is the layout that is designed and tested first.
- **While choosing, the second screen holds the account.** Signing in (the QR code, the four characters, **Cancel**), the saved profiles and where the account is signed in are there, laid out as they are on one screen. The pages then start at the first group of apps. Nothing is shown twice.
- **The second screen is worked by touch.** The controller's focus stays with the pages, so a press never lands on the screen the person is not looking at. B still backs out of what is open there.
- **In a run, the second screen shows the whole list and its progress**, and the first keeps the controls.
- **If the second screen goes away** (a lid, a cable, another app taking it), the account becomes the first page again and the page that was up stays up.

| Stage | Screen with the pages | Second screen | With one screen |
|---|---|---|---|
| Choosing | The pages, **Back**, **Next**, **Install** | Who is signed in, the profile in use, **Use a saved profile** or **Saved profiles** | The account is page 1 |
| Sign in | The pages | The QR code, the four characters, "Waiting for your phone", **Cancel** | The same, in place of the pages |
| Profiles | The pages | The list of profiles, where the account is signed in, **Sign out** | The same, in place of the pages |
| Installing | What is installing now, **Stop** | The whole list and its progress | The whole list, with **Stop** |
| Finished | The Play Store list, **Give Obtainium the list**, **Back to apps** | Each part's result | The results list, then the same buttons |

Which screen is which is decided as before (`core/ScreenRoles.kt`): the pages are where the app was opened, and the other screen is the largest other display that can show one. On the Thor that is usually the top screen for the pages and the bottom for the account.

### Cross-cutting

- **Signed out.** Everything works as today. **Use a saved profile** is the only thing that needs an account.
- **Offline or the API down.** The app says it could not reach bootible and offers the unsigned list. A profile loaded earlier is kept on the device and can be run again.
- **Token ended.** The app shows the QR code again, with "You were signed out of this device."
- **Controller.** The QR view, the profile list and the Needs a PC list follow `DESIGN.md` and `docs/v2/standards/ui-ux-standards.md`, and the controller rules the app already has.
- **Two screens, and one.** See [Two screens, and one](#two-screens-and-one).
- **Staging.** A staging build of the app talks to the staging API and is signed in separately.

## Trust

The two weaknesses of scan-to-sign-in are the ones in `design-web-signin.md`, and the same limits apply: the four characters on both screens, and "Signed in as <email>" on both.

What is new here:

- **A token that lasts and can save.** A lost or sold handheld that was not reset can read the account's profiles, and change or add Android profiles, until it is signed out. Profile choices hold no passwords; they can hold a device name, SSH public keys and a Wi-Fi name. A changed Android profile could add an app or one of the person's own Obtainium links, which would be installed the next time the person ran that profile. **Sign out** on the website or in an app ends it from anywhere, and the profile's "last changed on <device>" line shows where a change came from.
- **File keys on the handheld (second slice).** Whoever can read the app's storage on an unlocked, rooted handheld can read the keys of files the person already owns and has on that handheld.
- **An app can forge any header.** Accepting no `Origin` gives a program nothing it did not already have. What guards the link routes is the secret the asker keeps and the person's approval on the phone.

## Trade-offs

- **The handheld can save, so its token is worth more.** It is limited to Android profiles and ended by **Sign out** from anywhere.
- **No saved passwords from the handheld.** A profile saved there keeps the passwords it had.
- **A second reader of profiles, in Kotlin.** The shared fixture limits the drift; it does not remove it.
- **Some of a profile always needs a PC.** The app says so plainly instead of pretending.

## Alternatives considered

- **The app signs in with a full session, like the PC app.** It could then open the sync key and change saved passwords too. It would also mean typing a sync passphrase on the handheld, and a lost device holding a session that can change the password, the key material and every profile. Not chosen.
- **Run the "needs a PC" settings on the device through Wireless debugging or Shizuku.** The app would pair with the device's own debugging service and get the cable's powers. It works on some devices, needs Developer options turned on by hand, and is fragile across Android versions. Worth its own research; not part of this.
- **Open bootible.dev in the handheld's browser.** The setup page makes no script for Android and a web page cannot install an app.
- **The short code** ("Send to my handheld", `design-web-builder.md`). Needs no account, and is still not built. It would carry choices but not files.

## Decisions

Gavin, 21 Dec 2026:

1. **How long the handheld stays signed in. Decided: 30 days from last use**, ended early by **Sign out** on the device, on the website or in another app.
2. **Saving from the handheld. Decided: allowed.** The proposal was read-only. Gavin: allow edits, "because we can add log out device to the website and apps". The signed-in devices list is therefore part of this design and ships no later than saving does.
3. **Order. Decided as proposed, with saving added:**
   1. The same app list as the PC app. Needs no account.
   2. Sign in, the profile list, load and run, with **Choose APK…** for brought apps; and the signed-in devices list with **Sign out**, on the website and in the apps.
   3. Save changes and Save as new from the handheld.
   4. Files from the account.
   5. Auto-rotate and the ES-DE rules, each behind its permission.
4. **Another Android handheld's profile. Decided: offered**, with a line naming the device it was made for.

## Verified and not

Read in the code on 21 Dec 2026: the link routes and their origin rule (`packages/api/src/link/routes.ts`, `packages/api/src/sightings/worker.ts`), what a saved profile and an `AndroidConfig` hold (`packages/core/src/cloud-sync-run.ts`, `android-config.ts`), each step the PC runs and the command it sends (`android-plan.ts`), the handheld app's screens, installer and permissions (`android/app/src/main/`), and that the handheld app has no account code.

Not verified:

- That a QR code on the Thor's bottom screen (1240 by 1080) scans as easily as one on the top; and how the stages read when the app is opened from the bottom screen.
- The pages and the account on the second screen have been run on emulators only, not on the Thor: that touch reaches the bottom screen while the controller stays with the top, and that L1, R1 and B arrive as the key codes the app listens for.
- That Android refuses an installed app writing AYN's own settings keys on the Thor's firmware. This is Android's documented rule, not something tried on the device.
- How the PC step changes Azahar's screens, and whether an installed app could do the same.
- That Obtainium accepts its link from another app the same way it does from the cable.
- That "All files access" reaches the ES-DE folder on an SD card as well as on built-in storage.
- Which part of `ui_json` holds the Android choices in a profile saved by today's PC app; the fixture settles it.
- How the account space lists the PC apps' sign-ins today, and what it would take to add **Sign out** beside each.
- That Cocoon reads a theme folder this app wrote the same as one the PC wrote over the cable, and that "All files access" lets the app write in `/sdcard/Cocoon` on the Thor. The Kotlin that opens the phone's bundle and a file's chunks is tested against an example locked by `@bootible/core` (`android/app/src/test/fixtures/link-files.json`); the whole path, phone to picture on screen, has not been run on a device.
- How a profile records which device last changed it; the "last changed on" line needs that.
