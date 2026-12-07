# Saved profiles on the web (phone sign-in) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a handheld, `bootible.dev/setup` shows a QR code; a phone scans it, signs in to the bootible account and approves; the handheld lists the account's saved profiles and one press gives that profile's setup script.

**Architecture:** The API worker (`packages/api`) gains a link request (start, approve, collect) stored in D1, a profile-reading token accepted by the two profile `GET` routes only, and three phone pages. The setup page (`packages/app/src/renderer/src/web`) gains a link client, a QR view and a profile list; a pressed profile goes through the device's existing `ProfileBinding.apply` and the existing download step. The site worker forwards the QR address to the API.

**Tech Stack:** TypeScript, Hono, better-auth 1.6 (existing setup, unchanged), Cloudflare Workers + D1, vitest (`node:sqlite` D1 fake in `packages/api/src/test-d1.ts`, jsdom for the page), `qrcode` (already a dependency of `@bootible/app`).

**Spec:** [`docs/v2/design-web-signin.md`](../design-web-signin.md). Slice one only (choice A: saved passwords left out).

## Global Constraints

- Nothing is typed on the handheld to sign in: no email, password, code or address.
- The handheld never holds a bootible session. Its token is accepted by `GET /api/profiles` and `GET /api/profiles/:id` and by no other route.
- Link request: lasts **10 minutes**, works **once**. Profile-reading token: lasts **1 hour**, kept in page memory only (never `localStorage`, `sessionStorage` or a cookie).
- Matching code: **4 characters** from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no 0, O, 1, I, L).
- `secrets_enc` is never sent to the handheld. The profile read made with a token returns it as `null`.
- The phone offers email and password, the authenticator code when the account has one, and each of Google, GitHub, Discord, Twitch whose client id and secret are set. No passkeys. No new sign-in method.
- The account system (`packages/api/src/auth.ts`) is not changed.
- Link endpoints and token profile reads answer only origins in `ALLOWED_ORIGINS` (production `https://bootible.dev`; staging `https://*.bootible-a2h.pages.dev,http://localhost:8788`).
- Copy: plain English, sentence case, no te reo Māori. `DESIGN.md` and `docs/v2/standards/ui-ux-standards.md` apply to every screen.
- Source files are CRLF. Lint with `npx biome check --line-ending=crlf <files>`. No suppression comments.
- Tests run from the repo root: `npx vitest run <path>`.
- `cloudflare/setup/` is a committed build (`npm run build:web -w @bootible/app`); CI fails if it is stale. Never stage `cloudflare/setup/index.html` when its only change is line endings.
- Commits end with the three trailers in the user's rules (`Assisted-by`, `Agentically-Engineered`, `Co-Authored-By`). Run `npm run build` as its own command straight before each `git commit`.
- No deploy, migration on a real database, or push to `main` without Gavin's go-ahead.

## Changes from the design, and why

- **D1, not KV, holds the link request.** The handheld asks every 3 seconds for a change the phone has just written. KV does not promise that a write is read back at once; D1 does.
- **No sign-up on the phone.** A new account has no profiles, so making one here leads nowhere. The sign-in page says "No account yet? Make one in the bootible app on your PC." The design's line about making an account on the phone is corrected in Task 9.
- **Two profile-list items the design leaves open:** deleted profiles (`deleted = 1`) are not listed; a profile for a device the page cannot script (Android, or an unknown `device_id`) is listed, disabled, with "Set this one up from the bootible app."

## Review Focus

1. **The QR code runs out while the phone is signing in.** The phone's approve page says the code has run out and to make a new one on the handheld; the handheld shows "This code has run out" with one button for a new one. (Tasks 2, 4, 8)
2. **The person presses No, or scans someone else's code.** Refusal ends the request for good; the handheld says the phone refused; a second approve on a refused or collected request fails. (Task 2)
3. **The token runs out while the list is on screen.** A profile press that gets 401 returns to the QR view with "Your sign-in has ended. Scan again." and loses no choices already loaded. (Tasks 7, 8)
4. **A profile holds something the page cannot use** (a Windows base with no installed-system wording, an app id no longer in the catalogue, `ui_json` that is not an object). The profile still loads, the unusable part is dropped, and nothing throws. (Task 7)
5. **The handheld loses its connection between polls.** A failed poll is retried on the next tick; three failures in a row show "Couldn't reach bootible. Check your connection and try again." without ending the request. (Task 6)

