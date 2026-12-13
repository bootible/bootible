# Design: the account space

Status: approved by Gavin, 13 Dec 2026 ("Yes, build it"). All seven steps of the build order are built. See "What is built" at the end.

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
- **A sign-in is named from what its browser said it was** ("Chrome on Windows"). The desktop app says only "node", which is shown as "The bootible app".

Step 2, 13 Dec 2026: **Password** and **Two-factor sign-in**, and proof before a passkey is removed.

| Part | Where |
|---|---|
| The two sections | `features/account/sections.ts` (`passwordSection`, `twoFactorSection`) |
| The dialog that asks for a password or a code and stays open until the change goes through, and the one that shows codes once | `features/account/dialogs.ts` |
| The picture an authenticator app scans, and the key inside it | `features/account/two-factor.ts` |
| Removing a passkey with proof; setting a first password | `packages/api/src/index.ts` (`/api/account/passkeys/remove`, `/api/account/password/set`) |

What it does, against the rules above:

- **Rule 1, proof.** Removing a passkey asks for the password in the same dialog as the question. An account with no password has to have signed in within the day. The account system's own removal call asks for nothing, so the API no longer answers it. Changing the password, turning two-factor on or off and new backup codes each ask for the password; the account system checks it.
- **Rule 2, the last way in.** The API refuses to remove the only passkey of an account with no password and no provider, and the page says to set a password first.
- **Rule 3.** Changing the password ends every other sign-in; the page says so before and after.
- **Rule 6.** Backup codes are shown in a dialog that Escape does not close. It goes when the person presses **I've saved them**, and the account is read again only then.
- **An account with no password** is offered **Set a password**, and is told two-factor has nothing to guard until it has one. The account system only asks for the second step after a password, so two-factor on such an account would do nothing.
- **Closing the scan step** takes the half-made setup off the account, so a later try starts clean.

Two things found on the way:

- **Turning two-factor on or off replaces the sign-in in hand** with a new one. A browser follows through its cookie. The app's Account screen (step 7) will have to keep the new token.
- **A wrong authenticator code is answered 401**, the same status as a sign-in that has ended. The page tells them apart by the reason in the answer, not the status.

`npm run dev:account -w @bootible/app` shows the page with a made-up account and no API.

Step 3, 13 Dec 2026: **Email**.

| Part | Where |
|---|---|
| The section | `features/account/sections.ts` (`emailSection`) |
| Asking for the change, with proof | `packages/api/src/index.ts` (`/api/account/email/change`) |
| Changing email switched on; the confirm email's words chosen from the link's token | `packages/api/src/auth.ts` (`user.changeEmail`, `isEmailChange`) |
| The two emails | `packages/api/src/email.ts` (`changeEmailEmail`, `emailChangeNotice`) |

- **Rule 4.** A link goes to the new address and the account's email changes only when it is opened. The old address is sent a notice that names the new one and says what to do if it was not them.
- **Rule 1.** The API asks for the password (or a sign-in made today, with no password) before it sends anything. The account system's own call asks for no proof, so the API no longer answers it.
- **An address another account already has** gets the same answer as a free one, and no link. The page cannot be used to find out who has an account. The old address is still told.
- **Not built:** a way to see or cancel a change that is waiting to be confirmed. The link lasts an hour and then nothing happens.

Step 4, 13 Dec 2026: **Other ways to sign in**.

| Part | Where |
|---|---|
| The section, and what it says when the person comes back from a provider | `features/account/sections.ts` (`providersSection`, `providerReturnNote`) |
| Going to the provider and reading the way back | `features/account/http-port.ts` (`linkProvider`, `providerReturn`) |
| Linking and unlinking, with proof | `packages/api/src/index.ts` (`/api/account/providers/link`, `/api/account/providers/unlink`) |

- **What is listed.** Every provider the server has keys for, and any the account is already linked to, as Google, GitHub, Discord, Twitch in that order. Each row says **Linked** or **Not linked** in words.
- **Linking** asks for proof (rule 1), then the page goes to the provider. The provider sends the person back to the section, which says whether it was linked. It reads that from the account, not from the address.
- **The provider account has to use the account's email address.** The account system refuses any other, and the section says so. This is what stops someone with a borrowed sign-in from linking their own provider account.
- **Only a trip this browser began is spoken about.** The page keeps the provider's name for the trip and reads the provider's answer once. An address somebody else wrote puts no words on the page.
- **Unlinking** asks for proof, and the API refuses the last way in (rule 2): no password, no passkey and no other provider.
- The account system's own link and unlink calls ask for less, so the API no longer answers them.

