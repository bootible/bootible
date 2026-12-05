---
description: Build plan for bootible.dev/check, the page that reads a USB-plugged Android handheld from a PC browser and lets its owner add the model to the device registry
tags: [bootible, v2, plan, android, adb, webusb, device-registry, privacy, site, api]
audience: { human: 40, agent: 60 }
purpose: { plan: 100 }
---

# Device Check Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page at `bootible.dev/check` that reads an Android device over USB from Chrome or Edge on a PC, shows the owner what it is, and on a second, separate click sends make, model and device ID to a new registry endpoint.

**Architecture:** Three pieces. (1) Shared validation in `packages/core`, used by the page and the endpoint so both agree on what a submission is. (2) A second, small Cloudflare Worker in `packages/api` with logging off, routed at `api.bootible.dev/api/registry/*` in front of the existing API worker, writing to the existing D1 database. (3) A static page with source in `packages/site`, bundled by esbuild into `cloudflare/check/` and committed, because the Pages project has no build command and serves `cloudflare/` as it is.

**Tech Stack:** TypeScript, Hono, D1, Workers Rate Limiting binding, Tango (`@yume-chan/adb`, `@yume-chan/adb-daemon-webusb`, `@yume-chan/adb-credential-web`), esbuild, vitest, biome.

**Spec:** [`docs/v2/design-device-check.md`](../design-device-check.md). Read it first; this plan argues from it.

## Decisions the spec left to the builder

| Question | Decision | Why |
|---|---|---|
| How the bundle reaches Pages | Commit the built files under `cloudflare/check/`; CI fails if they are stale | The Pages project has an empty build command and `cloudflare` as its output folder. A build command would make Pages install the whole monorepo, Electron included |
| Where the endpoint lives | Its own worker (`bootible-sightings`), same package, second wrangler config | Workers invocation logs record request headers, which include the client address. The spec says that means its own worker with logging off. Cloudflare's docs confirm a route on a hostname runs ahead of that hostname's Custom Domain worker, so `api.bootible.dev/api/registry/*` can belong to the new worker |
| Rate limit | Workers Rate Limiting binding, 5 requests per 60 seconds, keyed on the client address | The key goes to Cloudflare's limiter and is never written to D1, KV or a log of ours |
| Staging site | Pages branch previews (`*.bootible-a2h.pages.dev`) | Previews already exist for every branch. The page picks its API by hostname: `bootible.dev` uses `api.bootible.dev`, every other host uses `api.staging.bootible.dev` |
| Screen sizes | The endpoint accepts them now; the page does not send them while `SEND_SCREENS` is `false` | The spec's release order says screens are sent only after the Thor confirms how both displays are read. The "What gets sent" panel prints the literal body, so it stays truthful either way. Gavin's yes or no on screens is needed only when that flag is flipped |
| Which screen size | Physical size, never the override | `parseWmSize` prefers the override, which is a per-unit setting. A registry row describes the model |
| Fonts | Self-hosted from `@fontsource/archivo` and `@fontsource/jetbrains-mono`, as the app does | A font request to a third party would break the page's promise that nothing leaves unasked |

## Global Constraints

- **Never send, log or store anything unique to one device**: no serial, Android ID, MAC address, IMEI or account name. This holds for the request body, the worker's own logs, Cloudflare's logs, D1, test fixtures and committed files.
- Test fixtures use invented values. No real serial or MAC from any of Gavin's devices goes into a file.
- The request body has exactly these keys and no others: `make`, `model`, `device`, `screens`.
- Strings: at most 64 characters, no control characters. `screens`: at most 4 entries, each `<digits>x<digits>`.
- "Device ID" on the page means `ro.product.device`. Do not use the name `deviceId` for it in code: `AndroidFacts.deviceId` is the serial. Use `device`.
- Check and send are never one click. The send button does not exist until a check has finished.
- No third-party script, font, analytics or challenge on the page.
- Fixed copy from the spec: **Check this device**, **Add to the registry**, **Save full report**, "What gets sent", "Tap Allow on your device".
- `DESIGN.md` and `docs/v2/standards/ui-ux-standards.md` apply. One primary button per screen. Status never by colour alone. Do not restyle the landing page.
- Plain English in all copy. No te reo Māori.
- Repo rules: fix code, not tests; no suppression comments; biome clean; `npm run typecheck` and `npm test` pass before each commit.
- Commits: stage only the files a task names, by path. Never `git add -A` or `git add .`; the working tree holds other sessions' uncommitted work. Each commit message ends with `Assisted-by: Claude Code (<model-id>)` and `Agentically-Engineered: https://nerdz.cloud/agentic-engineering`.
- Deploying a worker or applying a remote migration is done only with Gavin's go-ahead (Task 6).

## Review Focus

Inputs the spec implies but does not spell out. Each has a test in the task that owns the code.

1. **A device that reports an empty make, model or codename.** The page shows the read-out, replaces the send button with a line saying which field is missing, and makes no request. (Task 4)
2. **The serial appearing inside other values**, such as `ro.boot.serialno`, a USB config string or a device name like `Thor-AB12CD34`. The saved report removes it wherever it appears, by value as well as by key. (Task 4)
3. **A device with an override screen size set.** The read-out and the body use the physical size. (Task 1)
4. **The daily ceiling reached.** A new combination is refused; a combination already in the table still counts up. (Task 2)
5. **Two clicks on Add to the registry, or a click during a slow send.** One request is made. A new check gives a new send button. (Task 5, browser check)