## File structure

| File | Responsibility |
|---|---|
| `packages/api/migrations/0005_link.sql` | Tables `link_request`, `link_token` |
| `packages/api/src/link/db.ts` | All reads and writes of those tables; hashing; expiry |
| `packages/api/src/link/routes.ts` | Hono sub-app: start, approve, refuse, collect |
| `packages/api/src/link/pages.ts` | HTML for the phone: sign in, approve, done, run out |
| `packages/api/src/index.ts` | Mounts the sub-app and pages; profile `GET`s accept the token |
| `cloudflare/_worker.js` | `/l/<id>` forwards to the API |
| `packages/app/src/renderer/src/web/link.ts` | Browser client for start, collect, profile reads; holds the token |
| `packages/app/src/renderer/src/web/saved.ts` | The QR view and the profile list (DOM) |
| `packages/app/src/renderer/src/web/html.ts`, `main.ts`, `web.css` | The new view, its route, the entry button, the API origin in the CSP |

---

### Task 1: Link store

**Files:**
- Create: `packages/api/migrations/0005_link.sql`, `packages/api/src/link/db.ts`
- Test: `packages/api/src/link/db.test.ts`

**Interfaces:**
- Consumes: `D1Like` from `packages/api/src/db.ts`; `freshDb` from `packages/api/src/test-d1.ts`.
- Produces:

```ts
export const REQUEST_TTL_MS = 600_000;
export const TOKEN_TTL_MS = 3_600_000;
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export type LinkStatus = "waiting" | "approved" | "refused";
export interface LinkStart { id: string; code: string; secret: string; expiresAt: number }
export async function sha256Hex(text: string): Promise<string>;
/** id: 32 hex. code: 4 from CODE_ALPHABET. secret: 64 hex, stored only as its hash. Also deletes rows past expiry. */
export async function startLink(db: D1Like, now: number): Promise<LinkStart>;
/** The code and status for the phone page; null when unknown or past expiry. */
export async function peekLink(db: D1Like, id: string, now: number): Promise<{ code: string; status: LinkStatus } | null>;
/** waiting -> approved or refused. False when unknown, past expiry or not waiting. */
export async function decideLink(db: D1Like, id: string, accountId: string, allow: boolean, now: number): Promise<boolean>;
export type Collected =
  | { state: "waiting" } | { state: "refused" } | { state: "expired" }
  | { state: "approved"; token: string; expiresAt: number };
/** Wrong secret reads as "expired". "approved" is returned once: it makes the token and deletes the request. */
export async function collectLink(db: D1Like, id: string, secret: string, now: number): Promise<Collected>;
/** The account a token reads for; null when unknown or past expiry. */
export async function accountForToken(db: D1Like, token: string, now: number): Promise<string | null>;
```

Tables: `link_request(id TEXT PRIMARY KEY, code TEXT NOT NULL, secret_hash TEXT NOT NULL, status TEXT NOT NULL, account_id TEXT, expires_at INTEGER NOT NULL)`; `link_token(token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires_at INTEGER NOT NULL)`. Random values come from `crypto.getRandomValues`; the code is drawn without modulo bias (reject bytes ≥ 248, since 248 = 8 × 31).

- [ ] **Step 1: Write the failing tests** in `db.test.ts` with `freshDb("0005_link.sql")` and `const T = 1_800_000_000_000`:

