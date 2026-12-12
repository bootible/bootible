---
description: Build plan for the second slice of phone sign-in — the phone opens saved passwords with the sync passphrase and hands them to the handheld, so the script stops asking for the Sunshine password
tags: [bootible, v2, plans, web, sign-in, passwords, sync-key]
audience: { human: 50, agent: 50 }
purpose: { plan: 100 }
---

# Saved passwords unlocked on the phone — build plan

**Goal:** A script made on `bootible.dev/setup` from a saved profile sets the Sunshine password without asking for it on the handheld.

**Spec:** [design-web-signin.md](../design-web-signin.md), "Saved passwords", choice B, and its "Trust" section. This is step 9 of [close-out-2026-12.md](close-out-2026-12.md). Deleted once built and checked.

**How it works, in one paragraph:** The handheld makes a one-time key pair and puts the public half in the QR code. After **Yes, allow**, the phone offers to send saved passwords too and asks for the sync passphrase. The phone opens the passwords with it, locks them again for the handheld's one-time key, and leaves the locked bundle with the API. The handheld collects it once and opens it in memory. bootible's server holds only bundles it cannot open.

**Tech:** WebCrypto (ECDH P-256, HKDF-SHA-256, AES-256-GCM) on both sides; `hash-wasm` Argon2id on the phone, through the existing `packages/core/src/cloud-crypto.ts`; Hono and D1 in `packages/api`.

## What is already there (read 12 Dec 2026)

| Thing | Where |
|---|---|
| Sync key: `unlockWithPassphrase`, `decryptSecrets`, `KeyMaterial` | `packages/core/src/cloud-crypto.ts` |
| Key material for a signed-in session: `GET /api/keys` | `packages/api/src/index.ts` |
| Profiles with `secrets_enc` for a signed-in session: `GET /api/profiles` | `packages/api/src/index.ts` |
| Link request: start, decide, collect; tables `link_request`, `link_token` | `packages/api/src/link/db.ts`, `routes.ts`, `migrations/0005_link.sql` |
| Phone pages, one inline script each, CSP by nonce | `packages/api/src/link/pages.ts`, `index.ts` (`GET /link/:id`) |
| Handheld: link client, QR address, profile list and loading | `packages/app/src/renderer/src/web/link.ts`, `saved.ts`, `saved-profiles.ts` |
| A token read never returns `secrets_enc` | `packages/api/src/link/reader.ts` |
| Web scripts always ask for the Sunshine password | `packages/core/src/web-setup.ts` (`buildDeckSetup`, `buildWindowsSetup`) |

The only saved password the setup page can act on is `sunshinePass`. `acctPass` and `wifiPass` belong to install media, which the page does not make. They are never sent.

## Global constraints

- Nothing is typed on the handheld. The sync passphrase is typed on the phone.
- The server never sees a passphrase, the sync key, a password, or either private key. Request logs record addresses and headers, so nothing secret goes in either.
- The handheld's private key is made non-extractable and lives in the page's memory only. It is never put in `sessionStorage`.
- A token read still never returns `secrets_enc`. The handheld gets passwords only through the bundle.
- Sending passwords is a second, separate yes on the phone (design, "Trust"). **Yes, allow** alone shares what it shares today.
- A person with no sync key, or who presses **Not now**, or who gets the passphrase wrong and gives up, ends where the first slice ends: profiles load and the script asks.
- Phone copy follows `DESIGN.md` and `docs/v2/standards/ui-ux-standards.md`. Names on screen are the ones in this plan.
- No staging or production deploy, and no migration on a real database, without Gavin's go-ahead.

## Decisions needed from Gavin

Each has a default that is built unless he says otherwise.

1. **The password ends up inside the downloaded script, in plain text.** Today the web script asks instead, because "a password typed on a web page would sit in the downloaded file". There is no third way: to not ask, the script must carry it. *Default:* carry it, and the script removes the password from its own file as soon as it has set it, then says so. Why: the stick the app makes already carries it the same way, and scrubbing means a script left in Downloads holds nothing. The cost is that a script run a second time asks for the password.
2. **All profiles' Sunshine passwords are sent, not one.** The person picks the profile on the handheld after the phone is put down, so the phone cannot know which. *Default:* send every profile's Sunshine password in the one bundle. Why: the other way is a second trip to the phone after picking.
3. **The recovery code is not offered on the phone.** *Default:* passphrase only; "Forgot it? Use your recovery code in the bootible app on your PC." Why: recovering also means choosing a new passphrase, which belongs in the app.

## Wire format

Fixed here so the three parts agree.