---

## File map

| File | Responsibility |
|---|---|
| `packages/core/src/sighting.ts` (new) | The `Sighting` shape, parsing an untrusted body, building one from device properties |
| `packages/core/src/android-device.ts` | Gains `parsePhysicalSize` |
| `packages/core/src/browser.ts`, `packages/core/package.json` | Export the above for the page and the worker |
| `packages/api/migrations/0003_registry_sightings.sql` (new) | Two tables |
| `packages/api/src/test-d1.ts` (new) | The in-memory D1 adapter, moved out of `db.test.ts` so two test files share it |
| `packages/api/src/sightings/db.ts` (new) | `recordSighting` |
| `packages/api/src/sightings/worker.ts` (new) | The Hono app for `POST /api/registry/sightings` |
| `packages/api/wrangler.sightings.jsonc` (new) | The second worker's config |
| `packages/site/src/readout.ts` (new) | Raw command output to the read-out shown on the page |
| `packages/site/src/redact.ts` (new) | The saved report with unit-identifying values removed |
| `packages/site/src/adb.ts` (new) | Tango connection, mapped to named failures |
| `packages/site/src/main.ts`, `index.html`, `check.css` (new) | The page |
| `packages/site/build.mjs` (new) | Bundles into `cloudflare/check/` |
| `cloudflare/check/*` (generated, committed) | What Pages serves |
| `.github/workflows/v2-ci.yml` | Stale-bundle check |

---

### Task 1: Shared sighting shape and validation

**Files:**
- Create: `packages/core/src/sighting.ts`, `packages/core/src/sighting.test.ts`
- Modify: `packages/core/src/android-device.ts` (add one function), `packages/core/src/android-device.test.ts` (add cases), `packages/core/src/browser.ts`, `packages/core/package.json` (`exports`: add `"./sighting": "./src/sighting.ts"`)

**Interfaces:**
- Consumes: `normaliseResolution` from `./device-match`.
- Produces:

```ts
// sighting.ts — pure, no Node imports
export interface Sighting { make: string; model: string; device: string; screens: string[] }
export type SightingResult = { ok: true; sighting: Sighting } | { ok: false; error: string };
export const SIGHTING_MAX_LENGTH = 64;
export const SIGHTING_MAX_SCREENS = 4;
/** Validate and normalise an untrusted JSON value. */
export function parseSighting(body: unknown): SightingResult;
/** Build a sighting from getprop values. `screens` is dropped unless sendScreens is true. */
export function buildSighting(
  props: Readonly<Record<string, string>>,
  screens: readonly string[],
  opts: { sendScreens: boolean },
): SightingResult;

// android-device.ts
/** The panel's own size from `wm size`, ignoring any override. */
export function parsePhysicalSize(out: string): string | undefined;
```

Normalising: trim each string and collapse runs of whitespace to one space; case is kept as reported. Each screen goes through `normaliseResolution` (short side first), the list is sorted, duplicates are kept (two identical panels are two screens). `screens` missing means `[]`.

- [ ] **Step 1: Write the failing tests** in `sighting.test.ts`:

```ts
const ok = { make: "AYN", model: "AYN Thor", device: "thor", screens: ["1920x1080", "1080x1240"] };

it("accepts a valid body and normalises screens", () => {
  expect(parseSighting(ok)).toEqual({
    ok: true,
    sighting: { make: "AYN", model: "AYN Thor", device: "thor", screens: ["1080x1240", "1080x1920"] },
  });
});
it("defaults screens to an empty list", () => {
  expect(parseSighting({ make: "AYN", model: "Thor", device: "thor" })).toMatchObject({ ok: true, sighting: { screens: [] } });
});
it("trims and collapses whitespace", () => {
  expect(parseSighting({ ...ok, make: "  AYN ", model: "AYN   Thor" })).toMatchObject({ sighting: { make: "AYN", model: "AYN Thor" } });
});
it.each([
  ["an extra key", { ...ok, serial: "AB12CD34" }],
  ["a missing field", { make: "AYN", model: "Thor" }],
  ["an empty field", { ...ok, device: "   " }],
  ["a non-string field", { ...ok, model: 7 }],
  ["65 characters", { ...ok, model: "x".repeat(65) }],
  ["a control character", { ...ok, make: "AY\nN" }],
  ["five screens", { ...ok, screens: Array(5).fill("1920x1080") }],
  ["a screen that is not a size", { ...ok, screens: ["big"] }],
  ["screens that is not a list", { ...ok, screens: "1920x1080" }],
  ["an array", [ok]],
  ["null", null],
])("rejects %s", (_name, body) => {
  expect(parseSighting(body).ok).toBe(false);
});
it("builds from properties without screens when sendScreens is false", () => {
  const props = { "ro.product.manufacturer": "AYN", "ro.product.model": "AYN Thor", "ro.product.device": "thor", "ro.serialno": "AB12CD34" };
  expect(buildSighting(props, ["1080x1920"], { sendScreens: false })).toEqual({
    ok: true, sighting: { make: "AYN", model: "AYN Thor", device: "thor", screens: [] },
  });
});
it("says which property is missing", () => {
  const r = buildSighting({ "ro.product.manufacturer": "AYN", "ro.product.model": "Thor" }, [], { sendScreens: false });
  expect(r).toEqual({ ok: false, error: expect.stringContaining("device") });
});
```