```ts
it("starts a request with a 4-character code from the alphabet", async () => {
  const s = await startLink(db, T);
  expect(s.id).toMatch(/^[a-f0-9]{32}$/);
  expect(s.secret).toMatch(/^[a-f0-9]{64}$/);
  expect([...s.code].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true);
  expect(s.code).toHaveLength(4);
  expect(s.expiresAt).toBe(T + REQUEST_TTL_MS);
});
it("does not store the secret", async () => { /* SELECT * FROM link_request: no column equals s.secret */ });
it("is waiting until decided, then gives the token once", async () => {
  const s = await startLink(db, T);
  expect(await collectLink(db, s.id, s.secret, T + 1)).toEqual({ state: "waiting" });
  expect(await decideLink(db, s.id, "acct-1", true, T + 2)).toBe(true);
  const got = await collectLink(db, s.id, s.secret, T + 3);
  expect(got.state).toBe("approved");
  if (got.state !== "approved") throw new Error("unreachable");
  expect(got.expiresAt).toBe(T + 3 + TOKEN_TTL_MS);
  expect(await accountForToken(db, got.token, T + 4)).toBe("acct-1");
  expect(await collectLink(db, s.id, s.secret, T + 5)).toEqual({ state: "expired" });
});
it("a wrong secret collects nothing, even after approval", …);       // { state: "expired" }, and the right secret still works after
it("a refusal is final", …);                                           // decide(false) -> collect "refused"; decide(true) after -> false
it("cannot be decided twice", …);                                      // second decideLink -> false, account unchanged
it("runs out after 10 minutes", …);                                    // peek null, decide false, collect "expired" at T + REQUEST_TTL_MS
it("a token stops working after 1 hour", …);                           // accountForToken null at expiresAt
it("an unknown token reads as no account", …);
it("starting a request removes rows past expiry", …);
```

- [ ] **Step 2: Run** `npx vitest run packages/api/src/link/db.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Write the migration and `db.ts`** to the signatures above. `decideLink` is one `UPDATE … WHERE id = ? AND status = 'waiting' AND expires_at > ?` and reports `meta.changes`, so two phones cannot both decide.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Add the link request store`.

### Task 2: Link routes

**Files:**
- Create: `packages/api/src/link/routes.ts`
- Modify: `packages/api/src/env.ts` (add `ALLOWED_ORIGINS?: string`, `LINK_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> }`), `packages/api/wrangler.jsonc` (per environment: `ratelimits` entry `LINK_LIMIT`, `namespace_id` `"1003"` staging / `"1004"` production, `{ "limit": 30, "period": 60 }`; `vars.ALLOWED_ORIGINS` as in Global Constraints, copying the form used in `wrangler.sightings.jsonc`), `packages/api/src/index.ts` (mount)
- Test: `packages/api/src/link/routes.test.ts`

**Interfaces:**
- Consumes: Task 1; `originAllowed` from `packages/api/src/sightings/worker.ts`.
- Produces:

```ts
/** `account` resolves the signed-in account for a request; index.ts passes its own accountId. */
export function linkRoutes(account: (c: Context<Env>) => Promise<string | null>): Hono<Env>;
```

| Route | Caller | Rules | Answers |
|---|---|---|---|
| `POST /api/link` | handheld | origin in `ALLOWED_ORIGINS`; rate limited by `CF-Connecting-IP` | 200 `{ id, code, secret, expiresAt }`; 403 `bad-origin`; 429 |
| `GET /api/link/:id` | handheld | origin as above; header `X-Link-Secret`; rate limited | 200 `{ state }` or `{ state: "approved", token, expiresAt }`; `Cache-Control: no-store` |
| `POST /api/link/:id/decide` | phone | `Origin` equals the API's own origin; signed in; JSON `{ allow: boolean }` | 200 `{ ok: true }`; 401 `unauthorized`; 403 `bad-origin`; 410 `gone` when `decideLink` is false |