Not run against a real provider: the tests stand in for GitHub. Staging has to have a provider's keys for this section to list anything.

Step 5, 13 Dec 2026: **Delete account**.

| Part | Where |
|---|---|
| The section, and its two questions | `features/account/sections.ts` (`deleteSection`) |
| What the screen says once the account is gone | `features/account/AccountSpace.ts` (`deleted`) |
| Deleting, with proof | `packages/api/src/index.ts` (`DELETE /api/account`), `packages/api/src/db.ts` (`deleteAccountData`, `deleteAccountRecords`) |

- **The gap is closed.** `DELETE /api/account` used to remove the saved setups and the wrapped keys, with no proof, and leave the rest. It now asks for proof (rule 1) and removes everything: saved setups and wrapped keys, passkeys, the two-factor secret, links to providers, anything a phone was approving or collecting, codes waiting to be used, every sign-in, and the account itself. A test fills every table for two accounts and checks one is emptied and the other untouched.
- **Rule 7.** The first question names what goes. The second names the account by its email address and asks for the password. An account with no password is asked the second question too, and needs a sign-in made today.
- **Afterwards** the screen says the account is deleted and offers nothing else. The same email address can make a new account.
- **Order.** What the account saved goes first and the sign-in last, so a failure part-way leaves a sign-in to try again with.
- **Not sent:** an email saying the account was deleted.

Step 6, 13 Dec 2026: **Sync passphrase**.

| Part | Where |
|---|---|
| The section and its three dialogs | `features/account/sections.ts` (`syncSection`) |
| The key work, done in the browser | `features/account/sync-key.ts`, on `packages/core/src/cloud-crypto.ts` (`rewrapWithPassphrase`, new `rewrapWithRecovery`) |
| Storing the wrapped key | `packages/api/src/index.ts` (`PUT /api/keys`), `packages/api/src/db.ts` (`replaceKeys`) |
| What the page may run | `packages/api/src/account-csp.ts` |

- **Three things to do**, each a dialog: **Change sync passphrase** (current passphrase, new one), **Forgot it? Use your recovery code** (recovery code, new passphrase), **Get a new recovery code** (passphrase; the new code is shown once, rule 6, and the old one stops working). An account with no sync passphrase is told it is set in the app; setting the first one is not on the web.
- **Rule 5.** The page reads the wrapped key, opens it, wraps it again and sends that back. Neither passphrase, the recovery code nor the open key is sent. A test reads what went over the wire.
- **Nothing is saved until it has been checked.** After wrapping, the page opens the new wrap again and compares the key byte for byte, and checks the other wrap came through untouched. If either fails it saves nothing.
- **Two changes from the same copy cannot both land.** The page sends the `updated_at` of the copy it read as `expect_updated_at`; the server replaces the key only if that is still the copy it holds, else 409. Without this, a passphrase change on one device and a new recovery code on another could each write back the other's old half, and one of them would stop working without anyone being told. The app's own write sends no `expect_updated_at` and is unchanged.
- **`PUT /api/keys` is stricter for everyone:** a key with a salt or a wrap missing is refused (400), and a page on another site is refused (403).
- **One cost for both wraps.** A stored key has one set of Argon2id settings for its two wraps. `rewrapWithPassphrase` used to default to today's settings, which would have left the recovery code unable to open its wrap if the settings ever changed; it now keeps the key's own.
- **The key work is fetched when first needed**, not with the page. The page's rules now allow WebAssembly by name, for Argon2id.
- **No account password is asked for.** The passphrase or recovery code is the proof: without one of them the key cannot be opened, so nothing can be made to send.
- **A device that cannot do the key work** (too little memory for Argon2id) is told to use a computer or the app, and nothing is saved.

Run in a real browser, 13 Dec 2026: the built page, under its real rules, against a stand-in server holding a key made at the app's real Argon2id cost. A wrong passphrase was turned down in place; the change left the old passphrase locked out and the new one and the recovery code opening the saved password; a new recovery code opened it and the old one no longer did; nothing typed was in what was sent. Not run on staging against an account's own key. Not built: setting the first sync passphrase on the web, and re-wrapping a key at a higher Argon2id cost.