A screen entry matches `/^\d{3,5}x\d{3,5}$/` before normalising. In `android-device.test.ts` add:

```ts
it("reads the physical size and ignores an override", () => {
  expect(parsePhysicalSize("Physical size: 1080x1920\nOverride size: 720x1280\n")).toBe("1080x1920");
  expect(parsePhysicalSize("")).toBeUndefined();
});
```

- [ ] **Step 2: Run** `npx vitest run packages/core/src/sighting.test.ts packages/core/src/android-device.test.ts`. Expected: FAIL, `parseSighting` and `parsePhysicalSize` not found.
- [ ] **Step 3: Implement** the functions above. `parseSighting` rejects anything that is not a plain object, then any key outside the four.
- [ ] **Step 4: Export for the browser.** Add to `browser.ts`: `parseSighting`, `buildSighting`, `Sighting`, `SightingResult`, and from `./android-device`: `parseGetprop`, `parsePackages`, `parsePhysicalSize`, `parseAndroidFacts`, `identifyAndroidDevice`, `ANDROID_VENDORS`, `AndroidFacts`. Confirm `android-device.ts` imports `./registry` as a type only (it does today), so no Node code is pulled in.
- [ ] **Step 5: Run** the two test files again, then `npm run typecheck` and `npm run lint`. Expected: all pass.
- [ ] **Step 6: Commit** the six files: `feat(core): Add the device sighting shape and its validation`.

---

### Task 2: Storage

**Files:**
- Create: `packages/api/migrations/0003_registry_sightings.sql`, `packages/api/src/test-d1.ts`, `packages/api/src/sightings/db.ts`, `packages/api/src/sightings/db.test.ts`
- Modify: `packages/api/src/db.test.ts` (import the adapter from `./test-d1` in place of its local copy; no assertion changes), `packages/api/package.json` (add `"@bootible/core": "*"` to dependencies)

**Interfaces:**
- Consumes: `Sighting` from `@bootible/core/sighting`; `D1Like` from `../db`.
- Produces:

```ts
// test-d1.ts
export function d1(sqlite: DatabaseSync): D1Like;            // moved unchanged from db.test.ts
export function freshDb(...migrations: string[]): D1Like;   // in-memory DB with the named migration files applied

// sightings/db.ts
export const NEW_ROWS_PER_DAY = 200;
/** today is "YYYY-MM-DD" (UTC). "full" means a new combination was refused by the daily ceiling. */
export function recordSighting(db: D1Like, s: Sighting, today: string): Promise<"recorded" | "full">;
```

Migration:

```sql
-- Device registry sightings: what Android devices report about themselves, by model.
-- Nothing here identifies a unit or a sender. Dates are to the day.
CREATE TABLE "registry_sighting" (
  "make" text NOT NULL,
  "model" text NOT NULL,
  "device" text NOT NULL,
  "count" integer NOT NULL DEFAULT 1,
  "first_seen" text NOT NULL,
  "last_seen" text NOT NULL,
  PRIMARY KEY ("make", "model", "device")
);
CREATE INDEX "registry_sighting_first_seen_idx" ON "registry_sighting" ("first_seen");

CREATE TABLE "registry_sighting_screens" (
  "make" text NOT NULL,
  "model" text NOT NULL,
  "device" text NOT NULL,
  "screens" text NOT NULL,
  "count" integer NOT NULL DEFAULT 1,
  "first_seen" text NOT NULL,
  "last_seen" text NOT NULL,
  PRIMARY KEY ("make", "model", "device", "screens")
);
CREATE INDEX "registry_sighting_screens_first_seen_idx" ON "registry_sighting_screens" ("first_seen");
```

`screens` is stored as the normalised list joined with `,`. `recordSighting`: if the row exists, add one to `count` and set `last_seen`. If it does not, count rows with `first_seen = today`; at `NEW_ROWS_PER_DAY` or more return `"full"` and write nothing, otherwise insert. When `s.screens` is not empty and the main row was recorded, do the same against the screens table with its own count of today's new rows; a full screens table still returns `"recorded"`.

- [ ] **Step 1: Move the adapter.** Create `test-d1.ts`, point `db.test.ts` at it, run `npx vitest run packages/api/src/db.test.ts`. Expected: PASS, same count as before.
- [ ] **Step 2: Write the failing tests** in `sightings/db.test.ts`:

```ts
const thor = { make: "AYN", model: "AYN Thor", device: "thor", screens: [] };
let db: D1Like;
beforeEach(() => { db = freshDb("0003_registry_sightings.sql"); });
const rows = (t: string) => db.prepare(`SELECT * FROM ${t}`).all<Record<string, unknown>>().then((r) => r.results);

it("inserts a new combination with count 1", async () => {
  expect(await recordSighting(db, thor, "2026-12-05")).toBe("recorded");
  expect(await rows("registry_sighting")).toEqual([
    { make: "AYN", model: "AYN Thor", device: "thor", count: 1, first_seen: "2026-12-05", last_seen: "2026-12-05" },
  ]);
});
it("counts a repeat and moves last_seen only", async () => {
  await recordSighting(db, thor, "2026-12-05");
  await recordSighting(db, thor, "2026-12-09");
  expect(await rows("registry_sighting")).toMatchObject([{ count: 2, first_seen: "2026-12-05", last_seen: "2026-12-09" }]);
});
it("stores screens in their own table, not in the main key", async () => {
  await recordSighting(db, { ...thor, screens: ["1080x1240", "1080x1920"] }, "2026-12-05");
  await recordSighting(db, { ...thor, screens: ["1080x1920"] }, "2026-12-05");
  expect(await rows("registry_sighting")).toMatchObject([{ count: 2 }]);
  expect((await rows("registry_sighting_screens")).map((r) => r.screens).sort()).toEqual(["1080x1240,1080x1920", "1080x1920"]);
});
it("writes no screens row when none were sent", async () => {
  await recordSighting(db, thor, "2026-12-05");
  expect(await rows("registry_sighting_screens")).toEqual([]);
});
it("refuses new combinations at the daily ceiling but still counts known ones", async () => {
  for (let i = 0; i < NEW_ROWS_PER_DAY; i++) await recordSighting(db, { ...thor, device: `d${i}` }, "2026-12-05");
  expect(await recordSighting(db, { ...thor, device: "one-more" }, "2026-12-05")).toBe("full");
  expect(await recordSighting(db, { ...thor, device: "d0" }, "2026-12-05")).toBe("recorded");
  expect(await recordSighting(db, { ...thor, device: "one-more" }, "2026-12-06")).toBe("recorded");
  expect((await rows("registry_sighting")).length).toBe(NEW_ROWS_PER_DAY + 1);
});
it("has no column that could hold a sender", async () => {
  const cols = await db.prepare(`SELECT name FROM pragma_table_info('registry_sighting')`).all<{ name: string }>();
  expect(cols.results.map((c) => c.name)).toEqual(["make", "model", "device", "count", "first_seen", "last_seen"]);
});
```

- [ ] **Step 3: Run** `npx vitest run packages/api/src/sightings/db.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 4: Write the migration and implement `recordSighting`.**
- [ ] **Step 5: Run** the test file, then `npm run typecheck` and `npm run lint`. Expected: pass.
- [ ] **Step 6: Commit** the files above plus `package-lock.json` if it changed: `feat(api): Add registry sighting tables and data access`.

---

### Task 3: The sightings worker

**Files:**
- Create: `packages/api/src/sightings/worker.ts`, `packages/api/src/sightings/worker.test.ts`, `packages/api/wrangler.sightings.jsonc`
- Modify: `packages/api/package.json` (scripts `deploy:sightings:staging`, `deploy:sightings:production`: `wrangler deploy -c wrangler.sightings.jsonc --env <name>`)

**Interfaces:**
- Consumes: `parseSighting` (Task 1), `recordSighting` (Task 2).
- Produces:

```ts
export interface SightingsBindings {
  DATABASE: D1Database;
  SIGHTINGS_LIMIT: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** Comma-separated origins; a host may start with "*." */
  ALLOWED_ORIGINS: string;
}
export function originAllowed(origin: string | undefined, allowed: string): boolean;
declare const app: Hono<{ Bindings: SightingsBindings }>;
export default app;
```

Behaviour of `POST /api/registry/sightings`, checked in this order:

| Condition | Response |
|---|---|
| `Origin` missing or not allowed | 403 `{"error":"origin"}`, no CORS headers |
| `OPTIONS` preflight from an allowed origin | 204 with `Access-Control-Allow-Origin: <that origin>`, methods `POST`, headers `Content-Type`, no credentials header |
| Rate limit refuses the key (`CF-Connecting-IP`, or `"unknown"`) | 429 `{"error":"rate"}` |
| `Content-Type` is not `application/json`, body over 1024 bytes, or not JSON | 400 `{"error":"body"}` |
| `parseSighting` fails | 400 `{"error":"invalid"}` |
| `recordSighting` returns `"full"` | 503 `{"error":"full"}` |
| Recorded | 204, empty body |

Any other path or method: 404. The worker has no `console.log`, `console.error` or other log call anywhere, and its error handler returns 500 `{"error":"server"}` without logging the request. Responses to allowed origins carry `Access-Control-Allow-Origin` and `Vary: Origin`. Today's date is `new Date().toISOString().slice(0, 10)`.

`wrangler.sightings.jsonc`: name `bootible-sightings`, `main` `src/sightings/worker.ts`, same `account_id`, `compatibility_date` and `compatibility_flags` as `wrangler.jsonc`, `"observability": { "enabled": false }`, and per environment:

| | staging | production |
|---|---|---|
| name | `bootible-sightings-staging` | `bootible-sightings` |
| `d1_databases` | same `DATABASE` binding and ids as `wrangler.jsonc` staging, without `migrations_dir` | same as production |
| `routes` | `{ "pattern": "api.staging.bootible.dev/api/registry/*", "zone_name": "bootible.dev" }` | `{ "pattern": "api.bootible.dev/api/registry/*", "zone_name": "bootible.dev" }` |
| `ratelimits` | `[{ "name": "SIGHTINGS_LIMIT", "namespace_id": "1001", "simple": { "limit": 5, "period": 60 } }]` | same with `"namespace_id": "1002"` |
| `vars.ALLOWED_ORIGINS` | `https://*.bootible-a2h.pages.dev,http://localhost:8788` | `https://bootible.dev` |