The rate limit of 30 a minute covers one handheld polling every 3 seconds (20 a minute) with room for a restart. Mount in `index.ts` with `app.route("/", linkRoutes(accountId))` placed **before** the any-origin `cors()` middleware so these routes set their own `Access-Control-Allow-Origin` (the request's origin when allowed, never `*`, no credentials), and answer `OPTIONS` for `X-Link-Secret` and `Content-Type`.

- [ ] **Step 1: Write the failing tests**, following `sightings/worker.test.ts` (`app.request(path, init, env)`), with `account` faked as `async () => signedIn`:

```ts
it("starts a request for an allowed origin", …);               // 200, body shape, ACAO echoes origin
it("refuses to start for another origin", …);                  // Origin https://evil.example -> 403, no row written
it("refuses to start with no Origin header", …);               // 403
it("says 429 when the limit is reached", …);                   // LINK_LIMIT.limit -> { success: false }
it("collect is waiting, then approved once, then expired", …);
it("collect with a wrong secret says expired", …);
it("collect is never cacheable", …);                           // Cache-Control: no-store
it("decide needs a signed-in account", …);                     // signedIn = null -> 401, status still waiting
it("decide from another origin is refused", …);                // Origin https://bootible.dev -> 403 (must be the API origin)
it("decide on a run-out or already decided request is 410", …);
it("a No is final for the handheld", …);                       // decide {allow:false} -> collect { state: "refused" }
it("an approved collect never includes the account id", …);
```

- [ ] **Step 2: Run** `npx vitest run packages/api/src/link/routes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `routes.ts`, the env and wrangler entries, and the mount.**
- [ ] **Step 4: Run** the test file and `npm run typecheck -w @bootible/api`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Add the link request routes`.

### Task 3: Profile reads with the token

**Files:**
- Modify: `packages/api/src/index.ts` (the two profile `GET` handlers and the CORS for them)
- Create: `packages/api/src/link/reader.ts`
- Test: `packages/api/src/link/reader.test.ts`

**Interfaces:**
- Consumes: `accountForToken` (Task 1); `listProfiles`, `getProfile` from `db.ts`.
- Produces:

```ts
/** "Authorization: Link <token>" -> account id; null for any other header. */
export async function linkReader(db: D1Like, authorization: string | undefined, now: number): Promise<string | null>;
/** A profile row as a token may see it: secrets_enc is always null. */
export function forLinkReader(row: ProfileRow): ProfileRow;
```

In `index.ts`, `GET /api/profiles` and `GET /api/profiles/:id` first try the session (`accountId(c)`), then `linkReader`. When the account came from `linkReader`, the request's origin must pass `originAllowed(…, ALLOWED_ORIGINS)` (else 403), the list leaves out rows with `deleted = 1`, and the single read returns `forLinkReader(row)`. `PUT`, `DELETE`, `/api/keys` and `/api/account` are not touched and keep calling `accountId(c)` only.

- [ ] **Step 1: Write the failing tests**:

```ts
it("reads the account from a Link header", …);
it("ignores a Bearer header", …);                              // "Bearer <same token>" -> null
it("ignores a token past its hour", …);
it("strips saved passwords from a profile", () => {
  expect(forLinkReader({ ...row, secrets_enc: "abc" }).secrets_enc).toBeNull();
});
```

Add to `routes.test.ts` one test against the real `app` export of `index.ts` if it can be built with a fake D1 and no `BETTER_AUTH_SECRET`; if `createAuth` cannot run under vitest, state that in the commit message and keep the route check for Task 10's staging run:

```ts
it("a link token cannot write, delete, or read the keys", …);  // PUT /api/profiles/x, DELETE /api/profiles/x, GET /api/keys, DELETE /api/account -> 401 each
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run packages/api` and the typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Let a link token read profiles and nothing else`.

### Task 4: Phone pages

**Files:**
- Create: `packages/api/src/link/pages.ts`
- Modify: `packages/api/src/index.ts` (`GET /link/:id`), `packages/api/src/auth.ts` only to **export** the existing `socialProviders` helper if it is not exported (no behaviour change)
- Test: `packages/api/src/link/pages.test.ts`

**Interfaces:**
- Consumes: `peekLink` (Task 1); the existing better-auth endpoints `POST /api/auth/sign-in/email`, `POST /api/auth/two-factor/verify-totp`, `POST /api/auth/sign-in/social` (`{ provider, callbackURL: "/link/<id>" }`, as `/desktop/start` already does); `POST /api/link/:id/decide` (Task 2).
- Produces:

```ts
export type Provider = "google" | "github" | "discord" | "twitch";
export function signInPage(id: string, providers: readonly Provider[]): string;
export function approvePage(id: string, code: string): string;
export function donePage(allowed: boolean): string;
export function goneLinkPage(): string;
```

`GET /link/:id`: id must match `/^[a-f0-9]{32}$/` (else `goneLinkPage`, 404). `peekLink` null or not `waiting` → `goneLinkPage` (410). Not signed in → `signInPage` with the providers whose id and secret are both set. Signed in → `approvePage`. Every response carries `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and a CSP of `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-<random>'; connect-src 'self'; form-action 'none'; base-uri 'none'`.

Exact copy:

- Sign in: heading "Sign in to bootible". Buttons "Continue with Google", "…GitHub", "…Discord", "…Twitch". Fields "Email", "Password", button "Sign in". Second step when the account has an authenticator: field "6-digit code", button "Continue". Wrong details: "That email or password isn't right." Unverified email: "Check your email for the link we sent, then sign in again." Foot: "No account yet? Make one in the bootible app on your PC."
- Approve: heading "Allow this device?". Body "A device wants to read your saved profiles for one hour. It can't change them, and it can't see your saved passwords." Then "Does the device show this code?" with the code in large type. Buttons "Yes, allow" and "No".
- Done: "Allowed. You can put your phone down." / "Not allowed. Nothing was shared."
- Gone: "This code has run out. Make a new one on your handheld."

Take the exact better-auth request and response shapes (including how a sign-in says an authenticator code is needed) from the app's own calls in `packages/app/src/renderer/src/features/auth/` (`twofa.ts` and its neighbours) and `packages/app/src/main/cloud.ts`; do not guess them.

The id and code are placed in the page with HTML escaping and reach the inline script through `data-` attributes, not string building.

- [ ] **Step 1: Write the failing tests** (string assertions on the returned HTML):

```ts
it("offers only the providers that are set up", () => {
  const html = signInPage(ID, ["github", "twitch"]);
  expect(html).toContain("Continue with GitHub");
  expect(html).not.toContain("Continue with Google");
});
it("always offers email and password", …);                     // providers [] still has both fields
it("shows the code and both answers", …);
it("escapes what it is given", () => {
  expect(approvePage(ID, '<img src=x onerror=1>')).not.toContain("<img");
});
it("says what is and is not shared", …);                       // "can't see your saved passwords"
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the pages and the route. Match the look of the existing `/reset-password` page in `index.ts` (dark ground, system font), with buttons at least 48 px tall.
- [ ] **Step 4: Run** the tests and typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Add the phone sign-in and approve pages`.

### Task 5: The QR address

**Files:**
- Modify: `cloudflare/_worker.js`
- Test: the worker's existing test file if one exists (`ls cloudflare/*.test.* packages/*/src/**/worker*.test.*`); otherwise a new `cloudflare/link-forward.test.js` that imports the worker's default export and calls `fetch`

**Interfaces:**
- Produces: `GET https://<site>/l/<32 hex>` → `302` to `https://api.bootible.dev/link/<id>` when the host is `bootible.dev`, and to `https://api.staging.bootible.dev/link/<id>` on any other host. Anything else under `/l/` → 404.

- [ ] **Step 1: Write the failing tests**: production host, a `*.bootible-a2h.pages.dev` host, a malformed id (404), and that no query string or extra path is carried over.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, beside the worker's other path rules.
- [ ] **Step 4: Run** the test and `node --check cloudflare/_worker.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(site): Forward the QR address to the API`.

### Task 6: Link client in the page

**Files:**
- Create: `packages/app/src/renderer/src/web/link.ts`
- Modify: `packages/app/src/renderer/src/web/html.ts` (`WEB_CSP`: `connect-src 'self' https://api.github.com https://api.bootible.dev https://api.staging.bootible.dev`)
- Test: `packages/app/src/renderer/src/web/link.test.ts`; extend `html.test.ts` for the CSP

**Interfaces:**
- Consumes: Tasks 2 and 3 over HTTP; `ProfilePayload`, `CloudProfileSummary` types from `@bootible/core`.
- Produces:

```ts
export const POLL_MS = 3000;
/** api.bootible.dev on bootible.dev; api.staging.bootible.dev anywhere else. */
export function apiBase(host: string): string;
/** https://<page origin>/l/<id> */
export function qrAddress(origin: string, id: string): string;
export interface LinkSession { id: string; code: string; expiresAt: number }
export type LinkEvent =
  | { kind: "approved" } | { kind: "refused" } | { kind: "expired" }
  | { kind: "unreachable" } | { kind: "reachable" };
export interface LinkClient {
  /** Starts a request and begins asking every POLL_MS until approved, refused or expired. */
  start(onEvent: (e: LinkEvent) => void): Promise<LinkSession>;
  stop(): void;
  signedIn(): boolean;                       // a token is held and not past its expiry
  profiles(): Promise<CloudProfileSummary[]>; // throws SignInEnded on 401
  profile(id: string): Promise<ProfilePayload>;
  forget(): void;                            // drops the token
}
export class SignInEnded extends Error {}
export function createLinkClient(base: string, get?: typeof fetch, now?: () => number): LinkClient;
```

The secret and the token live in the closure only. `unreachable` is sent after three failed polls in a row and `reachable` on the next success; polling does not stop for either. A `start` while one is running stops the old one first.

- [ ] **Step 1: Write the failing tests** with `vi.useFakeTimers()` and a scripted `get`:

```ts
it("uses production on bootible.dev and staging elsewhere", …);
it("sends the secret as X-Link-Secret and never in the address", …);
it("asks every 3 seconds and stops once approved", …);
it("keeps the token out of storage", …);                       // localStorage and sessionStorage stay empty
it("reports refused and expired, and stops", …);
it("reports unreachable after three failures and keeps asking", …);
it("stops asking at expiresAt without a server answer", …);
it("sends Authorization: Link <token> for profile reads", …);
it("throws SignInEnded and drops the token on 401", …);
it("is signed out once the hour has passed", …);
```

- [ ] **Step 2: Run** `npx vitest run packages/app/src/renderer/src/web/link.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both test files. Expected: PASS.
- [ ] **Step 5: Commit** `feat(setup): Add the link client`.

### Task 7: From an account profile to loaded choices

**Files:**
- Create: `packages/app/src/renderer/src/web/saved-profiles.ts`
- Test: `packages/app/src/renderer/src/web/saved-profiles.test.ts`

**Interfaces:**
- Consumes: `ProfilePayload`; `Profile` from `@bootible/core`; `deckProfile` (`features/deck/config.ts`), `rogProfile` (`features/rog/profile.ts`); `window.bootible.selectDevice`, `getBases` (web bridge); `session`; `rog` (`lib/rog-state`); the web registry (`web/registry.ts`); `usesDeckCarrier`, `deviceProfile`.
- Produces:

```ts
export interface SavedRow { id: string; name: string; deviceName: string; usable: boolean; why?: string }
/** Rows for the list, newest first. A profile whose device the page cannot script is usable: false. */
export function savedRows(list: readonly ProfilePayload[], registry: readonly DeviceEntry[]): SavedRow[];
/** The Profile the bindings take: ui parsed (an object, else {}), secrets always {}. */
export function toProfile(p: ProfilePayload): Profile;
/** Selects the profile's device, loads bases for Windows, applies the profile. Returns notes to show. */
export async function loadSaved(p: ProfilePayload): Promise<{ notes: string[] }>;
```

`savedRows` needs `device_id`, which the list endpoint does not return; `saved.ts` (Task 8) therefore reads each listed profile with `profile(id)` before building rows. `why` is "Set this one up from the bootible app." `loadSaved` sets `session.deviceId`, `deviceName` and `deviceOs` as `selectDeviceAndGo` does (without changing `location.hash`), then for Windows fills `rog.baseOptions` from `getBases()` before calling `rogProfile.apply`. Notes, in this order when they apply: the note `apply` returns; "Saved passwords aren't included. The script asks for them when it runs." when `secrets_enc` was set on the account (the list read cannot tell, so show it whenever the profile turns streaming on); "Install choices, Wi-Fi and wallpaper in this profile aren't used here." when the profile's `ui` has any of `edition`, `accountMode`, `acctUser`, `wifiSsid`, `wallpaperPath`, `lockscreenPath` set to a non-default value.

- [ ] **Step 1: Write the failing tests** (jsdom, set up as `web.test.ts` does):

```ts
it("gives the same Deck script as making the same choices by hand", async () => {
  // capture a profile from hand-set deckState, reset state, loadSaved(payload), then
  // expect(deckDownload().text).toBe(textFromHandSetState)
});
it("gives the same Windows script as making the same choices by hand", …);  // windowsDownload()
it("never carries a saved password", …);          // payload.secrets_enc = "x" -> rog.sunshinePass === "", deckState.sunshine.pass undefined
it("lists an Android profile as not usable here", …);
it("lists a profile for an unknown device as not usable", …);
it("loads when ui_json is not an object", …);     // "[]", "null", "not json" -> defaults, no throw
it("drops app ids that are not in the catalogue", …);
it("falls back when the base has no installed-system form", …);  // base id absent from getBases() -> a base that is, plus a note
it("says install-only choices aren't used", …);
```

- [ ] **Step 2: Run.** Expected: FAIL. If the two "same script" tests fail after Step 3 because the last step needs state that only the earlier screens fill, fix it in `loadSaved` by calling the same hydration the screens call (`features/rog/configure.ts` resolves the plan when `rog.customiseHydrated` is false); do not change the tests.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(setup): Load an account profile into the setup page`.

### Task 8: The screens

**Files:**
- Create: `packages/app/src/renderer/src/web/saved.ts`
- Modify: `packages/app/src/renderer/src/web/html.ts` (add `<main class="view" data-view="saved">` and the entry button after the platform list), `web/main.ts` (`registerRoute("saved", …)`; update the header comment, which says "No accounts, no profiles"), `web/web.css`
- Test: `packages/app/src/renderer/src/web/saved.test.ts`; extend `html.test.ts`

**Interfaces:**
- Consumes: `createLinkClient`, `apiBase`, `qrAddress` (Task 6); `savedRows`, `loadSaved` (Task 7); `QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M" })` from `qrcode`; existing components `StatusMessage`, `pickCard`.
- Produces: `export function enterSaved(client?: LinkClient): Promise<void>`.

Behaviour and exact copy:

- Platform screen: a secondary button under the platform list, "Use a saved profile", goes to `#saved`.
- QR state: heading "Scan this with your phone". The QR code at 240 px or more with a white quiet zone on any theme, the four characters beneath in large type with "Your phone will show this code", and "This code lasts 10 minutes." No input field anywhere on this view.
- Refused: "Your phone said no." with button "Show a new code".
- Run out: "This code has run out." with button "Show a new code".
- Unreachable: "Couldn't reach bootible. Check your connection and try again." shown above the QR code, removed on `reachable`.
- List state: heading "Your saved profiles". One card per `SavedRow`: name, device name; a disabled card shows `why`. No profiles: "No saved profiles yet. Save one from the bootible app on your PC."
- Pressing a usable card: `loadSaved`, keep its notes for the last step, then `location.hash = "media"`. The last step shows the notes above the summary, headed "From your saved profile “<name>”".
- `SignInEnded` at any point: back to the QR state with "Your sign-in has ended. Scan again."
- Leaving `#saved` stops polling. Returning while `signedIn()` shows the list without a new QR code.
- Every control is reachable and usable with a controller's directional focus and a touch target of 48 px or more, per `ui-ux-standards.md`.

- [ ] **Step 1: Write the failing tests** with a fake `LinkClient`:

```ts
it("shows a QR code and the code, with nothing to type", …);   // an <svg>, the 4 characters, querySelectorAll("input, textarea").length === 0
it("encodes the page's own /l/ address", …);                   // QRCode called with https://<origin>/l/<id>
it("turns into the list when the phone approves", …);
it("offers a new code after a refusal and after running out", …);
it("shows a disabled card for a profile it cannot use", …);
it("says so when there are no profiles", …);
it("a press loads the profile and goes to the last step", …);  // location.hash === "#media", session.deviceId set
it("shows the notes on the last step", …);
it("goes back to the QR code when the sign-in has ended", …);
it("stops asking when the view is left", …);
```

and in `html.test.ts`: the web page has the `saved` view and the entry button; the desktop app's `index.html` does not.

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Read `DESIGN.md` and `docs/v2/standards/ui-ux-standards.md` first; reuse existing classes before adding to `web.css`.
- [ ] **Step 4: Run** `npx vitest run packages/app/src/renderer/src/web` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Look at it.** `npm run dev:web -w @bootible/app` if that script exists (check `packages/app/package.json`; otherwise build and serve `cloudflare/` with `npx wrangler pages dev cloudflare`), open `/setup/#saved` at 1280×800 and at 800×1280, with the fake states forced one at a time. Fix what looks wrong.
- [ ] **Step 6: Commit** `feat(setup): Use a saved profile by scanning with a phone`.

### Task 9: Build, rule and docs

**Files:**
- Modify: `cloudflare/setup/**` (rebuilt), `CLAUDE.md`, `docs/v2/design-web-signin.md`, `docs/v2/design-web-builder.md`

- [ ] **Step 1:** `npm run build:web -w @bootible/app`; stage the changed files under `cloudflare/setup/` except `index.html` when `git diff --stat` shows it differs only by line endings.
- [ ] **Step 2:** In `CLAUDE.md`, after "Do not bring back the private-repo setup, the GitHub device-code sign-in or the log push.", add: "Signing in to a bootible account on the handheld by scanning a QR code with a phone is allowed (`docs/v2/design-web-signin.md`): nothing is typed and no repository is involved."
- [ ] **Step 3:** In `design-web-signin.md`: set the status to approved and built; replace the sentence that a new person can make an account on the phone with the "No account yet?" line; replace KV with D1 in *The link request*; add an *As built* section listing the routes and files. In `design-web-builder.md`: under Goals change "No account." to "No account needed. Signing in to use a saved profile is optional (`design-web-signin.md`)." and amend the "Saved profiles" non-goal the same way.
- [ ] **Step 4:** `npm run build`, `npm test`, `npm run typecheck`. Expected: all pass (the bash-run tests in `deck-verify.test.ts` time out on Gavin's Windows PC and pass in CI; say so if they are the only failures).
- [ ] **Step 5: Commit** `docs: Record phone sign-in as built and allowed`.

### Task 10: Staging run (needs Gavin)

Nothing in this task is done without Gavin's go-ahead, and the Cloudflare account that owns `bootible-api` is confirmed with him before any wrangler command (`account_id` is in `wrangler.jsonc`; the token to export is his to name).

- [ ] **Step 1:** Open the PR. Its Cloudflare Pages preview gives the page at `https://<branch>.bootible-a2h.pages.dev`.
- [ ] **Step 2:** With go-ahead: `npm run migrate:staging -w @bootible/api`, then `npm run deploy:staging -w @bootible/api`.
- [ ] **Step 3:** Ask Gavin which of the four providers have their id and secret set in staging and in production (`wrangler secret list --env <env>` shows names only). Record the answer in the design's *Verified and not*.
- [ ] **Step 4:** On the preview, with Gavin's phone and an account that has a saved Deck profile and a saved Ally profile:
  - scan, sign in with email and password, approve; the list appears with no typing on the handheld;
  - repeat with one social provider, and with an account that has an authenticator code;
  - press No; let a code run out; scan the same code on a second phone after it was approved;
  - download a Deck script and an Ally script and compare each with one made by hand from the same choices (same SHA256 shown on the page);
  - with the token from the page's memory (read in dev tools), confirm `PUT /api/profiles/x`, `DELETE /api/profiles/x`, `GET /api/keys` and `DELETE /api/account` each answer 401;
  - do the whole flow once in the Steam Deck's own browser in Desktop Mode and once on the Ally, leaving the screen to dim while the QR code is up.
- [ ] **Step 5:** Merged on 7 Dec 2026 ahead of the production API, on Gavin's word: bootible.dev does not go live until the macOS and Linux apps are done. At launch, with go-ahead: `npm run migrate:production -w @bootible/api`, `npm run deploy:production -w @bootible/api`, then confirm "Use a saved profile" on `https://bootible.dev/setup/` shows a code.
