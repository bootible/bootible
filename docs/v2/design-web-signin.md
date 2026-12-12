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
- Passkeys. The account system does not have them yet (`packages/api/src/auth.ts` notes them as a follow-up). They would suit the phone sign-in, and are their own change, not part of this one. *(Gavin, 7 Dec 2026: passkeys are the last thing built before bootible goes live. Built for the phone pages on 13 Dec 2026; see [Passkeys on the phone pages](#passkeys-on-the-phone-pages).)*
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

1. Link request, phone pages, profile list, download without passwords (A). Built 7 Dec 2026.
2. Unlock on the phone (B). Built 12 Dec 2026; see "Second slice" under As built.

## As built

First slice, 7 Dec 2026. Its build plan was deleted once it was built and checked.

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

### Second slice: saved passwords unlocked on the phone

Built 12 Dec 2026 on Gavin's three choices: the Sunshine password rides inside the downloaded script and the script takes it out of its own file once it has used it; every profile's Sunshine password is sent in one bundle; the phone takes the sync passphrase only, not the recovery code. Not yet run against a deployed API or on a real phone and handheld.

| Part | Where |
|---|---|
| Sealing for a one-time key: ECDH P-256, HKDF-SHA-256 (salt: the request id; info `bootible-link-secrets-v1`), AES-256-GCM | `packages/core/src/link-secrets.ts` |
| Table `link_secret` | `packages/api/migrations/0006_link_secrets.sql` |
| `POST /api/link/<id>/secrets` (the phone, signed in, same origin), `GET /api/link/<id>/secrets` (the handheld, header `X-Link-Secret`) | `packages/api/src/link/routes.ts`, `db.ts` |
| The phone's second step, **Send your saved passwords too?** | `packages/api/src/link/pages.ts`, `packages/api/src/link/unlock/` |
| The phone's script, built from `unlock/` and committed; served at `GET /link/unlock.js` | `packages/api/scripts/build-unlock.mjs`, `packages/api/src/link/unlock.bundle.ts` |
| Handheld: the key, the QR address, collecting | `packages/app/src/renderer/src/web/link.ts` |
| Handheld: the line on the list, the note on the last step, the password for the script | `packages/app/src/renderer/src/web/saved.ts`, `saved-password.ts`, `download.ts` |
| The scripts: set the carried password, then take it out of the file | `packages/core/src/carried-password.ts`, `deck-provision.ts`, `strip.ts`, `web-setup.ts` |

How it goes:

1. The handheld makes a key pair for each request. The private half cannot be exported and never leaves the page's memory. The public half goes after the `#` of the QR address (`bootible.dev/l/<id>#k=<key>`). A browser does not send that part, so neither bootible.dev nor the API sees it. The sign-in page keeps it in the tab (`sessionStorage`, `bootible-link-key:<id>`) while a provider's sign-in takes the page away, and the approve page takes it back out.
2. After **Yes, allow**, the phone reads the account's key material. With none, or with no key in the address, it tells the API nothing is coming and shows the usual last line. Otherwise it asks **Send your saved passwords too?**, with **Sync passphrase**, **Send passwords** and **Not now**.
3. The passphrase opens the sync key on the phone (Argon2id, as in the app). Each live profile's `sunshinePass` is opened and all of them are locked again for the handheld's key, as one bundle of at most 16,384 characters. The passphrase, the sync key and the opened passwords stay in the phone's page.
4. The API keeps the bundle for at most 10 minutes from the approval and hands it over once. It cannot open it.
5. The handheld asks for the bundle every 3 seconds from the moment the list shows, and goes on asking after a profile is picked, because the phone takes longer over a passphrase than a person takes to press a card. When it opens, the list says "Your saved passwords arrived. The script won't ask for them." and the last step's note changes to "Your saved Sunshine password is included. The script won't ask for it."
6. The password is held in the link client's memory, beside the token, and goes when the token does. It is never in the page's choices, so it is not in what the page keeps for a reload or sends for a short code.
7. The script holds it on one line, as base64. Straight after setting it, the Steam Deck script rewrites that line in its own file to hold nothing. On Windows there are two copies: the first window empties the line in the downloaded `.cmd` once Windows has let the second window start, and the second window empties it in the temp copy it is running from once the password is set. Each says "Removed the Sunshine password from this script." or, if it could not, "Couldn't remove the Sunshine password from this script. Delete the file when you're done." A script run a second time finds the line empty and asks.

Different from the build plan:

- `link_secret` is made when the phone allows the request, and holds the account and the hash of the request's secret. The handheld's collect deletes the request row, so by the time the phone sends there is nothing else to check against.
- The phone can say "nothing is coming" (`{"none":true}`), so the handheld stops asking at once on **Not now**, no sync key, or no saved passwords.
- The password does not go into the profile's `secrets` on the handheld. It is kept apart and asked for when the script is made.
- A password typed on the page is still never carried. Only one that came through the phone is.
- The plan's 30-second limit on opening the key was not built: the work cannot be stopped part-way from the page. A phone that runs out of memory gets "This phone couldn't open your passwords, so your handheld's script will ask for them."
- The plan line reads "Sunshine sign-in, with your saved password".

Before the API is deployed anywhere, migration `0006` has to be on that environment's database.

### Passkeys on the phone pages

Built 13 Dec 2026. Gavin decided that day that a passkey belongs to `bootible.dev`, and that the phone page comes before passkeys inside the apps. Not yet deployed anywhere, and not tried on a real phone.

A passkey is tied for good to the name it was made under. Changing that name later strands every passkey made so far, so the name is a setting with a warning beside it, not something worked out per request.

| Part | Where |
|---|---|
| The plugin (`@better-auth/passkey`, held at the account system's version) and its settings | `packages/api/src/auth.ts` |
| The name passkeys belong to, `PASSKEY_RP_ID`: `bootible.dev` in production, `staging.bootible.dev` on staging | `packages/api/wrangler.jsonc`, `packages/api/src/env.ts` |
| Table `passkey` | `packages/api/migrations/0007_passkey.sql` |
| **Use a passkey** on the sign-in page; **Add a passkey** on the approve page | `packages/api/src/link/pages.ts` |
| Whether the approve page adds one itself or links to the passkeys page | `packages/api/src/index.ts` (`PASSKEY_OFFER_MS`) |
| The passkeys page, `GET /passkeys`: the account's passkeys, **Add a passkey**, **Remove** | `packages/api/src/link/pages.ts`, `packages/api/src/index.ts`, `packages/api/src/db.ts` |

How it goes:

1. A person signs in on the phone the usual way and allows the device. Under the last line the page then asks **Skip the password next time?** with **Add a passkey**. The phone asks for its fingerprint, face or screen lock and the passkey is saved to the account.
2. Next time, the sign-in page's first button is **Use a passkey**. The phone asks the same way and the approve page opens. No email, password or authenticator code is typed.

What limits it:

- The server takes a passkey only from its own pages (`origin` is the API's own address), so another page under `bootible.dev` cannot use one.
- Adding one needs a sign-in under a day old; that is the plugin's rule. Past 23 hours the approve page's **Add a passkey** is a link to the passkeys page, which asks the person to **Sign in again** first. Gavin's first run on staging, 13 Dec 2026, showed why: his phone was still signed in from an earlier day, and the first build left the offer out altogether.
- Staging has its own name. A passkey made while testing is never offered on production, where it would fail.
- A passkey sign-in does not ask for the authenticator code. The phone has already asked for its fingerprint, face or screen lock.
- The buttons use the browser's own helpers (`PublicKeyCredential.parseRequestOptionsFromJSON` and `parseCreationOptionsFromJSON`, and `toJSON()` on the result). A phone whose browser lacks them is not shown the buttons. Which phone browsers have them was not checked against a list.
- The offer is not shown to a person who just signed in with a passkey, or after **No**.

The passkeys page (`/passkeys` on the API's address) lists the account's passkeys with the day each was added and whether the phone's maker keeps it on the person's other devices. **Remove** asks once more on the row before anything goes. Signed out, the address shows the sign-in page and comes back. Nothing in the app or on bootible.dev links to it yet; the approve page does, for an old sign-in.

Run on staging by Gavin, 13 Dec 2026: scan, sign in with email, password and authenticator code, allow, add a passkey. Signing in with it, and the passkeys page, were not run on a phone.

Not built: passkeys inside the Windows, Mac and Android apps, a name for each passkey, and a link to the passkeys page from the app.

Before the API is deployed anywhere, migration `0007` has to be on that environment's database.

## Verified and not

Read in the code on 7 Dec 2026: the account system and its five ways in (`packages/api/src/auth.ts`), the profile and key routes and the any-origin rule (`packages/api/src/index.ts`), what a synced profile holds (`packages/core/src/cloud-sync-run.ts`, `docs/v2/cloud/design.md`), and that the setup page hides profiles today (`design-web-builder.md`).

Not verified:

- That the social buttons return to the approve page after the provider.
- Pressing No on the phone, a code running out, an account with an authenticator code, and the same code on a second phone, on real devices.
- Which providers have their client id and secret set in production. The code wires each one only when they are.
- How the Steam Deck's and the Ally's own browsers behave on a page that asks the API every few seconds while the screen dims.

Run on 7 Dec 2026 against staging: scan, sign in with email and password, approve, pick a profile and download its script, on a PC with a phone, in the Steam Deck's browser and in a ROG Ally's browser. The site sends `/l/<id>` to its worker on a preview and on bootible.dev.

Merged to `main` on 7 Dec 2026 without the production API: bootible.dev does not go live until the macOS and Linux apps are done, so on bootible.dev the button answers with an error until the production database is migrated and the API deployed.