`workers_dev` and `preview_urls` are `false` in both. Migrations stay with `wrangler.jsonc`; this config never applies them.

- [ ] **Step 1: Write the failing tests** in `worker.test.ts`. Build the environment from `freshDb("0003_registry_sightings.sql")` and a fake limiter:

```ts
const env = (over: Partial<SightingsBindings> = {}) => ({
  DATABASE: freshDb("0003_registry_sightings.sql") as unknown as D1Database,
  SIGHTINGS_LIMIT: { limit: async () => ({ success: true }) },
  ALLOWED_ORIGINS: "https://bootible.dev,https://*.bootible-a2h.pages.dev",
  ...over,
});
const post = (body: unknown, e = env(), headers: Record<string, string> = {}) =>
  app.request("/api/registry/sightings", {
    method: "POST",
    headers: { Origin: "https://bootible.dev", "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }, e);
const thor = { make: "AYN", model: "AYN Thor", device: "thor" };
```

Tests, one `it` each, asserting status and, where a write is expected or forbidden, the row count in `registry_sighting`:
  - valid body returns 204 and one row with count 1; the same body again gives count 2
  - `Origin: https://evil.example` returns 403 and no row; no `Origin` header returns 403
  - `Origin: https://docs-v2.bootible-a2h.pages.dev` returns 204
  - `originAllowed("https://bootible.dev.evil.example", "https://bootible.dev")` is `false`; `originAllowed("https://a.bootible-a2h.pages.dev", "https://*.bootible-a2h.pages.dev")` is `true`; `originAllowed("http://a.bootible-a2h.pages.dev", "https://*.bootible-a2h.pages.dev")` is `false`
  - `{ ...thor, serial: "AB12CD34" }` returns 400 and no row
  - body `"not json"` returns 400; a 2000-character model returns 400; `Content-Type: text/plain` returns 400
  - limiter returning `{ success: false }` returns 429 and no row
  - `OPTIONS` from an allowed origin returns 204 with `Access-Control-Allow-Origin: https://bootible.dev` and no `Access-Control-Allow-Credentials`
  - `GET /api/registry/sightings` returns 404
  - the limiter is called with the `CF-Connecting-IP` value, and after a successful post no table in the database contains that value (query every text column of both tables)
  - a `DATABASE` whose `prepare` throws returns 500 `{"error":"server"}`, with `vi.spyOn(console, "log")`, `"error"` and `"warn"` never called

- [ ] **Step 2: Run** `npx vitest run packages/api/src/sightings/worker.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `worker.ts`** and write `wrangler.sightings.jsonc` and the two scripts.
- [ ] **Step 4: Run** the test file, `npm run typecheck`, `npm run lint`, then `npx wrangler deploy -c packages/api/wrangler.sightings.jsonc --env staging --dry-run`. Expected: tests pass; the dry run prints the bindings `DATABASE` and `SIGHTINGS_LIMIT` and uploads nothing.
- [ ] **Step 5: Commit** the four files: `feat(api): Add the registry sightings worker`.

---

### Task 4: Read-out, recognition and the saved report

**Files:**
- Create: `packages/site/src/readout.ts`, `packages/site/src/readout.test.ts`, `packages/site/src/redact.ts`, `packages/site/src/redact.test.ts`, `packages/site/tsconfig.json` (copy the shape of `packages/core/tsconfig.json`, add `"lib": ["ES2022", "DOM"]`)
- Modify: `packages/site/package.json` (dependency `"@bootible/core": "*"`, script `"typecheck": "tsc --noEmit"`), `packages/site/README.md` (replace the stub text: what the package is and how to build it)

**Interfaces:**
- Consumes: from `@bootible/core/browser`: `parseGetprop`, `parsePackages`, `parsePhysicalSize`, `parseAndroidFacts`, `identifyAndroidDevice`, `ANDROID_VENDORS`, `buildSighting`, `SightingResult`.
- Produces:

```ts
// readout.ts
/** Commands the check runs, in order. All read-only. */
export const CHECK_COMMANDS = { getprop: "getprop", packages: "pm list packages", size: "wm size" } as const;
/** Extra commands for the saved report only. */
export const REPORT_COMMANDS = {
  displays: "dumpsys display",
  system: "settings list system",
  secure: "settings list secure",
  global: "settings list global",
} as const;
export type Outputs = Partial<Record<keyof typeof CHECK_COMMANDS | keyof typeof REPORT_COMMANDS, string>>;

export interface ReadOut {
  make: string; model: string; device: string;
  brand: string; productName: string;
  androidVersion: string; sdk: number;
  soc: string; abis: string[];
  firmware: string;          // ro.build.display.id, then " (" + ro.build.version.incremental + ")" when present
  vendorApp?: string;        // ANDROID_VENDORS name when its settings package is installed
  screens: string[];         // physical sizes; one entry until the second display read is confirmed on a Thor
  serial: string;            // shown on screen only
}
export interface RegistryDevice { id: string; name: string; adb_detect?: { models: string[]; vendor?: string; resolutions?: string[] } }

export function buildReadOut(outputs: Outputs): ReadOut;
export function recognise(registry: readonly RegistryDevice[], outputs: Outputs): { id: string; name: string } | null;
export const SEND_SCREENS = false;
export function sightingFor(outputs: Outputs): SightingResult;   // buildSighting with SEND_SCREENS