Step 7, 13 Dec 2026: **the app's Account screen**.

| Part | Where |
|---|---|
| The screen, and the menu item that opens it | `features/account/app.ts`, `index.html` (`youraccount`, `#account-manage`) |
| The account space's way to the account from the app | `features/account/app-port.ts` |
| The one call the screen is given | `packages/app/src/main/account.ts` (`cloud:accountCall`), registered in `main/cloud.ts` |

- **Manage account** in the header's account menu opens the same account space as the web page, as a screen of the app.
- **The screen never holds the sign-in.** It asks the main process for one of fifteen calls, each an exact method and an exact path; anything else is refused before a request is made. The main process builds the address from the app's own API base, adds the token, and gives back the status and the answer with any token taken out. A test runs every call the screen makes against that list, and checks the list holds nothing the screen does not use.
- **A replaced sign-in is kept.** Changing the password or two-factor replaces the token; the main process keeps the new one. Deleting the account ends the session in the app.
- **What differs from the web page:**
  - No **Sign out** on the screen: the header's menu has it, with its guard for work in progress.
  - **Passkeys** are listed and can be removed. Adding one is done in the browser: **Add a passkey in your browser** opens the account page there.
  - **Other ways to sign in** lists what is linked, with Unlink. Linking another is done in the browser: **Link one in your browser** opens the account page there.
  - A link to a section scrolls to it without changing the address, which in the app names the screen.
- **Two-factor is on the Account screen only.** The menu's own two-factor item, its screen and the three calls behind it were taken out on 13 Dec 2026; a saved address to that screen opens the Account screen.

Not run in the app's window: the rule is that the app is never launched on Gavin's PC, so this is checked by tests and CI only.

After step 7, 13 Dec 2026:

- **Sync passphrase in the app.** The section is on the app's screen too, with the same three things to do. The key work is done in the screen, as on the web page, and reaches the stored key through two more calls on the list: `GET /api/keys` and `PUT /api/keys`. When the stored key is saved again, the main process names the key it keeps on this PC after the new one, so the next start still opens sync without asking for the passphrase.
- **Why passkeys and linking stay in the browser.** The app's screen is a file in the app, not a page on bootible's address. A passkey is tied to that address (`PASSKEY_RP_ID` and the origin in `packages/api/src/auth.ts`), so the app's window cannot make or use one. Linking goes to the provider and comes back to the API's page, matched to the browser that began it by a cookie the system browser would not have. The button opens `<API base>/account` with `shell.openExternal` (`cloud:openAccountPage`); no sign-in is handed to the browser, so the person signs in there if they need to.
- **Email changed.** The confirm link comes back to `/account?changed=email`, and the Email section says "Email changed. Your email is now …". The page reads that once and takes it off the address. The words only ever name the address the account has.
- **The recovery code stays on one line** in the dialog that shows it, sized to the box so it fits a phone.
- **Cloudflare's analytics.** The zone adds Cloudflare's Web Analytics script to every page. The account page's rules now allow that script (`static.cloudflareinsights.com`) and the address it reports to (`cloudflareinsights.com`), and nothing else from outside. The phone's pages already let the script run, because Cloudflare gives it their nonce, and now let it report.

Run on staging on 13 Dec 2026, signed in, in a real browser, with a test account made for it and deleted at the end:

- **Sign-up:** verify by the emailed link, then sign in.
- **Sync passphrase:** a wrong passphrase turned down in place, then changed. A new recovery code made; the old code refused and the new one used to set a passphrase. The key was made at the app's real cost.
- **Two-factor:** on with a wrong then a right code, new backup codes, off. A wrong password was turned down each time.
- **Where you're signed in:** a second sign-in signed out.
- **Password:** changed; the old one no longer signs in.
- **Email:** changed; both addresses got their mail and the account moved when the link was opened.
- **Delete account:** a wrong password turned down, then deleted. Signing in fails and the database holds no rows for it.

Gavin linked and tried Google, GitHub, Twitch and Discord on his own staging account the same day. Not run: adding a passkey from the account space in this pass, and the app's screen in a window.

On production since 13 Dec 2026, on Gavin's go-ahead: migrations `0006` and `0007`, then the API. Checked there without a sign-in: the page is served, changes answer 401 with no sign-in and 403 from another origin. Nothing there has been used with a real account yet.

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
