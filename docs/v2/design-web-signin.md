---
description: Design for signing in to bootible.dev on a handheld by scanning a QR code with a phone, then downloading the setup script for a saved profile with one press
tags: [bootible, v2, design, site, web-builder, accounts, sign-in, qr, profiles, api]
audience: { human: 50, agent: 50 }
purpose: { design: 90, plan: 10 }
---

# Saved profiles on the web: sign in with your phone

*Status: DRAFT, 7 Dec 2026. All four decisions were made by Gavin on 7 Dec 2026; the design as a whole awaits his approval. Nothing is built. The decisions are listed under [Decisions needed](#decisions-needed).*

## Intent

A person builds a profile in the bootible app on their PC and saves it to their account. Later, holding the handheld, they open bootible.dev, sign in without typing, pick that profile and download its setup script.

Today this does not exist. The app saves profiles to the account, but the app only runs on Windows, and the setup page at `bootible.dev/setup` has no accounts and no profiles. A Steam Deck owner cannot reach a saved profile from the Deck at all.

## Goals

- On the handheld, signing in needs no typing: the page shows a QR code, the phone scans it, the person signs in and approves on the phone.
- The phone offers every way in that the app offers, from the same account system: email and password (with the authenticator code if the account has one), Google, GitHub, Discord and Twitch.
- The handheld then lists the account's saved profiles for a ROG Ally or Steam Deck. One press on a profile gives its script.
- The script is the same one the setup page makes today from the same choices.

## Non-goals

- Saving or editing profiles on the web. The app stays the place profiles are made.
- Android profiles. The setup page makes no script for Android; they are listed, disabled, with a line pointing to the app.
- Replacing the short code ("Send to my handheld" in [`design-web-builder.md`](design-web-builder.md)). That is for people with no account and is still not built.
- Passkeys. The account system does not have them yet (`packages/api/src/auth.ts` notes them as a follow-up). They would suit the phone sign-in, and are proposed as their own change, not part of this one. *(Proposed; Gavin has not answered.)*
- A bootible app for the Deck. That is the platform roadmap, not this.

## Anti-goals

- **Typing on the handheld to sign in.** No email, password, code or address typed there.
- **A full account session on the handheld.** What the handheld receives can read profiles and do nothing else.
- **A password that the server can read.** Saved passwords stay locked with the sync key, as they are today.
- **A sign-in that only works with GitHub, or needs a repository.** That was v1 and is retired.

## How it works for the person

1. On the handheld: `bootible.dev/setup`, then **Use a saved profile**.
2. The page shows a QR code and four characters, for example `7KQ2`, with the line "Scan this with your phone".
3. The phone's camera opens the link. If the phone is not signed in to bootible, it shows the sign-in page: the four provider buttons, and email and password.
4. The phone then asks: "A device wants to read your saved profiles. Does it show 7KQ2?" with **Yes, allow** and **No**.
5. The handheld's page changes by itself to the list of profiles.
6. One press on a profile opens the setup page's last step with that profile's choices loaded, and **Download your script** is the main button.

The QR code lasts 10 minutes and works once *(my call)*. If it runs out, the page offers a new one with one press.

## Design

### The link request

Three small additions to the API worker (`packages/api`), using its existing KV namespace.

| Step | Who | Call | Result |
|---|---|---|---|
| Start | handheld | `POST /api/link` | a request id for the QR code, the four characters to show, and a secret the handheld keeps to itself |
| Approve | phone, signed in | `POST /api/link/<id>/approve` | the request is tied to the signed-in account |
| Collect | handheld | `GET /api/link/<id>` with its secret | waiting, refused, expired, or a profile-reading token |

The handheld asks every few seconds until the answer changes. The request id travels in the QR code; the secret never leaves the handheld, so a person who photographs the QR code cannot collect the token.

### What the handheld gets

Not a bootible session. It gets a **profile-reading token**: a random value held in KV against the account id, accepted by `GET /api/profiles` and `GET /api/profiles/<id>` only. It cannot change or delete a profile, read or change the sync key material, change the password or delete the account. It ends after one hour *(my call)* and is kept in the page's memory, so closing the tab ends it sooner.

This is deliberately narrower than what the app holds. The handheld's browser may be a shared or borrowed device.

### The phone pages

Served by the API worker at `api.bootible.dev`, beside the pages it already serves for password reset and email verification, so the sign-in cookie and the provider callbacks stay on one origin. The QR code points at a `bootible.dev` address that forwards there *(my call: a bootible.dev address reads as more trustworthy in a camera preview)*.

- **Sign in.** Email and password, the authenticator code when the account has one, and Google, GitHub, Discord and Twitch. All are the API's existing better-auth setup; nothing new is added to the account system. A provider only appears if its client id and secret are set for that environment, which is how the API already behaves.
- **Approve.** Shows the four characters and what is being allowed, in one sentence.
- **Done.** "You can put your phone down."

A new person can make an account on the phone, but will see "No saved profiles yet. Save one from the bootible app on your PC."

### From a profile to a script

A saved profile holds the device, the base and the app's choices (`ui_json`), plus locked passwords (`secrets_enc`). The setup page runs the app's own choosing screens, so the choices load into them the same way a profile loads in the app, and the script is made in the browser by the same generator.

Parts of a profile the setup page cannot act on (install media, Windows edition, the first Windows account, Wi-Fi at install time, wallpaper) are left out, and the summary says which.

### Saved passwords

A profile can hold a Sunshine password and others. They are locked with the sync key, which is opened by the sync passphrase. The server cannot read them. On the handheld there are two honest choices:

- **A. Leave them out (first slice).** The script asks for each password when it runs, as scripts from the setup page already do. One password typed on the handheld.
- **B. Unlock on the phone (second slice).** The handheld makes a one-time key pair and puts the public half in the QR code. The phone asks for the sync passphrase, opens the saved passwords, locks them again for the handheld's one-time key, and passes them through the API. The server still cannot read them, and nothing is typed on the handheld.

B is the one that meets the project's rule. It is also the larger piece: the phone page has to run the same Argon2id and AES-GCM steps the app runs.

### Changes outside the new endpoints

- The API reflects any origin today. The link endpoints and the profile reads with a profile-reading token allow the `bootible.dev` origins only.
- `GET /api/profiles` learns the second kind of credential. Every other route keeps requiring a real session.
- The setup page gains the **Use a saved profile** entry, the QR view and the profile list. `DESIGN.md` and `docs/v2/standards/ui-ux-standards.md` apply.
- Rate limits on Start and Collect.

## Trust

**Someone shows a person a QR code that is theirs, not the person's.** The person scans it, signs in and approves, and the attacker's browser gets the profile-reading token. This is the known weakness of every scan-to-sign-in design. What limits it here:

- The approve page shows the four characters and asks if the device shows the same. An attacker's QR code printed on a poster has no device beside it.
- The token reads profiles and nothing else, for an hour.
- Profile choices hold no passwords. They can hold a device name, a fixed network address, SSH public keys and a Sunshine user name. That is what would be exposed.
- With choice B, passwords would be at stake too, so B adds a second, plainer confirmation before the phone sends them.

**The script.** Unchanged from the setup page: built in the browser from the choices, by code served from bootible.dev, not signed.

## Decisions needed

1. **The project rule. Decided: allowed** (Gavin, 7 Dec 2026). `CLAUDE.md` says: "Do not bring back the private-repo setup, the GitHub device-code sign-in or the log push." That rule is aimed at the v1 flow. A scan-and-approve sign-in to a bootible account, with nothing typed and no repository, is allowed. The change that builds this also adds one sentence to `CLAUDE.md` saying so.
2. **Saved passwords. Decided: A** (Gavin, 7 Dec 2026). The first slice leaves saved passwords out and the script asks for them. B stays in this design as the second slice.
3. **The handheld's reach. Decided: profile-reading only, one hour** (Gavin, 7 Dec 2026).
4. **Order against the short code. Decided: both are built, phone sign-in first** (Gavin, 7 Dec 2026). Both answer "get my choices onto the handheld". This one needs an account and the app; the short code needs neither. This goes first because the Deck has no other route to a saved profile.

## Release order

1. Link request, phone pages, profile list, download without passwords (A).
2. Unlock on the phone (B).

## Verified and not

Read in the code on 7 Dec 2026: the account system and its five ways in (`packages/api/src/auth.ts`), the profile and key routes and the any-origin rule (`packages/api/src/index.ts`), what a synced profile holds (`packages/core/src/cloud-sync-run.ts`, `docs/v2/cloud/design.md`), and that the setup page hides profiles today (`design-web-builder.md`).

Not verified:

- That a profile's `ui_json` loads into the setup page's screens with no conversion. The page reuses the app's screens, but its state has only ever been filled by hand.
- Which providers have their client id and secret set in production. The code wires each one only when they are.
- Whether the installed better-auth has a device-authorization plugin that could replace the three endpoints. To check before planning; the design does not depend on it.
- How the Steam Deck's and the Ally's own browsers behave on a page that asks the API every few seconds while the screen dims.