// redact.ts
export const REMOVED = "[removed]";
/** One text file: a header, then each command's output under its own heading, with unit-identifying values removed. */
export function redactReport(outputs: Outputs): string;
```

`recognise` passes the registry entries to `identifyAndroidDevice` with `parseAndroidFacts("", outputs)`; `RegistryDevice` is the subset of `DeviceEntry` that function reads.

Redaction is done three ways, all applied:
1. **By key.** A `getprop` line or a `settings list` line (`key=value`) whose key matches `/serial|imei|meid|iccid|imsi|android_id|bluetooth_(address|name)|bt\.?addr|wifi.*mac|mac_?addr|device_name|hostname|account|advertising_id|\bssid\b|p2p_device_name/i` has its value replaced with `[removed]`.
2. **By value.** The values of `ro.serialno` and `ro.boot.serialno`, when at least 6 characters long, are replaced wherever else they appear in any section.
3. **By shape.** Anything matching a MAC address (`/\b[0-9a-f]{2}(:[0-9a-f]{2}){5}\b/gi`) is replaced in every section.

This is the first list. Task 6 extends it from a real dump.

- [ ] **Step 1: Write the failing tests.** Use this invented fixture in both files:

```ts
const getprop = [
  "[ro.product.manufacturer]: [AYN]", "[ro.product.model]: [AYN Thor]", "[ro.product.device]: [thor]",
  "[ro.product.brand]: [AYN]", "[ro.product.name]: [thor_global]",
  "[ro.build.version.release]: [13]", "[ro.build.version.sdk]: [33]",
  "[ro.soc.model]: [SM8550]", "[ro.product.cpu.abilist]: [arm64-v8a,armeabi-v7a]",
  "[ro.build.display.id]: [Thor-1.0.0.377]", "[ro.build.version.incremental]: [20260208]",
  "[ro.serialno]: [AB12CD34EF]", "[ro.boot.serialno]: [AB12CD34EF]",
  "[sys.usb.config.extra]: [dev-AB12CD34EF-adb]", "[persist.vendor.bt.address]: [22:22:AA:BB:CC:DD]",
].join("\n");
const outputs = {
  getprop,
  packages: "package:com.odin.settings\npackage:com.android.chrome\n",
  size: "Physical size: 1080x1920\nOverride size: 720x1280\n",
  displays: "DisplayDeviceInfo{\"Built-in\": uniqueId=\"local:1\", macAddress 22:22:AA:BB:CC:DD}",
  secure: "android_id=9f8e7d6c5b4a3210\nbluetooth_name=Living room Thor\nscreensaver_enabled=1\n",
  global: "device_name=Thor-AB12CD34EF\nadb_enabled=1\n",
  system: "screen_brightness=120\n",
};
```

`readout.test.ts`:
  - `buildReadOut(outputs)` equals `{ make: "AYN", model: "AYN Thor", device: "thor", brand: "AYN", productName: "thor_global", androidVersion: "13", sdk: 33, soc: "SM8550", abis: ["arm64-v8a", "armeabi-v7a"], firmware: "Thor-1.0.0.377 (20260208)", vendorApp: ANDROID_VENDORS.ayn.name, screens: ["1080x1920"], serial: "AB12CD34EF" }` (read the vendor key from `ANDROID_VENDORS` rather than assuming `ayn`)
  - `buildReadOut({})` returns empty strings, `sdk: 0`, `screens: []`, and does not throw
  - `recognise([{ id: "ayn-thor", name: "AYN Thor", adb_detect: { models: ["AYN Thor", "Thor"], vendor: "ayn", resolutions: ["1920x1080"] } }], outputs)` is `{ id: "ayn-thor", name: "AYN Thor" }`
  - the same registry with `packages: ""` gives `null` (the vendor app is missing)
  - `sightingFor(outputs)` equals `{ ok: true, sighting: { make: "AYN", model: "AYN Thor", device: "thor", screens: [] } }`, and `JSON.stringify` of it does not contain `"AB12CD34EF"`
  - `sightingFor` with `ro.product.device` removed from the fixture is `{ ok: false, error: expect.stringContaining("device") }` (Review Focus 1)

`redact.test.ts`, on `const report = redactReport(outputs)`:
  - does not contain `AB12CD34EF`, `22:22:AA:BB:CC:DD`, `9f8e7d6c5b4a3210` or `Living room Thor` (Review Focus 2)
  - contains `[ro.serialno]: [[removed]]`, `dev-[removed]-adb`, `android_id=[removed]`, `device_name=[removed]`
  - still contains `[ro.product.model]: [AYN Thor]`, `screensaver_enabled=1`, `adb_enabled=1`, `package:com.odin.settings`
  - has a heading for every key of `CHECK_COMMANDS` and `REPORT_COMMANDS`, and a section that was not read says `not read` under its heading
  - `redactReport({})` does not throw

- [ ] **Step 2: Run** `npx vitest run packages/site/src`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** `readout.ts` and `redact.ts`.
- [ ] **Step 4: Run** the tests, `npm run typecheck`, `npm run lint`. Expected: pass.
- [ ] **Step 5: Commit** the files above plus `package-lock.json` if it changed: `feat(site): Add the device read-out and the redacted report`.

---

### Task 5: The page

**Files:**
- Create: `packages/site/src/adb.ts`, `packages/site/src/api-base.ts`, `packages/site/src/api-base.test.ts`, `packages/site/src/main.ts`, `packages/site/src/index.html`, `packages/site/src/check.css`, `packages/site/build.mjs`, `cloudflare/check/*` (build output)
- Modify: `packages/site/package.json` (dependencies and `"build": "node build.mjs"`), `.github/workflows/v2-ci.yml`

**Interfaces:**
- Consumes: everything Task 4 produces.
- Produces:

```ts
// adb.ts
export type CheckFailure = "unsupported" | "none-picked" | "busy" | "not-allowed" | "unplugged";
export class CheckError extends Error { constructor(readonly code: CheckFailure) }
export interface Device { run(command: string): Promise<string>; close(): Promise<void> }
export function webUsbAvailable(): boolean;
/** Opens the browser's device picker, connects and authenticates. onWaiting fires when the device is asking its owner to tap Allow. */
export function connect(onWaiting: () => void): Promise<Device>;

