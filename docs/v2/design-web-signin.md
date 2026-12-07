---
description: Design for signing in to bootible.dev on a handheld by scanning a QR code with a phone, then downloading the setup script for a saved profile with one press
tags: [bootible, v2, design, site, web-builder, accounts, sign-in, qr, profiles, api]
audience: { human: 50, agent: 50 }
purpose: { design: 90, plan: 10 }
---

# Saved profiles on the web: sign in with your phone

*Status: APPROVED by Gavin and built, 7 Dec 2026 (first slice: phone sign-in, profile list, script without saved passwords). Not yet run on staging or on a real device; see [As built](#as-built). The decisions are listed under [Decisions needed](#decisions-needed).*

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
- Passkeys. The account system does not have them yet (`packages/api/src/auth.ts` notes them as a follow-up). They would suit the phone sign-in, and are their own change, not part of this one. *(Gavin, 7 Dec 2026: passkeys are the last thing built before bootible goes live.)*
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

Three small additions to the API worker (`packages/api`), stored in its D1 database. KV was the first choice and was dropped: it does not promise that a read straight after a write sees the write, and the handheld asks straight after the phone approves.

| Step | Who | Call | Result |
|---|---|---|---|
| Start | handheld | `POST /api/link` | a request id for the QR code, the four characters to show, and a secret the handheld keeps to itself |
| Decide | phone, signed in | `POST /api/link/<id>/decide` | allowed: the request is tied to the signed-in account. Refused: the handheld is told no |
| Collect | handheld | `GET /api/link/<id>` with its secret | waiting, refused, expired, or a profile-reading token |

The handheld asks every few seconds until the answer changes. The request id travels in the QR code; the secret never leaves the handheld, so a person who photographs the QR code cannot collect the token.

### What the handheld gets

Not a bootible session. It gets a **profile-reading token**: a random value whose hash is held in D1 against the account id, accepted by `GET /api/profiles` and `GET /api/profiles/<id>` only. It cannot change or delete a profile, read or change the sync key material, change the password or delete the account. It ends after one hour *(my call)* and is kept in the page's memory, so closing the tab ends it sooner.

This is deliberately narrower than what the app holds. The handheld's browser may be a shared or borrowed device.

### The phone pages

Served by the API worker at `api.bootible.dev`, beside the pages it already serves for password reset and email verification, so the sign-in cookie and the provider callbacks stay on one origin. The QR code points at a `bootible.dev` address that forwards there *(my call: a bootible.dev address reads as more trustworthy in a camera preview)*.

- **Sign in.** Email and password, the authenticator code when the account has one, and Google, GitHub, Discord and Twitch. All are the API's existing better-auth setup; nothing new is added to the account system. A provider only appears if its client id and secret are set for that environment, which is how the API already behaves.
- **Approve.** Shows the four characters and what is being allowed, in one sentence.
- **Done.** "You can put your phone down."

The phone page has no sign-up form. A new account has no profiles, so making one there leads nowhere. The sign-in page says "No account yet? Make one in the bootible app on your PC." A provider button still makes an account for a person who has none, as it does in the app; that is allowed (Gavin, 7 Dec 2026), and the handheld then shows an empty list.

An account with an authenticator app is asked for its 6-digit code. "Use a backup code" under the box takes one of the codes saved when two-factor was set up, for a person who has lost their authenticator (added 7 Dec 2026).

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
- Profile choices hold no passwords. They can hold a device name, a fixed network address, SSH public keys, a Sunshine user name, the Wi-Fi name, the Windows account name and wallpaper paths. That is what would be exposed.
- With choice B, passwords would be at stake too, so B adds a second, plainer confirmation before the phone sends them.

**Someone approves a person's QR code with their own account.** The QR code is seen by someone else (a stream, a screen share, a person behind them), who scans it, signs in to their own bootible account and allows it first. The person's handheld then lists the other account's profiles, and a script made from one could turn SSH on with the other person's key. So the handheld's list and the phone's approve page both say "Signed in as <email>", and a person can see the account is not theirs before pressing a profile (Gavin, 7 Dec 2026).

**The script.** Unchanged from the setup page: built in the browser from the choices, by code served from bootible.dev, not signed.

## Decisions needed

1. **The project rule. Decided: allowed** (Gavin, 7 Dec 2026). `CLAUDE.md` says: "Do not bring back the private-repo setup, the GitHub device-code sign-in or the log push." That rule is aimed at the v1 flow. A scan-and-approve sign-in to a bootible account, with nothing typed and no repository, is allowed. The change that builds this also adds one sentence to `CLAUDE.md` saying so.
2. **Saved passwords. Decided: A** (Gavin, 7 Dec 2026). The first slice leaves saved passwords out and the script asks for them. B stays in this design as the second slice.
3. **The handheld's reach. Decided: profile-reading only, one hour** (Gavin, 7 Dec 2026).
4. **Order against the short code. Decided: both are built, phone sign-in first** (Gavin, 7 Dec 2026). Both answer "get my choices onto the handheld". This one needs an account and the app; the short code needs neither. This goes first because the Deck has no other route to a saved profile.

## Release order

1. Link request, phone pages, profile list, download without passwords (A).
2. Unlock on the phone (B).

## As built

First slice, 7 Dec 2026. Plan: [`plans/web-signin-profiles.md`](plans/web-signin-profiles.md).

| Part | Where |
|---|---|
| Tables `link_request`, `link_token` | `packages/api/migrations/0005_link.sql` |
| Store: start, decide, collect, token lookup | `packages/api/src/link/db.ts` |
| `POST /api/link`, `GET /api/link/<id>` (header `X-Link-Secret`), `POST /api/link/<id>/decide` | `packages/api/src/link/routes.ts` |
| Token reads of `GET /api/profiles` and `GET /api/profiles/<id>` (`Authorization: Link <token>`) | `packages/api/src/link/reader.ts`, `packages/api/src/index.ts` |
| Phone pages at `GET /link/<id>` | `packages/api/src/link/pages.ts` |
| QR address `bootible.dev/l/<id>`, forwarded to the API | `cloudflare/_worker.js` |
| Handheld: link client, profile loading, the view | `packages/app/src/renderer/src/web/link.ts`, `saved-profiles.ts`, `saved.ts` |

Different from the design above:

- A deleted profile is not listed. A profile the setup page cannot make a script for (Android) is listed, disabled, with "Set this one up from the bootible app."
- The handheld gives up on a request after 10 seconds and on the GitHub key lookup after 5.
- Starts are limited per address and collects per request, 30 a minute each.
- A token read never returns `secrets_enc`.

## Verified and not

Read in the code on 7 Dec 2026: the account system and its five ways in (`packages/api/src/auth.ts`), the profile and key routes and the any-origin rule (`packages/api/src/index.ts`), what a synced profile holds (`packages/core/src/cloud-sync-run.ts`, `docs/v2/cloud/design.md`), and that the setup page hides profiles today (`design-web-builder.md`).

Not verified:

- That the social buttons return to the approve page after the provider.
- Pressing No on the phone, a code running out, an account with an authenticator code, and the same code on a second phone, on real devices.
- Which providers have their client id and secret set in production. The code wires each one only when they are.
- How the Steam Deck's and the Ally's own browsers behave on a page that asks the API every few seconds while the screen dims.

Run on 7 Dec 2026 against staging: scan, sign in with email and password, approve, pick a profile and download its script, on a PC with a phone, in the Steam Deck's browser and in a ROG Ally's browser. The site sends `/l/<id>` to its worker on a preview and on bootible.dev.

Merged to `main` on 7 Dec 2026 without the production API: bootible.dev does not go live until the macOS and Linux apps are done, so on bootible.dev the button answers with an error until the production database is migrated and the API deployed.