- **Handheld key:** ECDH P-256. Public half as raw uncompressed point (65 bytes), base64url, no padding (87 characters).
- **QR address:** `https://bootible.dev/l/<id>#k=<public half>`. The part after `#` is never sent to a server. The site's forward to the API keeps it, because the `Location` it sends has no `#` of its own.
- **Bundle plaintext:** JSON `{"v":1,"passwords":{"<profile id>":{"sunshinePass":"…"}}}`. Profiles with no Sunshine password are left out.
- **Bundle:** the phone makes its own one-time ECDH P-256 pair. Key = HKDF-SHA-256 over the shared secret, salt = the 16 raw bytes of the request id, info = `bootible-link-secrets-v1`, 32 bytes. Sealed with AES-256-GCM, 12-byte random IV. Sent as JSON `{"v":1,"epk":"<phone public half, base64url>","sealed":"<base64(iv || ciphertext)>"}`.
- **Limits:** the bundle JSON is at most 16,384 characters. One bundle per request; a second is refused.

## Review focus

Things the design implies that are easy to miss. Each has a test in the task that owns it.

1. **Sign-in with Google, GitHub, Discord or Twitch leaves the page and comes back**, which drops the part after `#`. The phone must keep the handheld's key across that. (Task 3)
2. **A phone that cannot do Argon2id at 64 MiB** (old phone, low memory) must say so and fall back to "the script will ask", not hang on a spinner. (Task 3)
3. **A QR code from the first slice's page, with no `#k=`**, or a damaged key: the approve page works as today and does not offer passwords. (Task 3)
4. **The bundle arrives after the handheld already listed profiles**, because the phone takes time over the passphrase. The handheld must still pick it up. (Task 4)
5. **A bundle that will not open** (wrong key, altered in transit) is treated as no bundle, with one line saying the script will ask. It is never a dead end. (Task 4)

---

## Task 1: Sealing for a one-time key (core)

**Files**
- Create: `packages/core/src/link-secrets.ts`, `packages/core/src/link-secrets.test.ts`
- Modify: `packages/core/src/browser.ts` (export the new names)

**Produces**

```ts
export interface LinkKeyPair { publicKey: string; privateKey: CryptoKey }   // publicKey: base64url raw point
export interface LinkBundle { v: 1; epk: string; sealed: string }
export type LinkPasswords = Record<string, { sunshinePass: string }>;       // by profile id
export const MAX_BUNDLE_CHARS = 16_384;

export async function newLinkKeyPair(): Promise<LinkKeyPair>;                // private half non-extractable
export function isLinkPublicKey(text: unknown): text is string;              // 87 chars, decodes to 65 bytes starting 0x04
export async function sealForLink(publicKey: string, requestId: string, passwords: LinkPasswords): Promise<LinkBundle>;
export async function openFromLink(privateKey: CryptoKey, requestId: string, bundle: unknown): Promise<LinkPasswords | null>;
export function parseLinkBundle(value: unknown): LinkBundle | null;          // shape and size only; used by the API
```

**Tests**
- Round trip: what `sealForLink` seals, `openFromLink` opens, for zero, one and several profiles.
- `openFromLink` returns null for: another key pair, another request id, one flipped byte in `sealed`, a swapped `epk`, `v: 2`, and a value that is not an object.
- Two seals of the same input differ (fresh phone key and IV each time).
- `isLinkPublicKey` refuses a short string, a non-base64url string and a point that does not start `0x04`.
- `parseLinkBundle` refuses extra keys and a bundle over `MAX_BUNDLE_CHARS`.
- `newLinkKeyPair().privateKey.extractable` is false.

**Commit:** `feat(core): Seal saved passwords for a handheld's one-time key`

## Task 2: The API keeps and hands over one bundle

**Files**
- Create: `packages/api/migrations/0006_link_secrets.sql`
- Modify: `packages/api/src/link/db.ts`, `routes.ts`, `db.test.ts`, `routes.test.ts`

**Migration**

```sql
-- Saved passwords, locked on the phone for the handheld's one-time key. The server
-- cannot open them. One row per approved request; read once, then deleted.
CREATE TABLE "link_secret" (
  "request_id" text PRIMARY KEY NOT NULL,
  "bundle" text NOT NULL,
  "expires_at" integer NOT NULL
);
```

**Produces**

```ts
// db.ts
export async function putLinkSecret(db: D1Like, id: string, accountId: string, bundle: string, now: number): Promise<"ok" | "gone" | "taken">;
export async function takeLinkSecret(db: D1Like, id: string, secret: string, now: number): Promise<string | null | "gone">;
```