// api-base.ts
export function apiBase(hostname: string): string;  // "bootible.dev" -> https://api.bootible.dev, else https://api.staging.bootible.dev
```

- [ ] **Step 1: Install Tango** in `packages/site`: `@yume-chan/adb`, `@yume-chan/adb-daemon-webusb`, `@yume-chan/adb-credential-web`, and `esbuild`, `@fontsource/archivo`, `@fontsource/jetbrains-mono` as dev dependencies. Read Tango's docs for the installed version before writing `adb.ts` (the flow is `AdbDaemonWebUsbDeviceManager.BROWSER`, `requestDevice()`, `device.connect()`, `AdbDaemonTransport.authenticate({ serial, connection, credentialStore })`, `new Adb(transport)`, `adb.subprocess.noneProtocol.spawnWaitText(command)`); the names have changed between releases.
- [ ] **Step 2: Write `adb.ts`.** Map failures: no `navigator.usb` is `unsupported`; the picker closed with nothing chosen is `none-picked`; the interface already claimed (Tango's device-busy error, or a `NetworkError` from `claimInterface`) is `busy`; no authentication after 60 seconds is `not-allowed`; a `NotFoundError` or disconnect during a command is `unplugged`. `close()` releases the device so the desktop app can claim it afterwards.
- [ ] **Step 3: Write the failing test** `packages/site/src/api-base.test.ts`: `apiBase("bootible.dev")` is `https://api.bootible.dev`; `apiBase("docs-v2.bootible-a2h.pages.dev")` and `apiBase("localhost")` are `https://api.staging.bootible.dev`. Run it; expected FAIL. `apiBase` lives in `packages/site/src/api-base.ts`, which does not touch `document`, so the test runs in Node; `main.ts` imports it.
- [ ] **Step 4: Write the page** (`index.html`, `check.css`, `main.ts`). Read `DESIGN.md` and `docs/v2/standards/ui-ux-standards.md` first and take the colour, type and spacing tokens from `packages/app/src/renderer/src/styles.css`. Three states, as the spec's "Page" section lays out:

  1. **Before.** A short statement of what the page does. A list headed "What gets sent" naming make, model and device ID, and a line that the serial number is shown to you and never sent. The steps to turn on USB debugging (Settings, About, tap Build number seven times; Developer options; USB debugging; plug in; tap Allow). Primary button **Check this device**. Without WebUSB the button is replaced by: "This page needs Chrome or Edge on a computer. It reads your device over USB, which other browsers cannot do." On a narrow touch screen add: "Open this page on a computer and plug your device into it."
  2. **Reading.** After the picker: "Tap Allow on your device", then each command as a step with its own done mark and text.
  3. **Result.** The read-out as a definition list (make, model, device ID, screens, Android version, chip, firmware, serial, with "shown only to you" beside the serial). One line: "bootible recognises this as *name*." or "bootible does not know this device yet." **Save full report** as a secondary button, which runs `REPORT_COMMANDS`, calls `redactReport`, and downloads `bootible-device-report.txt` through a Blob link. A "What gets sent" panel printing `JSON.stringify(sighting, null, 2)` exactly as it will be posted, beside **Add to the registry**.

  Sending: `fetch(apiBase(location.hostname) + "/api/registry/sightings", { method: "POST", headers: { "Content-Type": "application/json" }, body, credentials: "omit", referrerPolicy: "no-referrer" })`. The button is disabled from the click until the response; on 204 it is replaced by "Added. Thank you." and stays replaced until the next check. When `sightingFor` is not ok, the button is replaced by "This device did not report its *field*, so it cannot be added."

  Failure copy, each shown with the result (if any) left on screen:

  | Case | Words |
  |---|---|
  | `none-picked` | "No device was chosen. Plug it in, check USB debugging is on, and try again." |
  | `not-allowed` | "The device did not allow this computer. Unlock it, tap Allow on the prompt, and try again." |
  | `busy` | "Something else on this computer is using the device. Close the bootible app, Android Studio and any adb window, then try again." |
  | `unplugged` | "The device was disconnected. Plug it back in and try again." |
  | 429 | "Too many tries from this network just now. Wait a minute and try again." |
  | 503 | "The registry is not taking new devices today. Try again tomorrow." |
  | 400, 403, 500 | "The registry did not accept this. Nothing was saved." |
  | network error | "Could not reach bootible. Check your connection and try again." |

  `index.html` carries `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src https://api.bootible.dev https://api.staging.bootible.dev; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'">`, so the browser itself blocks any other destination. All asset URLs are relative (`./check.js`).
