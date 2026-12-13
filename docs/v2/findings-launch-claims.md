---
description: What the /preview page and the 12 persona gaps say, checked against the code on 12 December 2026, with what would have to ship or be reworded for each line that is not true yet
tags: [bootible, v2, findings, launch, preview, personas]
audience: { human: 70, agent: 30 }
purpose: { findings: 100 }
---

# Launch claims checked against the code

**Question.** Before `/preview` becomes the home page: which of its claims are
true today, and which of the 12 gaps in [personas.md](personas.md) are closed?

**Answer.** Most of the page is true. Nine lines are not, or only partly, and
they come down to four things that are not built: an app that runs on the Deck,
an app that runs on the Thor, wireless pairing for the Thor, and a stick for an
Ally that is already in use. Of the 12 persona gaps, 4 are closed, 7 are partly
closed and 1 is still open (the same missing on-device apps).

**How it was checked.** Read from source on 12 December 2026 (main at 3daec4f
and later). Nothing was run and nothing was fetched, so what is published on
GitHub Releases and what docs.bootible.dev says were not seen. `/preview` is
`getNewSitePage()` in `cloudflare/_worker.js`; line numbers below are in that
file. The page was not changed.

## Lines on /preview that are not true yet

All eight were made true or reworded on 13 December 2026; the TODO's launch
section says how. The table is the check as it stood on 12 December.

| Line | What it says | What is true today | To make it true |
|---|---|---|---|
| 465, 567 | "For Windows, Linux and Android" | Only a Windows app is built and released | A Linux app and an Android app, or say Windows only |
| 520 | Deck: "On the Deck itself: Install bootible…" | No Linux app; the Deck has stick and browser routes only | The Linux app, or remove the line (the browser route already runs on the Deck) |
| 530 | Thor: "On the Thor itself: Install bootible…" | No Android app; the registry says bootible never runs on the Thor | The Android app, or remove the line |
| 567 | "on a PC or on the handheld itself" | On the handheld itself works on the Ally only | Lines 520 and 530, or limit it to the Ally |
| 531 | Thor: "by USB cable or over Wi-Fi" | Cable is built, never run on a real Thor. Wi-Fi only labels a device already connected; there is no pairing step | Wireless pairing in the app and a run on a real Thor, or say cable only |
| 528 | "Thor and Thor Lite" | The Lite is named only in a comment; no model string is read from a real device | A real Thor and a real Lite, or name the Thor alone |
| 510 | Ally: "From a PC, with a USB stick… It erases nothing" | The kit stick is offered with one base only, and the app says to restore the factory image first | The kit stick for every base on a Windows already in use, or say it follows a factory restore |
| 481 | "Everything is a tick box. Nothing goes on that you did not pick." | Windows tuning and the recommended removals start ticked; Steam comes with the recommended base | Say recommended items start ticked and can be unticked |

Two lines could not be judged without the network: "Download bootible" (whether
a release with a file is published) and "The docs list what each device
supports today".

## The 12 persona gaps

| # | Gap | Now | What is left |
|---|---|---|---|
| 1 | Only talks about handhelds | Partly | The command-line help text still says "gaming handhelds"; the app's platform screen says "your handheld". No PC route exists |
| 2 | The ordinary Ally owner has no matching route | Partly | The same as line 510 above |
| 3 | Promised apps that do not exist | Open | The same as lines 465, 520 and 530 above |
| 4 | "Run one script" with no word on how | Partly | The how is given. On the Deck it is still Konsole and a typed Y |
| 5 | The pre-orderer cannot see their route | Partly | Nothing says you can choose now for a device still on its way |
| 6 | Nothing says the account is optional | Closed | |
| 7 | The download makes you choose a platform | Partly | One button now, but it goes to the releases list, not to the right file |
| 8 | Presets from other people | Partly | Named as coming; nothing is built |
| 9 | Network setup is not offered | Closed | For the Ally and Deck it is listed as on the way |
| 10 | Backing up before a wipe | Partly | Named as coming. The two erasing routes, on the page and in the app, do not say to back up first |
| 11 | The stick does not say it erases | Closed | |
| 12 | Offline mode is not mentioned | Closed | Named as coming; the app has only "Continue offline" at launch |

## What this means for launch

- The page is written for a bootible that has Linux and Android apps. Until
  they exist, promoting it as it stands would repeat gap 3.
- Gap 4 on the Deck is the one that touches the project's rule: a script from
  the browser page needs Konsole and a typed letter. A controller press for yes
  is built (see the TODO); a file that opens with a double-click is not.
- Gaps 5 and 10 are one sentence each.
