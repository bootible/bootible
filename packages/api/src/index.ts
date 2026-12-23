import { type Context, Hono } from "hono";
import { appAgent, findSignIn, inListOrder, type StoredSignIn, signInRows } from "./account";
import { ACCOUNT_CSP, ANALYTICS_REPORT } from "./account-csp";
import { ANDROID_DEVICE_IDS } from "./android-devices";
import { createAuth, socialProviders } from "./auth";
import {
  addProfileFromDevice,
  changeProfileFromDevice,
  deleteAccountData,
  deleteAccountRecords,
  getKeys,
  getProfile,
  type KeyRow,
  listPasskeys,
  listProfiles,
  type ProfileRow,
  putKeys,
  replaceKeys,
  saveProfileIfUnchanged,
  tombstoneProfile,
  upsertProfile,
} from "./db";
import { emailChangeNotice, sendEmail } from "./email";
import type { Env } from "./env";
import { type BucketLike, deleteAccountFiles, fileRoutes } from "./files/routes";
import { linkAsker, peekLink } from "./link/db";
import {
  deviceReader,
  deviceRowId,
  deviceSignInRows,
  endDevice,
  endDevices,
  listDevices,
} from "./link/device";
import {
  ACCOUNT_PASSKEYS,
  ACCOUNT_PATH,
  approvePage,
  goneLinkPage,
  type Provider,
  signInPage,
  UNLOCK_PATH,
} from "./link/pages";
import { forLinkReader, linkReadCors, linkReader } from "./link/reader";
import { linkRoutes } from "./link/routes";
import { UNLOCK_JS } from "./link/unlock.bundle";
import { setupRoutes } from "./setups/routes";
import { originAllowed } from "./sightings/worker";

type Ctx = Context<Env>;
const app = new Hono<Env>();

/**
 * The account system adds a passkey only from a sign-in under a day old. The pages
 * offer one a little inside that, and past it send the person to sign in again, so
 * the offer never leads to a refusal.
 */
const PASSKEY_OFFER_MS = 23 * 60 * 60 * 1000;

const recentSignIn = (createdAt: Date | string): boolean =>
  Date.now() - new Date(createdAt).getTime() < PASSKEY_OFFER_MS;

/** A nonce for a page's one inline script. */
function newNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

/**
 * Sends one of the phone's pages: private, unframed, and allowed only its own
 * nonce'd script. `unlock` also allows the script that opens saved passwords,
 * which runs Argon2id as WebAssembly; the approve page alone asks for it.
 * Cloudflare gives the analytics script it adds the page's nonce, so only the
 * address that script reports to is named.
 */
function sendPage(c: Ctx, html: string, status: 200 | 404 | 410, nonce: string, unlock = false) {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  c.header(
    "Content-Security-Policy",
    `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'${unlock ? " 'self' 'wasm-unsafe-eval'" : ""}; connect-src 'self' ${ANALYTICS_REPORT}; form-action 'none'; base-uri 'none'`,
  );
  return c.html(html, status);
}

// better-auth instance, cached per origin per isolate. Re-creating it on every
// request (plugins + D1 dialect setup) is a big slice of the auth latency; geolocation
// is off so no per-request cf context is needed.
const authByOrigin = new Map<string, ReturnType<typeof createAuth>>();
app.use("*", async (c, next) => {
  const origin = new URL(c.req.url).origin;
  let auth = authByOrigin.get(origin);
  if (!auth) {
    auth = createAuth(c.env, undefined, origin);
    authByOrigin.set(origin, auth);
  }
  c.set("auth", auth);
  await next();
});

// Link routes answer the origins they allow. No other route sends CORS headers: the
// desktop app calls from its main process, which needs none.
app.route("/", linkRoutes(accountId));
// The short code a setup page saves choices under, and reads them back with.
app.route("/", setupRoutes());
// The files an account keeps, encrypted before they are sent.
app.route("/", fileRoutes(accountId, fileReader));

// The approve page's second script. Registered before /link/:id, which would take it for an id.
app.get(UNLOCK_PATH, (c) => {
  c.header("Content-Type", "text/javascript; charset=utf-8");
  c.header("Cache-Control", "public, max-age=3600");
  c.header("X-Content-Type-Options", "nosniff");
  return c.body(UNLOCK_JS);
});

// The page a phone opens after scanning the code on a handheld: sign in, then approve.
app.get("/link/:id", async (c) => {
  const id = c.req.param("id");
  const nonce = newNonce();
  const send = (html: string, status: 200 | 404 | 410, unlock = false) =>
    sendPage(c, html, status, nonce, unlock);
  if (!/^[a-f0-9]{32}$/.test(id)) return send(goneLinkPage(), 404);
  const link = await peekLink(c.env.DATABASE, id, Date.now());
  if (link?.status !== "waiting") return send(goneLinkPage(), 410);
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) {
    return send(signInPage(id, Object.keys(socialProviders(c.env)) as Provider[], nonce), 200);
  }
  const offer = recentSignIn(session.session.createdAt) ? "here" : "page";
  // The page's passphrase step sends saved passwords to the setup page, and the
  // keys of kept files to the app.
  const asker = await linkAsker(c.env.DATABASE, id);
  return send(approvePage(id, link.code, nonce, session.user.email ?? "", offer, asker), 200, true);
});