- [ ] **Step 5: Write `build.mjs`.** esbuild bundles `src/main.ts` to `cloudflare/check/check.js` (ESM, minified, `target: "es2022"`), with `define: { __REGISTRY__: … }` holding `{ id, name, adb_detect }` for every `registry/devices/*.yml` that has `adb_detect` (read with the `yaml` package). It copies `index.html` and `check.css`, and the latin `woff2` files for Archivo 400, 600, 800 and JetBrains Mono 400 into `cloudflare/check/fonts/`. It empties `cloudflare/check/` first. Output must not depend on the machine: no timestamps, no absolute paths, no source map.
- [ ] **Step 6: Build and check.** Run `npm run build -w @bootible/site`, then `npm test`, `npm run typecheck`, `npm run lint`. Expected: pass, and `cloudflare/check/` holds `index.html`, `check.js`, `check.css`, `fonts/`. Run the build a second time; `git status cloudflare/check` shows no further change.
- [ ] **Step 7: CI.** In `.github/workflows/v2-ci.yml` add `"cloudflare/check/**"` to both `paths` lists and, after `npm run build`, the step `git diff --exit-code -- cloudflare/check` named "Device check bundle is up to date".
- [ ] **Step 8: Look at it in a browser.** Serve `cloudflare/` with `npx wrangler pages dev cloudflare --port 8788`, open `http://localhost:8788/check`. Confirm: `/check` resolves (with or without a trailing slash) and assets load; the Before state matches `DESIGN.md` in light and dark; the Network tab shows no request to any other host on load; with `navigator.usb` removed (DevTools override) the Chrome-or-Edge message replaces the button; keyboard focus order runs top to bottom and every control has a visible focus ring. Take a screenshot of the Before state for Gavin.
- [ ] **Step 9: Commit** the `packages/site` files, `cloudflare/check/`, the workflow and `package-lock.json`: `feat(site): Add the device check page`.

---

### Task 6: Staging, a real device, and what waits for the Thor

This task changes things outside the repo. **Stop and get Gavin's go-ahead before step 1**, and confirm which Cloudflare token owns the `bootible.dev` zone and the API worker (the Pages project is on the storymode account; export that account's token as `CLOUDFLARE_API_TOKEN`).

- [ ] **Step 1: Apply the migration to staging**: `npm run migrate:staging -w @bootible/api`. Expected: `0003_registry_sightings.sql` applied.
- [ ] **Step 2: Deploy the staging worker**: `npm run deploy:sightings:staging -w @bootible/api`.
- [ ] **Step 3: Check the route and the existing API.** From a shell, with `Origin: https://docs-v2.bootible-a2h.pages.dev`:
  - a valid body returns 204, and `wrangler d1 execute bootible-staging --remote --env staging --command "SELECT * FROM registry_sighting"` shows the row
  - a body with an extra `serial` key returns 400
  - six posts inside a minute: the sixth returns 429
  - `https://api.staging.bootible.dev/api/auth/ok` (or another existing route) still answers from the main API worker
  - in the Cloudflare dashboard, `bootible-sightings-staging` shows no Workers Logs entries for those requests, and `bootible-api-staging` shows none for the `/api/registry/` path
  
  Delete the test rows afterwards.
- [ ] **Step 4: Read a real device.** Push the branch so Pages builds a preview, open `<branch>.bootible-a2h.pages.dev/check` in Chrome with the Android 5.1 test phone plugged in and the bootible app closed. Confirm each state, each failure in the table (cancel the picker; refuse Allow; start `adb devices` first for `busy`; pull the cable mid-read), the double-click case (Review Focus 5: one request in the Network tab), and that the staging table gains one row holding make, model and codename and nothing else.
- [ ] **Step 5: Extend the redaction list.** Save a full report from the phone and read it for anything that identifies the unit and survived. Add each to the key pattern in `redact.ts` with a fixture line using an invented value, test first. The saved report itself is not committed.
- [ ] **Step 6: Commit** the redaction changes and the rebuilt bundle.

**Waiting for the Thor** (not built now; listed so nothing is lost):
- Read it with the page; record the real make, model and codename strings and correct `registry/devices/ayn-thor.yml`.
- Find the command that reports both displays' physical sizes (`dumpsys display` is the first candidate), add a parser with a test built from the Thor's output, and fill `ReadOut.screens` with both.
- Ask Gavin whether screen sizes are sent. On yes, set `SEND_SCREENS` to `true` and add screens to the "What gets sent" list on the Before state.
- Extend the redaction list from the Thor's dump.
- Before `SEND_SCREENS` is turned on, sort screens numerically rather than as text: the joined list becomes a stored key.
- Deploy the worker and apply the migration to an environment before the page is reachable there, so a send can never land on the logged API worker.
- Apply the migration and deploy the worker to production, then link the page from the landing page and the docs.

## Not in this plan

- Production deploy and announcing the page (after the Thor, per the spec's release order).
- A way to view submissions other than a `wrangler d1` query.
- Any change to the existing API worker's CORS or logging.