- `POST /api/link/:id/secrets` — the phone, signed in. Body is a `LinkBundle`. Allowed only when the request is `approved` by this same account and not run out. `putLinkSecret` returns `taken` when a row exists. Answers: 200 `{ok:true}`, 400 `invalid`, 401, 404 `gone`, 409 `taken`. Same-origin only, as `decide` is.
- `GET /api/link/:id/secrets` — the handheld, header `X-Link-Secret`. Answers 200 with the bundle and deletes the row in the same statement; 204 when there is none yet; 404 `gone` for a wrong secret or a run-out request. `Cache-Control: no-store`. Origins and preflight as the collect route. Counted against the per-request collect limit.
- A bundle lives as long as its request plus the token: `expires_at = now + TOKEN_TTL_MS`.

**Tests**
- Put then take returns the same text; a second take is 204.
- Put by a different account than approved: 404. Put before approval: 404. Put twice: 409. Put after the request ran out: 404.
- Take with a wrong secret: 404, and the row is still there.
- A bundle over the limit or with extra keys: 400 and nothing stored.
- Other origins refused on the handheld route; the phone route refuses cross-origin as `decide` does.
- `GET /api/profiles` with a link token still has no `secrets_enc` (existing test stays green, untouched).

**Commit:** `feat(api): Keep one locked bundle of saved passwords per link request`

## Task 3: The phone opens and sends

The approve page gains a second step. Its script needs Argon2id, which is too large and too particular for the hand-written inline script, so it is built from TypeScript.

