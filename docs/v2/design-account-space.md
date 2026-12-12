# Design: the account space

Status: approved by Gavin, 13 Dec 2026 ("Yes, build it"). Step 1 of the build order is built; the rest is not. See "What is built" at the end.

## Why

A person with a bootible account can do very little to it. The app's account menu turns two-factor sign-in on and off, sets and changes the sync passphrase, and signs out. The phone-style page at `/passkeys` lists, adds and removes passkeys. Nothing else exists: no way to change a password without the "forgot password" email, change an email address, get new backup codes, see where the account is signed in, or delete the account from a screen.

Gavin, 13 Dec 2026: "we really need to build out a proper account space where you manage passkeys, password changes, email change, 2FA, sync passphrases etc". Asked whether it belongs on the web or in the app: "both".

## What it is

One account space, in two places, with the same sections and the same words:

- **On the web**, laid out for a desktop and folding down to a phone.
- **In the app**, as a screen opened from the account menu.

It replaces the `/passkeys` page, which becomes one section of it.

## Sections

| Section | What a person can do | State today |
|---|---|---|
| Email and password | Change the email address. Change the password. Set a password on an account that only has Google, GitHub, Discord or Twitch. | Not built. The account system has the calls; changing email is switched off in `packages/api/src/auth.ts`. |
| Two-factor sign-in | Turn it on or off. Get a new set of backup codes. | On and off are in the app. New backup codes are not built; the call exists (`two-factor/generate-backup-codes`). |
| Passkeys | See them, add one, remove one, name one. | See, add and remove are on `/passkeys`. Naming is not built; the call exists (`passkey/update-passkey`). |
| Sync passphrase | Change it. Get a new recovery code. | Changing is in the app. A new recovery code is not built anywhere. |
| Where you're signed in | See each sign-in. End one. End all the others. | Not built. The calls exist (`list-sessions`, `revoke-session`, `revoke-other-sessions`). |
| Other ways to sign in | See which of Google, GitHub, Discord and Twitch are linked. Link one. Unlink one. | Not built. `list-accounts` and `link-social` exist; the unlink call is to be confirmed in the installed version before this section is built. |
| Delete account | Delete the account and everything bootible holds for it. | The API's `DELETE /api/account` removes the profiles and the wrapped keys only. It leaves the sign-in record, its passkeys and its sign-ins behind. No screen calls it. This is a gap to close, not only a screen to add. |

## Rules that hold in every section

1. **A change that could lock the person out, or let someone else in, asks for proof first.** Changing the email or password, turning two-factor off, new backup codes, removing a passkey and deleting the account each ask for the current password. An account with no password signs in again instead, as the passkeys page does today.
2. **Never remove the last way in.** The space refuses to remove the only passkey, or unlink the only provider, on an account that has no password and no other way to sign in. It says what to add first.
3. **Changing the password ends every other sign-in.** The one in hand stays.
4. **Changing the email takes effect only after the new address is confirmed** from a link sent to it. The old address is told.
5. **The sync passphrase never leaves the device it is typed on.** The web section does the key work in the browser, the way the phone's saved-passwords step does now. The server only ever stores the wrapped key.
6. **Codes shown once say so**, and the space does not move on until the person says they have saved them: backup codes and the recovery code.
7. **Deleting the account asks twice** and names what goes: saved setups, saved passwords, passkeys and the account itself.

## Where each one lives

### Web

Served by the API worker at `/account`, on the same address the sign-in cookie belongs to. `bootible.dev/account` forwards to it, the way `bootible.dev/l/<id>` forwards to `/link/<id>` now.

Why not a page on bootible.dev itself: the sign-in cookie belongs to the API's address, and a page on another address would need the cookie sent across sites, which browsers increasingly block. On staging the pages site is on a different domain altogether, so it could not be tested there at all. Passkeys also only work from the API's own pages (`packages/api/src/auth.ts`).

Signed out, `/account` is the sign-in page and comes back, as `/passkeys` does. `/passkeys` forwards to the passkeys section.

### App

A screen opened from the account menu, replacing the menu's separate two-factor and sync items with one **Account** item. It talks to the account through the app's main process, as the menu does today, so it needs new calls there for each section the app does not have yet.