// ── The account space ───────────────────────────────────────────────────────
// One page, built from the app's own screens (packages/app, features/account)
// and bound here as ASSETS. Signed out, the address is the sign-in page, which
// comes back.

/** The built page loads its own files and nothing else; it has no inline script. */
app.get(ACCOUNT_PATH, async (c) => {
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) {
    const nonce = newNonce();
    const providers = Object.keys(socialProviders(c.env)) as Provider[];
    return sendPage(c, signInPage("", providers, nonce, ACCOUNT_PATH), 200, nonce);
  }
  const page = await c.env.ASSETS?.fetch(new URL(`${ACCOUNT_PATH}/account.html`, c.req.url).href);
  if (!page?.ok) return c.text("The account page is not part of this build.", 503);
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Content-Security-Policy", ACCOUNT_CSP);
  return c.html(await page.text());
});

// The page's scripts, styles and fonts. Their names carry a hash of what is in them.
app.get(`${ACCOUNT_PATH}/assets/*`, async (c) => {
  const file = await c.env.ASSETS?.fetch(c.req.url);
  if (!file?.ok) return c.notFound();
  c.header("Content-Type", file.headers.get("Content-Type") ?? "application/octet-stream");
  c.header("Cache-Control", "public, max-age=31536000, immutable");
  c.header("X-Content-Type-Options", "nosniff");
  return c.body(await file.arrayBuffer());
});

// The first passkeys page lived here.
app.get("/passkeys", (c) => c.redirect(ACCOUNT_PASSKEYS, 302));

/**
 * A change to the account, asked for with the sign-in cookie, has to come from
 * this server's own pages. The desktop app sends no Origin and no cookie.
 */
const fromOwnPage = (c: Ctx): boolean => {
  const origin = c.req.header("Origin");
  return !origin || origin === new URL(c.req.url).origin;
};

/** Every sign-in the account system holds for a user, wherever it keeps them. */
async function storedSignIns(c: Ctx, userId: string): Promise<StoredSignIn[]> {
  const { internalAdapter } = await c.get("auth").$context;
  return internalAdapter.listSessions(userId);
}

/** The account's ways to sign in, passkeys aside: its password's hash, and its providers. */
async function waysIn(
  c: Ctx,
  userId: string,
): Promise<{ passwordHash: string | null; providers: string[] }> {
  const { internalAdapter } = await c.get("auth").$context;
  const accounts = await internalAdapter.findAccounts(userId);
  return {
    passwordHash:
      accounts.find((a) => a.providerId === "credential" && a.password)?.password ?? null,
    providers: accounts.filter((a) => a.providerId !== "credential").map((a) => a.providerId),
  };
}

/** The providers an account can be linked to, in the order they are shown. */
const PROVIDERS: readonly Provider[] = ["google", "github", "discord", "twitch"];
/** Where a provider sends the person back to. */
const ACCOUNT_PROVIDERS = `${ACCOUNT_PATH}#providers`;

/**
 * Proof that the person asking is the account's owner, for a change that could
 * lock them out or let someone else in. An account with a password gives it.
 * One without has to have signed in within the day.
 */
async function proof(
  c: Ctx,
  passwordHash: string | null,
  password: string,
  signedInAt: Date | string,
): Promise<"ok" | "wrong_password" | "stale"> {
  if (!passwordHash) return recentSignIn(signedInAt) ? "ok" : "stale";
  if (!password) return "wrong_password";
  const { password: passwords } = await c.get("auth").$context;
  return (await passwords.verify({ hash: passwordHash, password })) ? "ok" : "wrong_password";
}

// What the account space shows. The account system's own list of sign-ins refuses
// a sign-in over a day old, and hands the page every token; this does neither.
app.get("/api/account/overview", async (c) => {
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) return c.json({ error: "unauthorized" }, 401);
  const now = Date.now();
  const [passkeys, stored, devices, ways, keys] = await Promise.all([
    listPasskeys(c.env.DATABASE, session.user.id),
    storedSignIns(c, session.user.id),
    listDevices(c.env.DATABASE, session.user.id, now),
    waysIn(c, session.user.id),
    getKeys(c.env.DATABASE, session.user.id),
  ]);
  c.header("Cache-Control", "no-store");
  return c.json({
    email: session.user.email ?? "",
    hasPassword: ways.passwordHash !== null,
    twoFactor: !!(session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled,
    syncPassphrase: keys !== null,
    canAddPasskey: recentSignIn(session.session.createdAt),
    passkeys,
    providers: PROVIDERS.filter(
      (id) => id in socialProviders(c.env) || ways.providers.includes(id),
    ).map((id) => ({ id, linked: ways.providers.includes(id) })),
    signIns: inListOrder([
      ...(await signInRows(stored, session.session.token, now)),
      ...deviceSignInRows(devices),
    ]),
  });
});