**Files**
- Create: `packages/api/src/link/unlock/main.ts` (the phone script's source), `packages/api/src/link/unlock/main.test.ts`
- Create: `packages/api/scripts/build-unlock.mjs` (esbuild, IIFE, minified, into `packages/api/src/link/unlock.bundle.ts` as `export const UNLOCK_JS: string`)
- Modify: `packages/api/package.json` (`build:unlock`, run before `typecheck`, `test`, and both deploys), `packages/api/src/link/pages.ts`, `pages.test.ts`, `packages/api/src/index.ts`, `.github/workflows/ci.yml` (the bundle must be unchanged after a rebuild, as `cloudflare/setup` is)

**Behaviour**

1. `GET /link/unlock.js` serves `UNLOCK_JS` with `Content-Type: text/javascript`, `Cache-Control: public, max-age=3600`.
2. The approve page's CSP becomes `script-src 'nonce-…' 'self' 'wasm-unsafe-eval'`. The sign-in page's CSP does not change.
3. Before any sign-in step, the sign-in page's script copies `#k=` into `sessionStorage` under `bootible-link-key:<id>`; the approve page reads the address first, then that. (Review focus 1.)
4. After **Yes, allow** succeeds, if a valid handheld key is present and `GET /api/keys` answers 200, the page shows:
   - Heading: **Send your saved passwords too?**
   - Line: "Your handheld can then set them without asking you to type. They are locked on this phone for that one handheld. bootible can't read them."
   - Field: **Sync passphrase** (`type="password"`, `autocomplete="current-password"`)
   - Buttons: **Send passwords** (primary) and **Not now**
   - Foot: "Forgot it? Use your recovery code in the bootible app on your PC."
5. **Send passwords:** `unlockWithPassphrase(material, passphrase)`; `GET /api/profiles`; `decryptSecrets` for each row with `secrets_enc`; keep `sunshinePass` only; `sealForLink`; `POST /api/link/:id/secrets`. Then the done page line "Allowed, with your saved passwords. You can put your phone down."
6. Messages, each in the page's `role="alert"` line:
   - wrong passphrase: "That passphrase didn't open your passwords. Try again." The field is cleared and focused.
   - no profile holds a Sunshine password: "None of your profiles has a saved password. Nothing was sent." then the plain done line.
   - Argon2id throws or runs past 30 seconds: "This phone couldn't open your passwords. Your handheld's script will ask for them instead." then the plain done line. (Review focus 2.)
   - 409: treated as sent.
7. With no valid `#k=`, a 404 from `/api/keys`, or **Not now**: the plain done line, exactly as today. (Review focus 3.)
8. The passphrase, the sync key and the opened passwords are dropped from memory (variables cleared, field emptied) as soon as the bundle is sent or the step is left.

**Tests** (`main.test.ts`, jsdom, with the network and `unlockWithPassphrase` injected)
- Each numbered message above appears for its cause.
- What is posted opens with the handheld's private key to exactly the profiles' `sunshinePass` values, and holds no `acctPass` or `wifiPass`.
- The key survives a round trip through `sessionStorage` when the address has no `#`.
- No request body, address or header ever contains the passphrase (spy on every `fetch` call).
- `pages.test.ts`: the approve page carries the new step hidden; the CSP header for the approve page has `'wasm-unsafe-eval'` and the sign-in page's does not; `/link/unlock.js` answers 200 with the bundle.

**Commit:** `feat(api): Phone page opens saved passwords and sends them to the handheld`

## Task 4: The handheld makes the key, collects and uses the passwords

**Files**
- Modify: `packages/app/src/renderer/src/web/link.ts`, `saved.ts`, `saved-profiles.ts`, and their tests
- Modify: `packages/core/src/web-setup.ts`, `web-setup.test.ts`, `packages/core/src/deck-provision.ts`, the Windows `sunshine-creds` module and their tests
- Modify: `packages/app/src/renderer/src/web/download.ts`
- Rebuild: `cloudflare/setup/assets/setup.js`

**Behaviour**

1. `createLinkClient` calls `newLinkKeyPair()` at start. `qrAddress(origin, id, publicKey)` appends `#k=…`. `LinkSession` gains nothing secret; the private key stays inside the client.
2. Once approved, the client asks `GET /api/link/:id/secrets` every `POLL_MS` until it gets 200 or 404, or the profile-reading token ends. 204 means keep asking. (Review focus 4.) It stops when the view is left.
3. A 200 is opened with `openFromLink`. Null means no passwords and one note. (Review focus 5.)
4. The profile list shows, under "Signed in as …", one of:
   - "Your saved passwords arrived. The script won't ask for them."
   - nothing, while none have arrived.
5. `toProfile` puts `{ sunshinePass }` into `secrets` for a profile that has one in the opened bundle; otherwise `{}` as today. Passwords are held in a module variable, never in `sessionStorage` (`keep.ts` already writes `secrets: {}`) and never in the short code (`code.ts` already sends `secrets: {}`).
6. `buildDeckSetup(config, device, madeOn, wallpaperBase64?, sunshinePass?)` and `WebWindowsRequest.sunshinePass`: when a password is given, the script sets it and does not ask. With none, it asks, as today. The comment about typed passwords is rewritten to say which case is which.
7. **Scrub (decision 1):** right after setting the password, the Deck script and the Windows script rewrite their own file with the password replaced by nothing, and say "Removed the Sunshine password from this script." If the rewrite fails they warn: "Couldn't remove the Sunshine password from this script. Delete the file when you're done." A scrubbed script that is run again asks for the password.
8. The last step's list says "Set your saved Sunshine password" in place of "Ask for your Sunshine password" when one is carried.

**Tests**
- Link client: the QR address ends `#k=` plus a valid key; 204, 204, 200 is collected; 404 stops; leaving the view stops the asking.
- A bundle sealed for another key gives the one note and empty secrets.
- `web-setup.test.ts`: with a password, the Deck and Windows scripts contain it once and contain no prompt; without, they contain the prompt and no password. A password with quotes, `$`, a backtick and a newline is carried safely (run under bash; parsed by PowerShell).
- Scrub, run under bash: after the step the file on disk no longer contains the password, still parses (`bash -n`), and a second run reaches the prompt. The same for the PowerShell script, run where `pwsh` is present and skipped with a reason where it is not.
- `keep.ts` and `code.ts`: with a password loaded, what they store and send still has `secrets: {}` (new assertions; existing ones untouched).

**Commit:** `feat(web): Scripts from a saved profile set the saved Sunshine password`

## Task 5: Records

- `docs/v2/design-web-signin.md`: "As built" gains the second slice and what differs; decision 2 notes B is built.
- `docs/v2/design-web-builder.md`: the "nothing a person types is uploaded" lines stay true; add one line that a saved password reaches a script only through the phone.
- `docs/v2/cloud/design.md`: the phone page is a second place the sync passphrase is typed.
- `docs/v2/TODO.md` stage 4: what was built, what was seen, what was not. Not ticked until seen on a handheld.
- The same TODO entry says: migration `0006` goes on before the API, on each environment.

**Commit:** `docs(v2): Record saved passwords unlocked on the phone`

## Checks before it is called done

Run here, no devices:
- `npm test`, `npm run typecheck`, biome, `npm run build:web -w @bootible/app` and `npm run build:unlock -w @bootible/api` leave the tree unchanged.

On staging, on Gavin's go-ahead (migration `0006`, then the API from the branch), on the pull request's preview page with a real phone:
- An account with a sync key and a profile with a Sunshine password: scan, sign in, **Yes, allow**, **Send passwords**; the handheld shows the arrived line; the downloaded script holds the password and no prompt.
- **Not now**: the script asks.
- A wrong passphrase, then the right one.
- Sign in with a provider button, to prove the key survives the trip.
- How long **Send passwords** takes on the phone (Argon2id at 64 MiB).

Needs Gavin and a device, and stays open in the TODO until seen:
- The script run on a Deck and on an Ally: Sunshine accepts the saved password, and the file in Downloads no longer holds it.

## Not in this plan

- Passkeys (the last build step before launch).
- Windows account and Wi-Fi passwords on the setup page.
- Unlocking with the recovery code on the phone.
- The desktop app. It changes only where it shares `deck-provision.ts` and the Windows module, and behaves as before: the stick carries the password and is not scrubbed.