Passkeys in the app wait for the native passkey work (Windows, Android, Mac after Apple signing). Until then the app's passkeys section opens the web one in the browser.

### One set of screens, not two

The sections are written once, against a small interface ("list my sign-ins", "change my password"), and each place supplies its own way to reach the account: the app through its main process and stored token, the web through same-address calls with the cookie. The web build of the app already shares screens this way (`packages/app/vite.web.config.ts`), and the API already serves a built script (`packages/api/scripts/build-unlock.mjs`).

Looks follow `DESIGN.md`; behaviour follows `docs/v2/standards/ui-ux-standards.md`. Every control works by controller in the app, as the rest of it does.

## Order to build

Each step is its own pull request and is usable when it lands.

1. **The web shell, with Passkeys and Where you're signed in.** Passkeys moves over as it is; the sign-ins list is read, end one, end the others. This proves the layout on a desktop and a phone.
2. **Password and two-factor on the web.** Change password, set a password, two-factor on and off, new backup codes.
3. **Email change.** Needs changing email switched on in the API and a confirmation email written.
4. **Other ways to sign in.**
5. **Delete account**, including the API gap above.
6. **Sync passphrase and recovery code on the web.** Last, because a mistake here loses a person's saved passwords for good.
7. **The app's Account screen**, section by section, reusing the same screens. This touches the app's main process, which the platforms session owns; it is agreed with that session before it starts.

Steps 1 to 6 need no new database tables. Each deploys to staging first. Production waits for Gavin, as everything else does.

## What is built

Step 1, 13 Dec 2026: the web shell, **Passkeys** and **Where you're signed in**.

| Part | Where |
|---|---|
| The screens: the page head, the list of section links, the two sections | `packages/app/src/renderer/src/features/account/` (`AccountSpace.ts`, `sections.ts`, `account.css`) |
| The interface the screens reach the account through | `features/account/port.ts` |
| The web's way to the account (same-address calls with the cookie) | `features/account/http-port.ts` |
| The page built from them | `packages/app/vite.account.config.ts`, `src/renderer/account.html`, `features/account/web.ts` |
| Serving the page, signed in only | `packages/api/src/index.ts` (`/account`, `/account/assets/*`), bound as `ASSETS` in `packages/api/wrangler.jsonc` |
| What the page reads, and ending a sign-in | `packages/api/src/index.ts` (`/api/account/overview`, `/api/account/sign-ins/end`, `/api/account/sign-ins/end-others`), `packages/api/src/account.ts` |

How it differs from the plan above, and why:

- **The page is built with Vite from the app's renderer, not bundled into a script string.** That way it uses the app's real components (the confirm dialog, the status line), styles and fonts, and nothing is drawn twice. wrangler runs the build before every deploy, so the output is not committed.
- **Sign-ins are read by the API's own call, not the account system's `list-sessions`.** That call refuses any sign-in over a day old, and it hands the page the token of every sign-in. The API's call answers at any age and gives each sign-in a short id made from its token; the token stays on the server.
- **Removing a passkey asks once, with no password.** Rule 1 says it should ask for proof. That arrives with step 2, which builds the password prompt.
- **A sign-in is named from what its browser said it was** ("Chrome on Windows"). The desktop app says only "node", which is shown as "The bootible app".

`npm run dev:account -w @bootible/app` shows the page with a made-up account and no API.

Not run on a real account yet: the page on staging in a browser, and ending a real sign-in.

## Not in this design

- Passkeys made and used inside the apps. That is its own piece of work (see `design-web-signin.md`).
- Profile details such as a display name or picture. bootible shows only the email address.
- Anything about paid plans or billing. There are none.

## Decisions for Gavin

Each has a default that the build follows unless told otherwise.

| Decision | Default | Why |
|---|---|---|
| The web address | `/account` on the API's address, with `bootible.dev/account` forwarding to it | The sign-in cookie and passkeys only work there. |
| Sync passphrase on the web | Yes, built last | Someone with only a phone to hand should be able to change it; the browser already does this key work for saved passwords. |
| Other sign-ins when the password changes | All ended except the one in hand | A password is usually changed because someone else may know it. |
| What the app does first | Nothing changes in the app until the web sections exist | The web proves each section once; the app then reuses it. |
