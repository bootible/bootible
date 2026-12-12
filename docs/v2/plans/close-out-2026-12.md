---
description: The order for closing every open item in docs/v2/TODO.md as of 12 December 2026, sorted by who or what each one waits on
tags: [bootible, v2, plan, close-out]
audience: { human: 60, agent: 40 }
purpose: { plan: 100 }
---

# Close-out plan, 12 December 2026

`docs/v2/TODO.md` had 43 open items on 12 December 2026. This plan sorts them by
what each one waits on, and gives the order for the ones that wait on nothing.
The TODO stays the record: an item is ticked there, with what was checked, when
it is done. This file is deleted when parts A and B are done.

Two rules hold throughout. Nothing goes to production, and no real database is
migrated, without Gavin's go-ahead. A staging deploy needs his go-ahead each
time.

## A. Built now, one pull request each, in this order

Nothing here needs a device, a decision or an account.

1. **Bring the TODO up to date.** The media plan and macOS parts B1 and B2 are
   merged; the lines still say they wait. Delete plans that are built.
2. **The stick's README says to eject on the Deck.** A stick pulled or swapped
   while the Deck sleeps comes back unreadable.
3. **Verify fails a plugin Steam could not load.** Read the newest "Error
   loading plugin" line per plugin from Steam's `cef_log.txt`, the way the
   check already reads a plugin's own crash log. A plugin that loaded later
   than its last error passes. A log that cannot be read is a skip with a
   reason, never a failure.
4. **The maker download pages are checked between device runs.** A scheduled
   CI job asks each of the three maker pages for its download and fails when
   one names none.
5. **Apollo beside Sunshine, Artemis beside Moonlight.** First find out where
   each is published for Windows and SteamOS and how it installs. Then one
   choice of host and one of client per device, where a build exists.
6. **The browser page keeps choices across a reload.** Passwords are never
   kept. See decision 1.
7. **The Deck wallpaper for a script made on the browser page.** See decision 2.
8. **"Send to my handheld" short code** (slice two of `design-web-builder.md`),
   with a rate limit and no logging of codes. Built and tested here; staging
   deploy on Gavin's go-ahead.
9. **Saved passwords unlocked on the phone** (slice two of
   `design-web-signin.md`). Built and tested here; staging deploy on Gavin's
   go-ahead.
10. **The 12 persona gaps** in `personas.md`, checked against the site and app;
    what is still wrong is fixed or listed.
11. **Every claim on `/preview`** checked against what shipped; a list of the
    lines that are not true yet. The page is not changed until launch.
12. **Performance and fan modes on the Thor:** read OdinTools' source and write
    down how the modes are set. No device needed.

After each merge that changes the app or the device scripts, both exes are
rebuilt, checked and copied to Downloads.

## B. Seen on the clean reimage (Gavin, with the devices)

No code. Each is one look during or after the reimage.

**Ally**
- The first window with A pressed, and the Windows permission prompt.
- The removals taking apps off; Razer's installer finished by hand.
- The Ally announcing itself to the app on port 24474.
- The sign-in install notice, in a game or the full-screen Xbox experience.
- A and B answering a yes or no question with Armoury Crate in desktop mode.
- A real Windows download kept and used for a second write, and its speed.

**Deck**
- Decky and Tailscale installed from nothing; the name and fixed address.
- The sudo password and Sunshine password questions; A not reaching the sudo
  question.
- A fresh Proton-GE download.
- Both plugin pins (Emuchievements, Game Theme Music) installed by setup.
- The EmuDeck, Waydroid and StickDeck launchers run by hand.

**App**
- The **Fit the Steam keyboard** switch on the Deck's options screen.
- NVDA at the five places `test/sr/README.md` lists.

## C. Waits on something outside this plan

| Item | Waits on |
|---|---|
| macOS sticks on a real Mac (B1, B2) | A Mac, a spare stick, the Ally |
| macOS signing and notarisation (C) | Gavin's Apple Developer ID and App Store Connect key |
| Linux app, controller navigation, auto-update | Planned in the main chat, after macOS |
| `RESEND_API_KEY` on production | Gavin sets it |
| Production migrate and deploy, promote `/preview` | The go-live gate: macOS and Linux done |
| Passkeys | Written as the last build step before launch |
| Narrator listen-through | Launch |
| Signing certificate renewal | Only if launch nears 16 April 2027 |
| AYN Thor capture, device check, pairing, Verify | The device |
| Remove the two plugin pins | The Decky store publishing newer builds |
| Dolphin and 8BitDo under a separate administrator account | No handheld set up that way to test on |
| The keyboard fit and X11 scaling | A known cost, written down; no fix planned |

## Decisions

Each has a default that is built unless Gavin says otherwise.

1. **What a reload of the browser page returns to.** Default: the same step,
   with every choice as it was and the password boxes empty, kept in that
   browser tab only (it goes when the tab closes). Why: nothing is left on a
   shared computer, and a slip of the finger on a handheld loses nothing.
2. **Where a browser-made script gets the wallpaper.** Default: the image is
   saved with the profile, and the script downloads it when the Deck is signed
   in; with no sign-in the script says the wallpaper was skipped and why. Why:
   a file picker on the Deck means finding a file with the on-screen keyboard,
   which is what bootible exists to avoid.