// Begin linking a provider, with proof. Answers the provider's address for the
// page to go to; the provider sends the person back to the account space. The
// account system refuses a provider account under another email address.
app.post("/api/account/providers/link", async (c) => {
  if (!fromOwnPage(c)) return c.json({ error: "forbidden" }, 403);
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) return c.json({ error: "unauthorized" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { provider?: unknown; password?: unknown };
  const provider = PROVIDERS.find((id) => id === body.provider && id in socialProviders(c.env));
  if (!provider) return c.json({ error: "not_found" }, 404);
  const ways = await waysIn(c, session.user.id);
  if (ways.providers.includes(provider)) return c.json({ error: "already_linked" }, 409);
  const proved = await proof(c, ways.passwordHash, str(body.password), session.session.createdAt);
  if (proved !== "ok") return c.json({ error: proved }, 403);
  const started = await c.get("auth").api.linkSocialAccount({
    body: {
      provider,
      callbackURL: ACCOUNT_PROVIDERS,
      errorCallbackURL: ACCOUNT_PATH,
      disableRedirect: true,
    },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  const { url } = (await started.json().catch(() => ({}))) as { url?: unknown };
  if (!started.ok || typeof url !== "string" || !url) return c.json({ error: "failed" }, 502);
  // The account system matches the provider's answer to this browser by a cookie.
  for (const cookie of started.headers.getSetCookie()) {
    c.header("Set-Cookie", cookie, { append: true });
  }
  return c.json({ url });
});

// Unlink a provider, with proof. Never the last way in to the account.
app.post("/api/account/providers/unlink", async (c) => {
  if (!fromOwnPage(c)) return c.json({ error: "forbidden" }, 403);
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) return c.json({ error: "unauthorized" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { provider?: unknown; password?: unknown };
  const { internalAdapter } = await c.get("auth").$context;
  const [accounts, passkeys, ways] = await Promise.all([
    internalAdapter.findAccounts(session.user.id),
    listPasskeys(c.env.DATABASE, session.user.id),
    waysIn(c, session.user.id),
  ]);
  const provider = PROVIDERS.find((id) => id === body.provider);
  const linked = accounts.filter((a) => a.providerId === provider);
  if (!provider || linked.length === 0) return c.json({ error: "not_found" }, 404);
  const proved = await proof(c, ways.passwordHash, str(body.password), session.session.createdAt);
  if (proved !== "ok") return c.json({ error: proved }, 403);
  const others = ways.providers.filter((id) => id !== provider);
  if (!ways.passwordHash && passkeys.length === 0 && others.length === 0) {
    return c.json({ error: "last_way_in" }, 409);
  }
  for (const account of linked) await internalAdapter.deleteAccount(account.id);
  return c.json({ ok: true });
});

// Remove a passkey, with proof. Never the last way in to the account.
app.post("/api/account/passkeys/remove", async (c) => {
  if (!fromOwnPage(c)) return c.json({ error: "forbidden" }, 403);
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) return c.json({ error: "unauthorized" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { id?: unknown; password?: unknown };
  const id = str(body.id);
  const [passkeys, ways] = await Promise.all([
    listPasskeys(c.env.DATABASE, session.user.id),
    waysIn(c, session.user.id),
  ]);
  if (!id || !passkeys.some((p) => p.id === id)) return c.json({ error: "not_found" }, 404);
  const proved = await proof(c, ways.passwordHash, str(body.password), session.session.createdAt);
  if (proved !== "ok") return c.json({ error: proved }, 403);
  if (passkeys.length === 1 && !ways.passwordHash && ways.providers.length === 0) {
    return c.json({ error: "last_way_in" }, 409);
  }
  await c.get("auth").api.deletePasskey({ body: { id }, headers: c.req.raw.headers });
  return c.json({ ok: true });
});

// Give a password to an account that has none (it signs in with Google, GitHub,
// Discord, Twitch or a passkey). One that has a password changes it instead.
app.post("/api/account/password/set", async (c) => {
  if (!fromOwnPage(c)) return c.json({ error: "forbidden" }, 403);
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) return c.json({ error: "unauthorized" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { newPassword?: unknown };
  const newPassword = str(body.newPassword);
  const ways = await waysIn(c, session.user.id);
  if (ways.passwordHash) return c.json({ error: "already_set" }, 409);
  if (!recentSignIn(session.session.createdAt)) return c.json({ error: "stale" }, 403);
  const { password: passwords } = await c.get("auth").$context;
  const { minPasswordLength, maxPasswordLength } = passwords.config;
  if (newPassword.length < minPasswordLength || newPassword.length > maxPasswordLength) {
    return c.json({ error: "weak" }, 400);
  }
  await c.get("auth").api.setPassword({ body: { newPassword }, headers: c.req.raw.headers });
  return c.json({ ok: true });
});

// Ask to move the account to a new email address, with proof. A link goes to
// the new address and the change happens when it is opened; the old address is told.
app.post("/api/account/email/change", async (c) => {
  if (!fromOwnPage(c)) return c.json({ error: "forbidden" }, 403);
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) return c.json({ error: "unauthorized" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { newEmail?: unknown; password?: unknown };
  const newEmail = str(body.newEmail).trim().toLowerCase();
  if (newEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
    return c.json({ error: "invalid_email" }, 400);
  }
  if (newEmail === session.user.email.toLowerCase()) return c.json({ error: "same_email" }, 400);
  const ways = await waysIn(c, session.user.id);
  const proved = await proof(c, ways.passwordHash, str(body.password), session.session.createdAt);
  if (proved !== "ok") return c.json({ error: proved }, 403);
  await c.get("auth").api.changeEmail({
    body: { newEmail, callbackURL: ACCOUNT_PATH },
    headers: c.req.raw.headers,
  });
  // The old address is told whether or not the new one is free, so the answer
  // here never says which. A notice that can't be sent doesn't undo the request.
  const notice = emailChangeNotice(newEmail, new URL(ACCOUNT_PATH, c.req.url).href);
  await sendEmail(c.env, session.user.email, notice.subject, notice.html).catch((error) =>
    console.warn("[email] change notice not sent", error),
  );
  return c.json({ ok: true });
});

// End one other sign-in. The asking one ends with Sign out, not here.
app.post("/api/account/sign-ins/end", async (c) => {
  if (!fromOwnPage(c)) return c.json({ error: "forbidden" }, 403);
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) return c.json({ error: "unauthorized" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { id?: unknown };
  const device = deviceRowId(str(body.id));
  if (device !== null) {
    const ended = await endDevice(c.env.DATABASE, session.user.id, device);
    return ended ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  }
  const found = await findSignIn(await storedSignIns(c, session.user.id), str(body.id));
  if (!found) return c.json({ error: "not_found" }, 404);
  if (found.token === session.session.token) return c.json({ error: "current" }, 409);
  const { internalAdapter } = await c.get("auth").$context;
  await internalAdapter.deleteSession(found.token);
  return c.json({ ok: true });
});

// End every sign-in but the asking one, the handhelds' included.
app.post("/api/account/sign-ins/end-others", async (c) => {
  if (!fromOwnPage(c)) return c.json({ error: "forbidden" }, 403);
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) return c.json({ error: "unauthorized" }, 401);
  const others = (await storedSignIns(c, session.user.id)).filter(
    (s) => s.token !== session.session.token,
  );
  const { internalAdapter } = await c.get("auth").$context;
  await Promise.all(others.map((s) => internalAdapter.deleteSession(s.token)));
  const devices = await endDevices(c.env.DATABASE, session.user.id);
  return c.json({ ok: true, ended: others.length + devices });
});

// A link token read comes from the setup page on an allowed origin, so it gets that
// origin's CORS headers here, before anything else could answer it.
app.use("/api/profiles", linkReadCors);
app.use("/api/profiles/:id", linkReadCors);

// A passkey is removed with proof (/api/account/passkeys/remove), never by the
// account system's own call, which asks for none.
app.all("/api/auth/passkey/delete-passkey", (c) => c.json({ error: "not_found" }, 404));
// The same goes for a change of email address (/api/account/email/change).
app.all("/api/auth/change-email", (c) => c.json({ error: "not_found" }, 404));
// And for linking and unlinking a provider (/api/account/providers/...).
app.all("/api/auth/link-social", (c) => c.json({ error: "not_found" }, 404));
app.all("/api/auth/unlink-account", (c) => c.json({ error: "not_found" }, 404));

// All better-auth endpoints (sign-in, callbacks, session).
// A password change that signs every other sign-in out signs the handhelds out
// too. The account system only knows its own sign-ins, so theirs end here.
app.post("/api/auth/change-password", async (c) => {
  const body = (await c.req.raw
    .clone()
    .json()
    .catch(() => ({}))) as { revokeOtherSessions?: unknown };
  const user = body.revokeOtherSessions === true ? await signedInUser(c) : null;
  const res = await c.get("auth").handler(c.req.raw);
  if (user && res.ok) await endDevices(c.env.DATABASE, user.id);
  return res;
});
app.all("/api/auth/*", (c) => c.get("auth").handler(c.req.raw));

// ── Desktop OAuth hand-off ───────────────────────────────────────────────────
// The Electron app opens /desktop/start in the SYSTEM browser (which has the
// user's provider sessions and doesn't crash like an embedded window). We begin
// social sign-in there, then /desktop/done hands a session token of the app's own to its
// loopback server (127.0.0.1:<port>).
const DESKTOP_PROVIDERS = new Set(["google", "github", "discord", "twitch"]);

const validHandoff = (port: string, state: string) =>
  /^\d{1,5}$/.test(port) && /^[a-f0-9]{16,64}$/i.test(state);

app.get("/desktop/start", (c) => {
  const provider = c.req.query("provider") ?? "";
  const port = c.req.query("port") ?? "";
  const state = c.req.query("state") ?? "";
  if (!DESKTOP_PROVIDERS.has(provider) || !validHandoff(port, state)) {
    return c.text("bad request", 400);
  }
  const done = `${new URL(c.req.url).origin}/desktop/done?port=${port}&state=${state}`;
  return c.html(
    `<!doctype html><meta charset="utf-8"><title>Signing in…</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0e0f12;color:#8b919c;font-family:system-ui,sans-serif">Signing you in…
<script>
fetch("/api/auth/sign-in/social",{method:"POST",headers:{"content-type":"application/json"},credentials:"include",body:JSON.stringify({provider:${JSON.stringify(provider)},callbackURL:${JSON.stringify(done)}})})
 .then(function(r){return r.json()}).then(function(d){if(d&&d.url){location.href=d.url}else{document.body.textContent="Couldn't start sign-in."}})
 .catch(function(){document.body.textContent="Couldn't start sign-in."});
</script>`,
  );
});

// Throwaway browser test harness for the auth surface (sign-up/in/out, session,
// social). Same-origin to the API so cookies + CSRF work. Staging/local only.
app.get("/test", (c) => {
  const host = c.req.header("host") ?? "";
  if (!/staging|localhost|127\.0\.0\.1/.test(host)) return c.notFound();
  return c.html(
    `<!doctype html><meta charset="utf-8"><title>bootible auth test</title>
<body style="font-family:system-ui,sans-serif;max-width:600px;margin:40px auto;padding:0 16px;background:#0e0f12;color:#eceae3">
  <h1 style="font-size:20px">bootible auth test harness <span style="color:#8b919c;font-size:13px">(${host})</span></h1>
  <input id="email" type="email" placeholder="email" style="width:100%;box-sizing:border-box;padding:8px;margin:4px 0;background:#15171c;color:#eceae3;border:1px solid #2a2d35;border-radius:6px">
  <input id="pw" type="password" placeholder="password" style="width:100%;box-sizing:border-box;padding:8px;margin:4px 0;background:#15171c;color:#eceae3;border:1px solid #2a2d35;border-radius:6px">
  <div style="margin:8px 0">
    <button data-act="signup">Sign up</button>
    <button data-act="signin">Sign in</button>
    <button data-act="signout">Sign out</button>
    <button data-act="session">Get session</button>
    <button data-act="accounts">List accounts</button>
    <button data-act="forgot">Forgot password</button>
  </div>
  <div style="margin:8px 0">2FA:
    <input id="totp" inputmode="numeric" placeholder="123456" style="width:90px;padding:8px;background:#15171c;color:#eceae3;border:1px solid #2a2d35;border-radius:6px">
    <button data-act="totp">Verify code</button>
  </div>
  <div style="margin:8px 0">Social:
    <button data-social="google">Google</button>
    <button data-social="github">GitHub</button>
    <button data-social="discord">Discord</button>
    <button data-social="twitch">Twitch</button>
  </div>
  <pre id="out" style="background:#0a0b0d;color:#7ee787;padding:12px;border-radius:8px;white-space:pre-wrap;word-break:break-all;min-height:80px"></pre>
  <script>
    var out = function (x) { document.getElementById("out").textContent = typeof x === "string" ? x : JSON.stringify(x, null, 2); };
    var email = function () { return document.getElementById("email").value; };
    var pw = function () { return document.getElementById("pw").value; };
    function call(path, body, method) {
      return fetch("/api/auth/" + path, { method: method || "POST", headers: { "content-type": "application/json" }, credentials: "include", body: method === "GET" ? undefined : JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { out({ status: r.status, body: d }); return { r: r, d: d }; }); });
    }
    document.querySelectorAll("[data-act]").forEach(function (b) {
      b.onclick = function () {
        var a = b.dataset.act;
        if (a === "signup") call("sign-up/email", { email: email(), password: pw(), name: email() });
        else if (a === "signin") call("sign-in/email", { email: email(), password: pw() });
        else if (a === "signout") call("sign-out", {});
        else if (a === "forgot") call("request-password-reset", { email: email(), redirectTo: location.origin + "/reset-password" });
        else if (a === "totp") call("two-factor/verify-totp", { code: document.getElementById("totp").value });
        else if (a === "session") fetch("/api/auth/get-session", { credentials: "include" }).then(function (r) { return r.json().then(function (d) { out({ status: r.status, body: d }); }); });
        else if (a === "accounts") fetch("/api/auth/list-accounts", { credentials: "include" }).then(function (r) { return r.json().then(function (d) { out({ status: r.status, body: d }); }); });
      };
    });
    document.querySelectorAll("[data-social]").forEach(function (b) {
      b.onclick = function () {
        fetch("/api/auth/sign-in/social", { method: "POST", headers: { "content-type": "application/json" }, credentials: "include", body: JSON.stringify({ provider: b.dataset.social, callbackURL: location.href }) })
          .then(function (r) { return r.json(); }).then(function (d) { if (d.url) location.href = d.url; else out(d); });
      };
    });
  </script>
</body>`,
  );
});

// Password-reset page: better-auth redirects the email link here with ?token=…
// (or ?error=INVALID_TOKEN). Collects a new password and posts reset-password.
app.get("/reset-password", (c) =>
  c.html(
    `<!doctype html><meta charset="utf-8"><title>Reset password</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0e0f12;color:#eceae3;font-family:system-ui,'Segoe UI',sans-serif">
  <div style="width:340px;max-width:90vw;padding:24px">
    <h1 style="font-size:22px;margin:0 0 16px">Reset your password</h1>
    <form id="f">
      <input id="pw" type="password" placeholder="New password (8+ characters)" minlength="8" required
        style="width:100%;box-sizing:border-box;padding:12px;border-radius:8px;border:1px solid #2a2d35;background:#15171c;color:#eceae3;margin:0 0 12px" />
      <button type="submit" style="width:100%;padding:12px;border:0;border-radius:8px;background:#f0a000;color:#0e0f12;font-weight:600;cursor:pointer">Set new password</button>
    </form>
    <p id="msg" style="color:#b7bcc6;line-height:1.5;margin:16px 0 0"></p>
  </div>
  <script>
    var q = new URLSearchParams(location.search);
    var token = q.get("token"), msg = document.getElementById("msg"), f = document.getElementById("f");
    if (!token || q.get("error")) { f.style.display = "none"; msg.textContent = "This reset link is invalid or has expired. Request a new one from the app."; }
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var pw = document.getElementById("pw").value;
      msg.textContent = "Updating…";
      fetch("/api/auth/reset-password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ newPassword: pw, token: token }) })
        .then(function (r) { return r.ok ? r : r.json().then(function (d) { throw new Error(d.message || "Reset failed"); }); })
        .then(function () { f.style.display = "none"; msg.textContent = "Password updated. Head back to bootible and sign in."; })
        .catch(function (err) { msg.textContent = err.message; });
    });
  </script>
</body>`,
  ),
);

// Landing page after a verification link is clicked (better-auth redirects here).
app.get("/verified", (c) =>
  c.html(
    `<!doctype html><meta charset="utf-8"><title>Email verified</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0e0f12;color:#eceae3;font-family:system-ui,'Segoe UI',sans-serif">
  <div style="text-align:center;max-width:380px;padding:24px">
    <div style="font-size:40px;line-height:1">✓</div>
    <h1 style="font-size:22px;margin:12px 0 8px">Email verified</h1>
    <p style="color:#b7bcc6;line-height:1.5;margin:0">Your bootible account is confirmed. You can close this tab and head back to the app.</p>
  </div>
</body>`,
  ),
);

// The app gets a sign-in of its own, not the browser's: replacing or ending the
// browser's (turning on two-step sign-in does) then leaves the app signed in.
app.get("/desktop/done", async (c) => {
  const port = c.req.query("port") ?? "";
  const state = c.req.query("state") ?? "";
  if (!validHandoff(port, state)) return c.text("bad request", 400);
  const loop = `http://127.0.0.1:${port}/?state=${state}`;
  const user = await signedInUser(c);
  if (!user) return c.redirect(`${loop}&error=no_session`);
  const { internalAdapter } = await c.get("auth").$context;
  const own = await internalAdapter.createSession(user.id, false, {
    userAgent: appAgent(c.req.header("user-agent")),
    ipAddress: c.req.header("cf-connecting-ip") ?? "",
  });
  return c.redirect(`${loop}&token=${encodeURIComponent(own.token)}`);
});

/** The signed-in account's user, or null. */
async function signedInUser(c: Ctx): Promise<{ id: string; email?: string | null } | null> {
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  return session?.user ?? null;
}

/** Resolve the signed-in account id, or null. */
async function accountId(c: Ctx): Promise<string | null> {
  return (await signedInUser(c))?.id ?? null;
}

const num = (v: unknown, d: number): number => (typeof v === "number" ? v : d);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

/**
 * The account for a profile read: the session first, then a device token, then a
 * link token. A link token is accepted here and on no other route, and only from
 * an allowed page. A device token comes from the app, which sends no Origin; it
 * can also save (see saveFromDevice), which a link token never can.
 */
async function profileReader(
  c: Ctx,
): Promise<{ acct: string; viaLink: boolean } | { error: "unauthorized" | "bad-origin" }> {
  const session = await accountId(c);
  if (session) return { acct: session, viaLink: false };
  const device = await deviceReader(c.env.DATABASE, c.req.header("Authorization"), Date.now());
  if (device) return { acct: device.accountId, viaLink: true };
  const linked = await linkReader(c.env.DATABASE, c.req.header("Authorization"), Date.now());
  if (!linked) return { error: "unauthorized" };
  if (!originAllowed(c.req.header("Origin"), c.env.ALLOWED_ORIGINS ?? "")) {
    return { error: "bad-origin" };
  }
  return { acct: linked, viaLink: true };
}

/** Who may read the account's kept files: the session, or the app on a handheld. */
async function fileReader(c: Ctx): Promise<string | null> {
  const session = await accountId(c);
  if (session) return session;
  const device = await deviceReader(c.env.DATABASE, c.req.header("Authorization"), Date.now());
  return device?.accountId ?? null;
}

// ── The app on a handheld ────────────────────────────────────────────────────
// (It also reads the account's kept files: see fileReader.)
// What a device token may do besides read profiles and save the ones for
// Android handhelds (see saveFromDevice): see where the account is signed in,
// and sign itself out. It cannot sign anything else out, so a lost
// handheld cannot lock its owner out of the others.
app.get("/api/device/sign-ins", async (c) => {
  const now = Date.now();
  const device = await deviceReader(c.env.DATABASE, c.req.header("Authorization"), now);
  if (!device) return c.json({ error: "unauthorized" }, 401);
  const [stored, devices] = await Promise.all([
    storedSignIns(c, device.accountId),
    listDevices(c.env.DATABASE, device.accountId, now),
  ]);
  c.header("Cache-Control", "no-store");
  return c.json({
    signIns: inListOrder([
      ...(await signInRows(stored, "", now)),
      ...deviceSignInRows(devices, device.id),
    ]),
  });
});

app.post("/api/device/sign-out", async (c) => {
  const device = await deviceReader(c.env.DATABASE, c.req.header("Authorization"), Date.now());
  if (!device) return c.json({ error: "unauthorized" }, 401);
  await endDevice(c.env.DATABASE, device.accountId, device.id);
  return c.json({ ok: true });
});

// ── Profiles ─────────────────────────────────────────────────────────────────
app.get("/api/profiles", async (c) => {
  const reader = await profileReader(c);
  if ("error" in reader) return c.json(reader, reader.error === "bad-origin" ? 403 : 401);
  const profiles = await listProfiles(c.env.DATABASE, reader.acct);
  return c.json({ profiles: reader.viaLink ? profiles.filter((p) => !p.deleted) : profiles });
});

app.get("/api/profiles/:id", async (c) => {
  const reader = await profileReader(c);
  if ("error" in reader) return c.json(reader, reader.error === "bad-origin" ? 403 : 401);
  const row = await getProfile(c.env.DATABASE, reader.acct, c.req.param("id"));
  if (!row) return c.json({ error: "not-found" }, 404);
  return c.json(reader.viaLink ? forLinkReader(row) : row);
});

/** The ids the app on a handheld may give a profile it adds. */
const DEVICE_PROFILE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** True for the text of a JSON object: what a profile's choices are kept as. */
function isJsonObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/**
 * A save from the app on a handheld. Its token may change the name and the
 * choices of a profile for an Android handheld, or add one, and nothing else:
 * a profile for a Windows or SteamOS device can hold SSH keys and an account
 * name, so a lost handheld must not be able to change one. It never holds a
 * profile's saved passwords, so a change keeps the stored ones. The server sets
 * the version and the time.
 *
 * `expect_version` is the version the app loaded; without it the save adds a
 * new profile. A profile that has moved on since is not replaced.
 */
async function saveFromDevice(c: Ctx, id: string, b: Record<string, unknown>) {
  const now = Date.now();
  const device = await deviceReader(c.env.DATABASE, c.req.header("Authorization"), now);
  if (!device) return c.json({ error: "unauthorized" }, 401);
  const name = str(b.name).trim();
  if (!name) return c.json({ error: "name-required" }, 400);
  const ui_json = str(b.ui_json);
  if (!isJsonObject(ui_json)) return c.json({ error: "bad-choices" }, 400);
  const save = { id, name, ui_json, updated_at: now };

  if (typeof b.expect_version !== "number") {
    const device_id = str(b.device_id);
    if (!ANDROID_DEVICE_IDS.includes(device_id)) return c.json({ error: "not-android" }, 403);
    if (!DEVICE_PROFILE_ID.test(id)) return c.json({ error: "bad-id" }, 400);
    const added = await addProfileFromDevice(c.env.DATABASE, device.accountId, {
      ...save,
      device_id,
    });
    return added ? c.json({ ok: true, version: 1 }) : c.json({ error: "exists" }, 409);
  }

  const changed = await changeProfileFromDevice(
    c.env.DATABASE,
    device.accountId,
    save,
    b.expect_version,
    ANDROID_DEVICE_IDS,
  );
  if (changed) return c.json({ ok: true, version: b.expect_version + 1 });
  // Nothing landed: say which rule stopped it.
  const stored = await getProfile(c.env.DATABASE, device.accountId, id);
  if (!stored || stored.deleted) return c.json({ error: "not-found" }, 404);
  if (!ANDROID_DEVICE_IDS.includes(stored.device_id ?? "")) {
    return c.json({ error: "not-android" }, 403);
  }
  return c.json({ error: "changed", version: stored.version }, 409);
}

app.put("/api/profiles/:id", async (c) => {
  const acct = await accountId(c);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  if (!acct) return saveFromDevice(c, c.req.param("id"), b);
  const row: ProfileRow = {
    id: c.req.param("id"),
    name: str(b.name),
    device_id: strOrNull(b.device_id),
    base_id: strOrNull(b.base_id),
    ui_json: typeof b.ui_json === "string" ? b.ui_json : JSON.stringify(b.ui ?? {}),
    secrets_enc: strOrNull(b.secrets_enc),
    version: num(b.version, 1),
    updated_at: num(b.updated_at, Date.now()),
    deleted: b.deleted ? 1 : 0,
  };
  if (!row.name) return c.json({ error: "name-required" }, 400);
  // The app says which copy it last saw (`expect_version`, null for none). The
  // save lands only if that is still the account's copy, so two computers that
  // changed the same profile cannot both land and each believe it is in sync.
  // An app from before this sends no `expect_version` and saves as it always did.
  if ("expect_version" in b) {
    const expect = typeof b.expect_version === "number" ? b.expect_version : null;
    if (await saveProfileIfUnchanged(c.env.DATABASE, acct, row, expect)) {
      return c.json({ ok: true });
    }
    const stored = await getProfile(c.env.DATABASE, acct, row.id);
    return c.json({ error: "changed", version: stored?.version ?? null }, 409);
  }
  await upsertProfile(c.env.DATABASE, acct, row);
  return c.json({ ok: true });
});

app.delete("/api/profiles/:id", async (c) => {
  const acct = await accountId(c);
  if (!acct) return c.json({ error: "unauthorized" }, 401);
  await tombstoneProfile(c.env.DATABASE, acct, c.req.param("id"), Date.now());
  return c.json({ ok: true });
});

// ── Wrapped key material (zero-knowledge) ────────────────────────────────────
app.get("/api/keys", async (c) => {
  const acct = await accountId(c);
  if (!acct) return c.json({ error: "unauthorized" }, 401);
  const k = await getKeys(c.env.DATABASE, acct);
  return k ? c.json(k) : c.json({ error: "not-found" }, 404);
});

// The wrapped key is only ever written by the app or this server's own pages.
// With `expect_updated_at` (the account space sends it) the write lands only if
// the stored copy is still the one that was read, and the server sets the time.
app.put("/api/keys", async (c) => {
  const acct = await accountId(c);
  if (!acct) return c.json({ error: "unauthorized" }, 401);
  if (!fromOwnPage(c)) return c.json({ error: "forbidden" }, 403);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const k: KeyRow = {
    kdf: str(b.kdf) || "argon2id",
    params_json: typeof b.params_json === "string" ? b.params_json : JSON.stringify(b.params ?? {}),
    passphrase_salt: str(b.passphrase_salt),
    recovery_salt: str(b.recovery_salt),
    wrapped_by_passphrase: str(b.wrapped_by_passphrase),
    wrapped_by_recovery: str(b.wrapped_by_recovery),
    updated_at: num(b.updated_at, Date.now()),
  };
  // A key with a part missing opens nothing, and would replace one that does.
  if (
    !k.passphrase_salt ||
    !k.recovery_salt ||
    !k.wrapped_by_passphrase ||
    !k.wrapped_by_recovery
  ) {
    return c.json({ error: "incomplete" }, 400);
  }
  if (typeof b.expect_updated_at === "number") {
    k.updated_at = Math.max(Date.now(), b.expect_updated_at + 1);
    const replaced = await replaceKeys(c.env.DATABASE, acct, k, b.expect_updated_at);
    return replaced
      ? c.json({ ok: true, updated_at: k.updated_at })
      : c.json({ error: "changed" }, 409);
  }
  await putKeys(c.env.DATABASE, acct, k);
  return c.json({ ok: true });
});

// ── Account ──────────────────────────────────────────────────────────────────
// Delete the account and everything held for it, with proof: its saved setups
// and wrapped keys, its passkeys and two-factor secret, its links to providers,
// every sign-in, and the account itself. What it saved goes first, so a failure
// part-way leaves a sign-in to try again with.
app.delete("/api/account", async (c) => {
  const session = await c.get("auth").api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) return c.json({ error: "unauthorized" }, 401);
  if (!fromOwnPage(c)) return c.json({ error: "forbidden" }, 403);
  const body = (await c.req.json().catch(() => ({}))) as { password?: unknown };
  const id = session.user.id;
  const ways = await waysIn(c, id);
  const proved = await proof(c, ways.passwordHash, str(body.password), session.session.createdAt);
  if (proved !== "ok") return c.json({ error: proved }, 403);
  await deleteAccountData(c.env.DATABASE, id);
  await deleteAccountFiles(c.env.DATABASE, c.env.FILES as BucketLike | undefined, id);
  await deleteAccountRecords(c.env.DATABASE, id);
  const { internalAdapter } = await c.get("auth").$context;
  await internalAdapter.deleteUserSessions(id);
  await internalAdapter.deleteUser(id);
  return c.json({ ok: true });
});

app.get("/", (c) => c.text("bootible api"));

export default app;
