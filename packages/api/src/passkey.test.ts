import { createHash, createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { hashPassword } from "better-auth/crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signInId } from "./account";
import type { Bindings } from "./env";
import app from "./index";
import { startLink } from "./link/db";
import { freshDb, withAuthShape } from "./test-d1";

// A passkey made and used against the real account system and the real
// migration, with a small software authenticator standing in for the phone.

// index.ts keeps one account system per address, with the database it first saw.
// Every test gets its own address, so it also gets its own database.
let hosts = 0;
const b64u = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string): Buffer => createHash("sha256").update(b).digest();

/** CBOR for the few shapes an attestation needs: byte strings up to 65535 long. */
const cborBytes = (b: Uint8Array): Buffer =>
  Buffer.concat([
    b.length < 24
      ? Buffer.from([0x40 + b.length])
      : b.length < 256
        ? Buffer.from([0x58, b.length])
        : Buffer.from([0x59, b.length >> 8, b.length & 0xff]),
    b,
  ]);
const cborText = (s: string): Buffer =>
  Buffer.concat([Buffer.from([0x60 + s.length]), Buffer.from(s)]);

class Authenticator {
  private readonly key: KeyObject;
  private readonly cose: Buffer;
  readonly id = Buffer.from("a-test-credential-id-of-32-bytes");
  private counter = 0;

  constructor(private readonly origin: string) {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.key = pair.privateKey;
    const jwk = pair.publicKey.export({ format: "jwk" });
    // COSE key: {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}
    this.cose = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
      cborBytes(Buffer.from(jwk.x ?? "", "base64url")),
      Buffer.from([0x22]),
      cborBytes(Buffer.from(jwk.y ?? "", "base64url")),
    ]);
  }

  private clientData(type: string, challenge: string, origin: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  private authData(flags: number, attested: boolean): Buffer {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(++this.counter);
    const head = Buffer.concat([
      sha256(new URL(this.origin).hostname),
      Buffer.from([flags]),
      count,
    ]);
    if (!attested) return head;
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.id.length);
    return Buffer.concat([head, Buffer.alloc(16), len, this.id, this.cose]);
  }

  /** What a phone's `navigator.credentials.create(...)` result gives as JSON. */
  create(challenge: string, origin = this.origin) {
    const clientDataJSON = this.clientData("webauthn.create", challenge, origin);
    // flags: user present, user verified, attested credential data
    const authData = this.authData(0x45, true);
    const attestationObject = Buffer.concat([
      Buffer.from([0xa3]),
      cborText("fmt"),
      cborText("none"),
      cborText("attStmt"),
      Buffer.from([0xa0]),
      cborText("authData"),
      cborBytes(authData),
    ]);
    return {
      id: b64u(this.id),
      rawId: b64u(this.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientDataJSON),
        attestationObject: b64u(attestationObject),
        transports: ["internal"],
      },
    };
  }

  /** What `navigator.credentials.get(...)` gives as JSON. */
  get(challenge: string, origin = this.origin) {
    const clientDataJSON = this.clientData("webauthn.get", challenge, origin);
    const authData = this.authData(0x05, false);
    const signature = createSign("sha256")
      .update(Buffer.concat([authData, sha256(clientDataJSON)]))
      .sign(this.key);
    return {
      id: b64u(this.id),
      rawId: b64u(this.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientDataJSON),
        authenticatorData: b64u(authData),
        signature: b64u(signature),
      },
    };
  }
}

/** The name=value pairs of a response's cookies, ready to send back. */
function cookies(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

/** What the built account page is, as far as these tests go. */
const BUILT_PAGE = "<!doctype html><title>Your bootible account</title>";
const PHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

/** Stands in for the files `npm run build:account` writes. */
function builtFile(path: string): Response {
  if (path === "/account/account.html") {
    return new Response(BUILT_PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  if (path === "/account/assets/account-abc.js") {
    return new Response("console.log(1)", { headers: { "Content-Type": "text/javascript" } });
  }
  return new Response("Not found", { status: 404 });
}

async function setup(sessionAgeMs = 0) {
  const host = `h${++hosts}.test`;
  const ORIGIN = `http://${host}`;
  const db = freshDb(
    "0000_better_auth.sql",
    "0001_app.sql",
    "0002_two_factor.sql",
    "0005_link.sql",
    "0006_link_secrets.sql",
    "0009_device.sql",
    "0007_passkey.sql",
    "0008_account_files.sql",
  );
  const env = {
    DATABASE: withAuthShape(db),
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-1234",
    ASSETS: { fetch: async (url: string) => builtFile(new URL(url).pathname) },
  } as unknown as Bindings;
  const now = new Date().toISOString();
  const made = new Date(Date.now() - sessionAgeMs).toISOString();
  await db
    .prepare(
      `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u1', 'U', 'u@example.com', 1, ?, ?)`,
    )
    .bind(now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO "session" (id, expiresAt, token, createdAt, updatedAt, userId) VALUES ('s1', ?, 'tok-1', ?, ?, 'u1')`,
    )
    .bind(new Date(Date.now() + 3_600_000).toISOString(), made, made)
    .run();
  const call = (path: string, init: RequestInit = {}) =>
    app.request(`${ORIGIN}/api/auth/passkey/${path}`, init, env);
  const signedIn = { Authorization: "Bearer tok-1" };
  const post = (path: string, body: unknown, headers: Record<string, string>) =>
    call(path, {
      method: "POST",
      headers: { "content-type": "application/json", Origin: ORIGIN, ...headers },
      body: JSON.stringify(body),
    });

  /** Adds the authenticator's passkey to the signed-in account. */
  async function register(device: Authenticator): Promise<Response> {
    const options = await call("generate-register-options", { headers: signedIn });
    expect(options.status).toBe(200);
    const { challenge } = (await options.json()) as { challenge: string };
    return post(
      "verify-registration",
      { response: device.create(challenge) },
      { ...signedIn, Cookie: cookies(options) },
    );
  }

  /** Signs in with the authenticator's passkey, with no session to begin with. */
  async function signIn(device: Authenticator, origin?: string): Promise<Response> {
    const options = await call("generate-authenticate-options");
    expect(options.status).toBe(200);
    const { challenge } = (await options.json()) as { challenge: string };
    return post(
      "verify-authentication",
      { response: device.get(challenge, origin) },
      { Cookie: cookies(options) },
    );
  }

  /** Any address on the server, as the signed-in account or as nobody. */
  const get = async (path: string, asAccount = true, bindings = env): Promise<Response> =>
    app.request(`${ORIGIN}${path}`, asAccount ? { headers: signedIn } : {}, bindings);

  /** The account space's address. */
  const accountPage = async (asAccount = true): Promise<Response> => get("/account", asAccount);

  /** What the account space reads, as the signed-in account. */
  const overview = async (): Promise<OverviewBody> =>
    (await (await get("/api/account/overview")).json()) as OverviewBody;

  /** A change to the account's sign-ins, from this server's own page unless told otherwise. */
  const change = async (
    what: "end" | "end-others",
    body: unknown,
    origin = ORIGIN,
    asAccount = true,
  ): Promise<Response> =>
    app.request(
      `${ORIGIN}/api/account/sign-ins/${what}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Origin: origin,
          ...(asAccount ? signedIn : {}),
        },
        body: JSON.stringify(body),
      },
      env,
    );

  /** One more sign-in for the account, made `daysAgo`, good for `daysLeft` more days. */
  async function signInAs(token: string, userAgent: string, daysAgo: number, daysLeft = 7) {
    const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    await db
      .prepare(
        `INSERT INTO "session" (id, expiresAt, token, createdAt, updatedAt, userAgent, userId) VALUES (?, ?, ?, ?, ?, ?, 'u1')`,
      )
      .bind(
        `s-${token}`,
        new Date(Date.now() + daysLeft * 86_400_000).toISOString(),
        token,
        at,
        at,
        userAgent,
      )
      .run();
  }

  /** A second account with a passkey and a sign-in of its own. */
  async function otherAccount() {
    const at = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u2', 'V', 'v@example.com', 1, ?, ?)`,
      )
      .bind(at, at)
      .run();
    await db
      .prepare(
        `INSERT INTO "passkey" (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp") VALUES ('theirs', 'k', 'u2', 'c', 0, 'singleDevice', 0)`,
      )
      .run();
    await db
      .prepare(
        `INSERT INTO "session" (id, expiresAt, token, createdAt, updatedAt, userId) VALUES ('s-theirs', ?, 'tok-theirs', ?, ?, 'u2')`,
      )
      .bind(new Date(Date.now() + 3_600_000).toISOString(), at, at)
      .run();
  }

  /** A change the account space asks for, from this server's own page unless told otherwise. */
  const account = async (
    what: string,
    body: unknown,
    origin = ORIGIN,
    asAccount = true,
  ): Promise<Response> =>
    app.request(
      `${ORIGIN}/api/account/${what}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Origin: origin,
          ...(asAccount ? signedIn : {}),
        },
        body: JSON.stringify(body),
      },
      env,
    );

  /** Asks the server to remove a passkey, as the signed-in account. */
  const remove = async (id: string, password?: string): Promise<Response> =>
    account("passkeys/remove", password === undefined ? { id } : { id, password });

  /** Gives the account a password to sign in with. */
  async function givePassword(password: string) {
    const at = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") VALUES ('a-pw', 'u1', 'credential', 'u1', ?, ?, ?)`,
      )
      .bind(await hashPassword(password), at, at)
      .run();
  }

  /** Links the account to a provider it can sign in with. */
  async function giveProvider(provider: string) {
    const at = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO "account" (id, "accountId", "providerId", "userId", "createdAt", "updatedAt") VALUES (?, 'ext-1', ?, 'u1', ?, ?)`,
      )
      .bind(`a-${provider}`, provider, at, at)
      .run();
  }

  /** The page a signed-in phone sees after scanning a handheld's code. */
  async function approve(): Promise<Response> {
    const started = await startLink(db, Date.now());
    return app.request(`${ORIGIN}/link/${started.id}`, { headers: signedIn }, env);
  }

  return {
    db,
    host,
    device: new Authenticator(ORIGIN),
    call,
    signedIn,
    register,
    signIn,
    approve,
    remove,
    env,
    get,
    accountPage,
    overview,
    change,
    signInAs,
    otherAccount,
    account,
    givePassword,
    giveProvider,
  };
}

describe("passkeys", () => {
  it("names this server's host when no name is set, as in local dev", async () => {
    const { host, call, signedIn } = await setup();
    const res = await call("generate-register-options", { headers: signedIn });
    const options = (await res.json()) as { rp: { id: string; name: string } };
    expect(options.rp).toEqual({ id: host, name: "bootible" });
  });

  it("will not start making one for a person who is not signed in", async () => {
    const { call } = await setup();
    expect((await call("generate-register-options")).status).toBe(401);
  });

  it("will not start making one from a sign-in more than a day old", async () => {
    const { call, signedIn } = await setup(25 * 3_600_000);
    expect((await call("generate-register-options", { headers: signedIn })).status).toBe(403);
  });

  it("saves a passkey against the signed-in account", async () => {
    const { db, device, register } = await setup();
    const res = await register(device);
    expect(res.status).toBe(200);
    const row = await db
      .prepare(`SELECT "userId", "credentialID", "counter", "deviceType" FROM "passkey"`)
      .first<Record<string, unknown>>();
    expect(row).toMatchObject({
      userId: "u1",
      credentialID: b64u(Buffer.from("a-test-credential-id-of-32-bytes")),
      deviceType: "singleDevice",
    });
  });

  it("signs the account in with that passkey, and gives a session cookie", async () => {
    const { db, device, register, signIn } = await setup();
    await register(device);
    const res = await signIn(device);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { id: string; email: string } };
    expect(body.user).toMatchObject({ id: "u1", email: "u@example.com" });
    expect(cookies(res)).toContain("session_token=");
    const sessions = await db.prepare(`SELECT id FROM "session" WHERE "userId" = 'u1'`).all();
    expect(sessions.results).toHaveLength(2);
  });

  it("refuses a passkey the account never added", async () => {
    const { device, signIn } = await setup();
    expect((await signIn(device)).status).toBe(401);
  });

  it("refuses a passkey used from a page on another address", async () => {
    const { device, register, signIn } = await setup();
    await register(device);
    const res = await signIn(device, "https://other.example");
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(cookies(res)).not.toContain("session_token=");
  });

  it("offers to add one on the approve page after a recent sign-in", async () => {
    const { approve } = await setup();
    const html = await (await approve()).text();
    expect(html).toContain("Allow this device?");
    expect(html).toContain('<div id="passkey-offer" hidden');
  });

  it("links to the account space's passkeys after a sign-in the server would find too old", async () => {
    const { approve } = await setup(23.5 * 3_600_000);
    const html = await (await approve()).text();
    expect(html).toContain("Allow this device?");
    expect(html).toContain('<div id="passkey-offer" hidden');
    expect(html).toContain('<a class="button primary" href="/account#passkeys">Add a passkey</a>');
    expect(html).not.toContain('id="passkey-add"');
  });

  it("removes the passkey when the account's user is deleted", async () => {
    const { db, device, register } = await setup();
    await register(device);
    await db.prepare("PRAGMA foreign_keys = ON").run();
    await db.prepare(`DELETE FROM "user" WHERE id = 'u1'`).run();
    const left = await db.prepare(`SELECT id FROM "passkey"`).all();
    expect(left.results).toHaveLength(0);
  });
});

describe("GET /account", () => {
  it("is the sign-in page for a person who is not signed in, and comes back here", async () => {
    const { accountPage } = await setup();
    const res = await accountPage(false);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Sign in to bootible");
    expect(html).toContain('data-next="/account"');
    expect(html).not.toContain(BUILT_PAGE);
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
    expect(html).toContain(`<script nonce="${nonce}">`);
  });

  it("is the built page for a signed-in person, private and allowed only its own files and the analytics", async () => {
    const { accountPage } = await setup();
    const res = await accountPage();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(BUILT_PAGE);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; form-action 'none'; base-uri 'none'",
    );
  });

  it("says the page is not part of the build when it was not built", async () => {
    const { get, env } = await setup();
    const res = await get("/account", true, { ...env, ASSETS: undefined } as unknown as Bindings);
    expect(res.status).toBe(503);
  });

  it("serves the page's files to anyone, to be kept for good", async () => {
    const { get } = await setup();
    const res = await get("/account/assets/account-abc.js", false);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("console.log(1)");
    expect(res.headers.get("Content-Type")).toBe("text/javascript");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect((await get("/account/assets/nope.js", false)).status).toBe(404);
  });

  it("sends the old passkeys address to the passkeys section", async () => {
    const { get } = await setup();
    const res = await get("/passkeys", false);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/account#passkeys");
  });
});

interface OverviewBody {
  email: string;
  hasPassword: boolean;
  twoFactor: boolean;
  syncPassphrase: boolean;
  canAddPasskey: boolean;
  providers: { id: string; linked: boolean }[];
  passkeys: { id: string; name: string | null; synced: boolean; createdAt: string | null }[];
  signIns: {
    id: string;
    device: string;
    current: boolean;
    startedAt: string;
    lastUsedAt: string;
  }[];
}

describe("GET /api/account/overview", () => {
  it("refuses a person who is not signed in", async () => {
    const { get } = await setup();
    expect((await get("/api/account/overview", false)).status).toBe(401);
  });

  it("names the account and says a passkey can be added from a recent sign-in", async () => {
    const { overview } = await setup();
    const body = await overview();
    expect(body.email).toBe("u@example.com");
    expect(body.canAddPasskey).toBe(true);
    expect(body.passkeys).toEqual([]);
  });

  it("still answers a sign-in over a day old, and says a passkey can't be added from it", async () => {
    const { overview } = await setup(30 * 3_600_000);
    const body = await overview();
    expect(body.canAddPasskey).toBe(false);
    expect(body.signIns).toHaveLength(1);
  });

  it("lists a passkey the account added, without its key", async () => {
    const { db, device, register, get } = await setup();
    await register(device);
    const row = await db
      .prepare(`SELECT "id", "publicKey" FROM "passkey"`)
      .first<{ id: string; publicKey: string }>();
    const text = await (await get("/api/account/overview")).text();
    const body = JSON.parse(text) as OverviewBody;
    expect(body.passkeys).toHaveLength(1);
    expect(body.passkeys[0]).toMatchObject({ id: row?.id, name: null, synced: false });
    expect(text).not.toContain(row?.publicKey ?? "no key");
  });

  it("does not list another account's passkey or sign-in", async () => {
    const { overview, otherAccount } = await setup();
    await otherAccount();
    const body = await overview();
    expect(body.passkeys).toEqual([]);
    expect(body.signIns).toHaveLength(1);
  });

  it("lists the sign-ins by device, this one first, and never a token", async () => {
    const { get, signInAs } = await setup();
    await signInAs("tok-phone", PHONE, 2);
    await signInAs("tok-app", "node", 5);
    const text = await (await get("/api/account/overview")).text();
    const body = JSON.parse(text) as OverviewBody;
    expect(body.signIns.map((s) => [s.device, s.current])).toEqual([
      ["Unknown device", true],
      ["Safari on iPhone", false],
      ["The bootible app", false],
    ]);
    expect(body.signIns[1]?.id).toBe(await signInId("tok-phone"));
    expect(text).not.toContain("tok-");
  });

  it("leaves out a sign-in that has run out", async () => {
    const { overview, signInAs } = await setup();
    await signInAs("tok-old", PHONE, 40, -1);
    expect((await overview()).signIns).toHaveLength(1);
  });
});

describe("ending a sign-in", () => {
  const tokens = async (db: ReturnType<typeof freshDb>) =>
    (
      await db.prepare(`SELECT token FROM "session" ORDER BY token`).all<{ token: string }>()
    ).results.map((r) => r.token);

  it("ends the one asked for and leaves the rest", async () => {
    const { db, change, signInAs } = await setup();
    await signInAs("tok-phone", PHONE, 2);
    await signInAs("tok-app", "node", 5);
    const res = await change("end", { id: await signInId("tok-phone") });
    expect(res.status).toBe(200);
    expect(await tokens(db)).toEqual(["tok-1", "tok-app"]);
  });

  it("does not end the sign-in that asked", async () => {
    const { db, change } = await setup();
    expect((await change("end", { id: await signInId("tok-1") })).status).toBe(409);
    expect(await tokens(db)).toEqual(["tok-1"]);
  });

  it("knows nothing of another account's sign-in, or of an id it never gave", async () => {
    const { db, change, otherAccount } = await setup();
    await otherAccount();
    expect((await change("end", { id: await signInId("tok-theirs") })).status).toBe(404);
    expect((await change("end", { id: "nope" })).status).toBe(404);
    expect((await change("end", {})).status).toBe(404);
    expect(await tokens(db)).toEqual(["tok-1", "tok-theirs"]);
  });

  it("ends every other sign-in, and keeps this one and other accounts'", async () => {
    const { db, change, signInAs, otherAccount } = await setup();
    await signInAs("tok-phone", PHONE, 2);
    await signInAs("tok-app", "node", 5);
    await otherAccount();
    const res = await change("end-others", {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ended: 2 });
    expect(await tokens(db)).toEqual(["tok-1", "tok-theirs"]);
  });

  it("refuses a change asked for from another site's page", async () => {
    const { db, change, signInAs } = await setup();
    await signInAs("tok-phone", PHONE, 2);
    const id = await signInId("tok-phone");
    expect((await change("end", { id }, "https://elsewhere.example")).status).toBe(403);
    expect((await change("end-others", {}, "https://elsewhere.example")).status).toBe(403);
    expect(await tokens(db)).toEqual(["tok-1", "tok-phone"]);
  });

  it("refuses a person who is not signed in", async () => {
    const { change } = await setup();
    expect((await change("end", { id: "x" }, undefined, false)).status).toBe(401);
    expect((await change("end-others", {}, undefined, false)).status).toBe(401);
  });
});

describe("removing a passkey", () => {
  it("takes the passkey away when the account's password is given, and it no longer signs in", async () => {
    const { db, device, register, remove, signIn, givePassword } = await setup();
    await givePassword("correct horse");
    await register(device);
    const row = await db.prepare(`SELECT "id" FROM "passkey"`).first<{ id: string }>();
    expect((await remove(row?.id ?? "", "correct horse")).status).toBe(200);
    expect((await db.prepare(`SELECT "id" FROM "passkey"`).all()).results).toHaveLength(0);
    expect((await signIn(device)).status).toBe(401);
  });

  it.each([
    ["the wrong password", "not it"],
    ["no password", ""],
  ])("refuses with %s, and keeps the passkey", async (_name, password) => {
    const { db, device, register, remove, givePassword } = await setup();
    await givePassword("correct horse");
    await register(device);
    const row = await db.prepare(`SELECT "id" FROM "passkey"`).first<{ id: string }>();
    const res = await remove(row?.id ?? "", password);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "wrong_password" });
    expect((await db.prepare(`SELECT "id" FROM "passkey"`).all()).results).toHaveLength(1);
  });

  it("refuses to remove the only way in to an account with no password and no provider", async () => {
    const { db, device, register, remove } = await setup();
    await register(device);
    const row = await db.prepare(`SELECT "id" FROM "passkey"`).first<{ id: string }>();
    const res = await remove(row?.id ?? "");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "last_way_in" });
    expect((await db.prepare(`SELECT "id" FROM "passkey"`).all()).results).toHaveLength(1);
  });

  it("removes one of two passkeys from an account with no password, signed in today", async () => {
    const { db, device, register, remove } = await setup();
    await register(device);
    await db
      .prepare(
        `INSERT INTO "passkey" (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp") VALUES ('second', 'k', 'u1', 'c2', 0, 'singleDevice', 0)`,
      )
      .run();
    expect((await remove("second")).status).toBe(200);
    expect((await db.prepare(`SELECT "id" FROM "passkey"`).all()).results).toHaveLength(1);
  });

  it("removes the only passkey from an account that signs in with a provider", async () => {
    const { db, device, register, remove, giveProvider } = await setup();
    await giveProvider("github");
    await register(device);
    const row = await db.prepare(`SELECT "id" FROM "passkey"`).first<{ id: string }>();
    expect((await remove(row?.id ?? "")).status).toBe(200);
  });

  it("asks an account with no password to sign in again when its sign-in is over a day old", async () => {
    const { db, remove, giveProvider } = await setup(25 * 3_600_000);
    await giveProvider("github");
    await db
      .prepare(
        `INSERT INTO "passkey" (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp") VALUES ('mine', 'k', 'u1', 'c1', 0, 'singleDevice', 0)`,
      )
      .run();
    const res = await remove("mine");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "stale" });
  });

  it("refuses another account's passkey, a page on another site, and nobody", async () => {
    const { db, remove, otherAccount, account } = await setup();
    await otherAccount();
    expect((await remove("theirs")).status).toBe(404);
    expect(
      (await account("passkeys/remove", { id: "theirs" }, "https://evil.example")).status,
    ).toBe(403);
    expect((await account("passkeys/remove", { id: "theirs" }, undefined, false)).status).toBe(401);
    expect((await db.prepare(`SELECT "id" FROM "passkey"`).all()).results).toHaveLength(1);
  });

  it("no longer answers the account system's own removal call, which asks for no proof", async () => {
    const { db, device, register, call, signedIn } = await setup();
    await register(device);
    const row = await db.prepare(`SELECT "id" FROM "passkey"`).first<{ id: string }>();
    const res = await call("delete-passkey", {
      method: "POST",
      headers: { "content-type": "application/json", ...signedIn },
      body: JSON.stringify({ id: row?.id }),
    });
    expect(res.status).toBe(404);
    expect((await db.prepare(`SELECT "id" FROM "passkey"`).all()).results).toHaveLength(1);
  });
});

describe("the account's password", () => {
  it("is reported by the overview, with whether two-factor is on", async () => {
    const { db, overview, givePassword } = await setup();
    expect(await overview()).toMatchObject({ hasPassword: false, twoFactor: false });
    await givePassword("correct horse");
    await db.prepare(`UPDATE "user" SET "twoFactorEnabled" = 1 WHERE id = 'u1'`).run();
    expect(await overview()).toMatchObject({ hasPassword: true, twoFactor: true });
  });

  it("is set on an account that has none, and then signs the account in", async () => {
    const { account, overview, host, env } = await setup();
    expect((await account("password/set", { newPassword: "correct horse" })).status).toBe(200);
    expect((await overview()).hasPassword).toBe(true);
    const signIn = await app.request(
      `http://${host}/api/auth/sign-in/email`,
      {
        method: "POST",
        headers: { "content-type": "application/json", Origin: `http://${host}` },
        body: JSON.stringify({ email: "u@example.com", password: "correct horse" }),
      },
      env,
    );
    expect(signIn.status).toBe(200);
  });

  it("is not set when it is too short", async () => {
    const { account, overview } = await setup();
    const res = await account("password/set", { newPassword: "short" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "weak" });
    expect((await overview()).hasPassword).toBe(false);
  });

  it("is not set over one the account already has", async () => {
    const { account, givePassword } = await setup();
    await givePassword("correct horse");
    const res = await account("password/set", { newPassword: "another horse" });
    expect(res.status).toBe(409);
  });

  it("is not set from a sign-in over a day old, a page on another site, or by nobody", async () => {
    const old = await setup(25 * 3_600_000);
    const stale = await old.account("password/set", { newPassword: "correct horse" });
    expect(stale.status).toBe(403);
    expect(await stale.json()).toEqual({ error: "stale" });

    const { account, overview } = await setup();
    const body = { newPassword: "correct horse" };
    expect((await account("password/set", body, "https://evil.example")).status).toBe(403);
    expect((await account("password/set", body, undefined, false)).status).toBe(401);
    expect((await overview()).hasPassword).toBe(false);
  });

  it("is changed with the current one, which ends every other sign-in", async () => {
    const { db, host, env, signedIn, givePassword, signInAs } = await setup();
    await givePassword("correct horse");
    await signInAs("tok-phone", PHONE, 3);
    const change = (currentPassword: string) =>
      app.request(
        `http://${host}/api/auth/change-password`,
        {
          method: "POST",
          headers: { "content-type": "application/json", Origin: `http://${host}`, ...signedIn },
          body: JSON.stringify({
            currentPassword,
            newPassword: "battery staple",
            revokeOtherSessions: true,
          }),
        },
        env,
      );
    const wrong = await change("not it");
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { code?: string }).code).toBe("INVALID_PASSWORD");

    expect((await change("correct horse")).status).toBe(200);
    const left = await db.prepare(`SELECT "token" FROM "session"`).all<{ token: string }>();
    expect(left.results).toHaveLength(1);
    expect(left.results[0]?.token).not.toBe("tok-phone");
  });
});

describe("two-factor, as the account space uses it", () => {
  it("turns on with the password and a code, answers a wrong code 401 INVALID_CODE, and makes new backup codes", async () => {
    const { db, host, env, givePassword } = await setup();
    await givePassword("correct horse");
    // Confirming the first code replaces the sign-in, so the token in hand changes.
    let token = "tok-1";
    const as = () => ({ Authorization: `Bearer ${token}` });
    const twoFactor = (path: string, body: unknown) =>
      app.request(
        `http://${host}/api/auth/two-factor/${path}`,
        {
          method: "POST",
          headers: { "content-type": "application/json", Origin: `http://${host}`, ...as() },
          body: JSON.stringify(body),
        },
        env,
      );
    const overview = async () =>
      (await (
        await app.request(`http://${host}/api/account/overview`, { headers: as() }, env)
      ).json()) as OverviewBody;

    const refused = await twoFactor("enable", { password: "not it" });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { code?: string }).code).toBe("INVALID_PASSWORD");

    const started = await twoFactor("enable", { password: "correct horse" });
    expect(started.status).toBe(200);
    const { totpURI, backupCodes } = (await started.json()) as {
      totpURI: string;
      backupCodes: string[];
    };
    expect(backupCodes.length).toBeGreaterThan(0);
    expect((await overview()).twoFactor).toBe(false);

    // The address carries the key in base32; the code is made from the key itself.
    const key = new TextDecoder().decode(
      base32.decode(new URL(totpURI).searchParams.get("secret") ?? ""),
    );
    const right = await createOTP(key, { digits: 6, period: 30 }).totp();
    const wrongCode = right === "000000" ? "000001" : "000000";
    const wrong = await twoFactor("verify-totp", { code: wrongCode });
    expect(wrong.status).toBe(401);
    expect(((await wrong.json()) as { code?: string }).code).toBe("INVALID_CODE");

    const confirmed = await twoFactor("verify-totp", { code: right });
    expect(confirmed.status).toBe(200);
    const sessions = await db.prepare(`SELECT "token" FROM "session"`).all<{ token: string }>();
    expect(sessions.results).toHaveLength(1);
    token = sessions.results[0]?.token ?? "";
    expect(token).not.toBe("tok-1");
    expect((await overview()).twoFactor).toBe(true);

    const fresh = await twoFactor("generate-backup-codes", { password: "correct horse" });
    expect(fresh.status).toBe(200);
    const next = ((await fresh.json()) as { backupCodes: string[] }).backupCodes;
    expect(next).not.toEqual(backupCodes);

    expect((await twoFactor("disable", { password: "correct horse" })).status).toBe(200);
    // Turning it off replaces the sign-in again.
    const after = await db.prepare(`SELECT "token" FROM "session"`).all<{ token: string }>();
    expect(after.results).toHaveLength(1);
    token = after.results[0]?.token ?? "";
    expect((await overview()).twoFactor).toBe(false);
  });
});

describe("changing the account's email address", () => {
  /** Catches what would go to the email service; nothing leaves the test. */
  function catchEmails(env: Bindings) {
    (env as { RESEND_API_KEY?: string }).RESEND_API_KEY = "re_test";
    const sent: { to: string; subject: string; html: string }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string));
      return new Response("{}", { status: 200 });
    });
    return sent;
  }
  afterEach(() => vi.unstubAllGlobals());

  const emailOf = async (db: Awaited<ReturnType<typeof setup>>["db"], id = "u1") =>
    (
      await db
        .prepare(`SELECT "email" FROM "user" WHERE id = ?`)
        .bind(id)
        .first<{ email: string }>()
    )?.email;
  /** The address inside an email's button. */
  const linkIn = (html: string) => (/href="([^"]+)"/.exec(html)?.[1] ?? "").replace(/&amp;/g, "&");

  it("sends a link to the new address, tells the old one, and changes nothing until the link is opened", async () => {
    const { db, host, env, account, givePassword } = await setup();
    await givePassword("correct horse");
    const sent = catchEmails(env);
    const res = await account("email/change", {
      newEmail: " New@Example.com ",
      password: "correct horse",
    });
    expect(res.status).toBe(200);
    expect(await emailOf(db)).toBe("u@example.com");

    expect(sent.map((m) => [m.to, m.subject])).toEqual([
      ["new@example.com", "Confirm your new bootible email"],
      ["u@example.com", "Your bootible email is being changed"],
    ]);
    expect(sent[1]?.html).toContain("new@example.com");
    expect(linkIn(sent[1]?.html ?? "")).toBe(`http://${host}/account`);

    const link = linkIn(sent[0]?.html ?? "");
    expect(new URL(link).searchParams.get("callbackURL")).toBe("/account?changed=email");
    const opened = await app.request(link, {}, env);
    expect(opened.status).toBe(302);
    expect(opened.headers.get("Location")).toBe("/account?changed=email");
    expect(await emailOf(db)).toBe("new@example.com");
  });

  it("keeps a new account's verification email as it was", async () => {
    const { host, env } = await setup();
    const sent = catchEmails(env);
    await app.request(
      `http://${host}/api/auth/sign-up/email`,
      {
        method: "POST",
        headers: { "content-type": "application/json", Origin: `http://${host}` },
        body: JSON.stringify({ name: "N", email: "fresh@example.com", password: "correct horse" }),
      },
      env,
    );
    expect(sent.map((m) => [m.to, m.subject])).toEqual([
      ["fresh@example.com", "Verify your bootible email"],
    ]);
    expect(new URL(linkIn(sent[0]?.html ?? "")).searchParams.get("callbackURL")).toBe("/verified");
  });

  it.each([
    ["the wrong password", "not it"],
    ["no password", ""],
  ])("refuses with %s, and sends nothing", async (_name, password) => {
    const { env, account, givePassword } = await setup();
    await givePassword("correct horse");
    const sent = catchEmails(env);
    const res = await account("email/change", { newEmail: "new@example.com", password });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "wrong_password" });
    expect(sent).toEqual([]);
  });

  it.each([
    ["not an address", "nope", "invalid_email"],
    ["an address with a space", "a b@example.com", "invalid_email"],
    ["the address it has, in other letters", "U@Example.com", "same_email"],
  ])("refuses %s", async (_name, newEmail, error) => {
    const { env, account } = await setup();
    const sent = catchEmails(env);
    const res = await account("email/change", { newEmail });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(sent).toEqual([]);
  });

  it("takes a sign-in made today as proof on an account with no password, and no older one", async () => {
    const today = await setup();
    const sent = catchEmails(today.env);
    expect((await today.account("email/change", { newEmail: "new@example.com" })).status).toBe(200);
    expect(sent).toHaveLength(2);

    const old = await setup(25 * 3_600_000);
    const stale = await old.account("email/change", { newEmail: "new@example.com" });
    expect(stale.status).toBe(403);
    expect(await stale.json()).toEqual({ error: "stale" });
  });

  it("answers the same for an address another account has, sends it no link, and still tells the old address", async () => {
    const { db, env, account, otherAccount } = await setup();
    await otherAccount();
    const sent = catchEmails(env);
    const res = await account("email/change", { newEmail: "v@example.com" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sent.map((m) => m.to)).toEqual(["u@example.com"]);
    expect(await emailOf(db)).toBe("u@example.com");
    expect(await emailOf(db, "u2")).toBe("v@example.com");
  });

  it("refuses a page on another site, nobody, and the account system's own call", async () => {
    const { host, env, account, signedIn } = await setup();
    const sent = catchEmails(env);
    const body = { newEmail: "new@example.com" };
    expect((await account("email/change", body, "https://evil.example")).status).toBe(403);
    expect((await account("email/change", body, undefined, false)).status).toBe(401);
    const raw = await app.request(
      `http://${host}/api/auth/change-email`,
      {
        method: "POST",
        headers: { "content-type": "application/json", Origin: `http://${host}`, ...signedIn },
        body: JSON.stringify(body),
      },
      env,
    );
    expect(raw.status).toBe(404);
    expect(sent).toEqual([]);
  });
});

describe("other ways to sign in", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** An account on a server that offers GitHub. Set before the first request. */
  async function withGitHub(sessionAgeMs = 0) {
    const made = await setup(sessionAgeMs);
    Object.assign(made.env, { GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" });
    return made;
  }

  /** Stands in for GitHub: any code is good, and the account has this email. */
  function gitHubSays(email: string) {
    vi.stubGlobal("fetch", async (url: string | URL | Request) => {
      const to = String(url instanceof Request ? url.url : url);
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      if (to.startsWith("https://github.com/login/oauth/access_token")) {
        return json({ access_token: "gh-token", token_type: "bearer", scope: "user:email" });
      }
      if (to === "https://api.github.com/user") return json({ id: 4242, login: "u", email });
      if (to === "https://api.github.com/user/emails") {
        return json([{ email, primary: true, verified: true }]);
      }
      return new Response("not stubbed", { status: 500 });
    });
  }

  const linkedTo = async (db: Awaited<ReturnType<typeof setup>>["db"]) =>
    (
      await db
        .prepare(`SELECT "providerId" FROM "account" WHERE "userId" = 'u1' ORDER BY "providerId"`)
        .all<{ providerId: string }>()
    ).results.map((r) => r.providerId);

  it("lists what the server offers and what the account is linked to, in one order", async () => {
    const { overview, giveProvider } = await withGitHub();
    await giveProvider("twitch");
    expect((await overview()).providers).toEqual([
      { id: "github", linked: false },
      { id: "twitch", linked: true },
    ]);
    expect((await (await setup()).overview()).providers).toEqual([]);
  });

  it("sends the page to the provider, and links the account when it comes back", async () => {
    const { db, host, env, account, signedIn } = await withGitHub();
    gitHubSays("U@Example.com");
    const res = await account("providers/link", { provider: "github" });
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };
    const to = new URL(url);
    expect(`${to.origin}${to.pathname}`).toBe("https://github.com/login/oauth/authorize");
    expect(to.searchParams.get("redirect_uri")).toBe(`http://${host}/api/auth/callback/github`);
    expect(await linkedTo(db)).toEqual([]);

    const back = await app.request(
      `http://${host}/api/auth/callback/github?code=abc&state=${to.searchParams.get("state")}`,
      { headers: { ...signedIn, Cookie: cookies(res) } },
      env,
    );
    expect(back.status).toBe(302);
    expect(back.headers.get("Location")).toBe("/account#providers");
    expect(await linkedTo(db)).toEqual(["github"]);
  });

  it("does not link a provider account under another email address, and says why", async () => {
    const { db, host, env, account, signedIn } = await withGitHub();
    gitHubSays("someone-else@example.com");
    const res = await account("providers/link", { provider: "github" });
    const state = new URL(((await res.json()) as { url: string }).url).searchParams.get("state");
    const back = await app.request(
      `http://${host}/api/auth/callback/github?code=abc&state=${state}`,
      { headers: { ...signedIn, Cookie: cookies(res) } },
      env,
    );
    expect(back.status).toBe(302);
    const where = new URL(back.headers.get("Location") ?? "", `http://${host}`);
    expect(where.pathname).toBe("/account");
    expect(where.searchParams.get("error")).toBe("email_doesn't_match");
    expect(await linkedTo(db)).toEqual([]);
  });

  it("asks for the password before going anywhere", async () => {
    const { account, givePassword } = await withGitHub();
    await givePassword("correct horse");
    for (const password of ["not it", ""]) {
      const res = await account("providers/link", { provider: "github", password });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "wrong_password" });
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    const ok = await account("providers/link", { provider: "github", password: "correct horse" });
    expect(ok.status).toBe(200);
  });

  it("refuses a provider the server does not offer, one already linked, and an old sign-in", async () => {
    const { account, giveProvider } = await withGitHub();
    expect((await account("providers/link", { provider: "google" })).status).toBe(404);
    expect((await account("providers/link", { provider: "gitlab" })).status).toBe(404);
    expect((await account("providers/link", {})).status).toBe(404);
    await giveProvider("github");
    const again = await account("providers/link", { provider: "github" });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_linked" });

    const old = await withGitHub(25 * 3_600_000);
    const stale = await old.account("providers/link", { provider: "github" });
    expect(stale.status).toBe(403);
    expect(await stale.json()).toEqual({ error: "stale" });
  });

  it("unlinks a provider with the password, and leaves the password to sign in with", async () => {
    const { db, account, givePassword, giveProvider } = await setup();
    await givePassword("correct horse");
    await giveProvider("google");
    const wrong = await account("providers/unlink", { provider: "google", password: "not it" });
    expect(wrong.status).toBe(403);
    expect(await wrong.json()).toEqual({ error: "wrong_password" });
    expect(await linkedTo(db)).toEqual(["credential", "google"]);

    const res = await account("providers/unlink", {
      provider: "google",
      password: "correct horse",
    });
    expect(res.status).toBe(200);
    expect(await linkedTo(db)).toEqual(["credential"]);
  });

  it("refuses to unlink the only way in, and unlinks once there is another", async () => {
    const { db, device, register, account, giveProvider } = await setup();
    await giveProvider("google");
    const only = await account("providers/unlink", { provider: "google" });
    expect(only.status).toBe(409);
    expect(await only.json()).toEqual({ error: "last_way_in" });
    expect(await linkedTo(db)).toEqual(["google"]);

    expect((await register(device)).status).toBe(200);
    expect((await account("providers/unlink", { provider: "google" })).status).toBe(200);
    expect(await linkedTo(db)).toEqual([]);
  });

  it("unlinks one of two providers on an account with nothing else", async () => {
    const { db, account, giveProvider } = await setup();
    await giveProvider("google");
    await giveProvider("discord");
    expect((await account("providers/unlink", { provider: "google" })).status).toBe(200);
    expect(await linkedTo(db)).toEqual(["discord"]);
    expect((await account("providers/unlink", { provider: "discord" })).status).toBe(409);
  });

  it("refuses to unlink one that is not linked, with an old sign-in, or the password itself", async () => {
    const { account, givePassword, giveProvider } = await setup();
    await givePassword("correct horse");
    await giveProvider("google");
    const body = { password: "correct horse" };
    expect((await account("providers/unlink", { ...body, provider: "github" })).status).toBe(404);
    expect((await account("providers/unlink", { ...body, provider: "credential" })).status).toBe(
      404,
    );

    const old = await setup(25 * 3_600_000);
    await old.giveProvider("google");
    await old.giveProvider("discord");
    const stale = await old.account("providers/unlink", { provider: "google" });
    expect(stale.status).toBe(403);
    expect(await stale.json()).toEqual({ error: "stale" });
  });

  it("refuses a page on another site, nobody, and the account system's own calls", async () => {
    const { db, host, env, account, signedIn, giveProvider } = await withGitHub();
    await giveProvider("google");
    await giveProvider("discord");
    for (const [what, body] of [
      ["providers/link", { provider: "github" }],
      ["providers/unlink", { provider: "google" }],
    ] as const) {
      expect((await account(what, body, "https://evil.example")).status).toBe(403);
      expect((await account(what, body, undefined, false)).status).toBe(401);
    }
    for (const [path, body] of [
      ["link-social", { provider: "github" }],
      ["unlink-account", { providerId: "google" }],
    ] as const) {
      const raw = await app.request(
        `http://${host}/api/auth/${path}`,
        {
          method: "POST",
          headers: { "content-type": "application/json", Origin: `http://${host}`, ...signedIn },
          body: JSON.stringify(body),
        },
        env,
      );
      expect(raw.status).toBe(404);
    }
    expect(await linkedTo(db)).toEqual(["discord", "google"]);
  });
});

describe("deleting the account", () => {
  /** Every table that can hold something of an account's, and the column that says whose. */
  const HELD: readonly [table: string, column: string][] = [
    ["user", "id"],
    ["session", "userId"],
    ["account", "userId"],
    ["passkey", "userId"],
    ["twoFactor", "userId"],
    ["profile", "account_id"],
    ["account_keys", "account_id"],
    ["account_file", "account_id"],
    ["link_request", "account_id"],
    ["link_token", "account_id"],
    ["link_secret", "account_id"],
    ["verification", "value"],
  ];

  /** How many rows each table holds for an account. */
  async function holds(db: Awaited<ReturnType<typeof setup>>["db"], id: string) {
    const counts: Record<string, number> = {};
    for (const [table, column] of HELD) {
      const row = await db
        .prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE "${column}" = ?`)
        .bind(id)
        .first<{ n: number }>();
      counts[table] = row?.n ?? 0;
    }
    return counts;
  }

  /** An account with something in every table, and a second account beside it. */
  async function full(sessionAgeMs = 0) {
    const made = await setup(sessionAgeMs);
    const { db } = made;
    await made.otherAccount();
    await made.giveProvider("google");
    await made.signInAs("tok-phone", PHONE, 1);
    // Put there directly: the server takes no new passkey from an old sign-in.
    await db
      .prepare(
        `INSERT INTO "passkey" (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp") VALUES ('mine', 'k', 'u1', 'c1', 0, 'singleDevice', 0)`,
      )
      .run();
    const at = Date.now();
    const later = at + 600_000;
    const soon = new Date(later).toISOString();
    for (const id of ["u1", "u2"]) {
      await db
        .prepare(
          "INSERT INTO account_file (account_id, id, ref, size, info_enc, updated_at) VALUES (?, 'apk-x', 'r', 1, 'sealed', ?)",
        )
        .bind(id, at)
        .run();
      await db
        .prepare(
          `INSERT INTO profile (account_id, id, name, ui_json, secrets_enc, updated_at) VALUES (?, 'p', 'Deck', '{}', 'sealed', ?)`,
        )
        .bind(id, at)
        .run();
      await db
        .prepare(
          `INSERT INTO account_keys (account_id, kdf, params_json, passphrase_salt, recovery_salt, wrapped_by_passphrase, wrapped_by_recovery, updated_at) VALUES (?, 'argon2id', '{}', 's', 'r', 'wp', 'wr', ?)`,
        )
        .bind(id, at)
        .run();
      await db
        .prepare(
          `INSERT INTO "twoFactor" (id, secret, "backupCodes", "userId") VALUES (?, 'sec', 'codes', ?)`,
        )
        .bind(`tf-${id}`, id)
        .run();
      await db
        .prepare(
          `INSERT INTO link_request (id, code, secret_hash, status, account_id, expires_at) VALUES (?, 'c', 'h', 'approved', ?, ?)`,
        )
        .bind(`lr-${id}`, id, later)
        .run();
      await db
        .prepare(`INSERT INTO link_token (token_hash, account_id, expires_at) VALUES (?, ?, ?)`)
        .bind(`lt-${id}`, id, later)
        .run();
      await db
        .prepare(
          `INSERT INTO link_secret (request_id, account_id, secret_hash, bundle, expires_at) VALUES (?, ?, 'h', 'b', ?)`,
        )
        .bind(`ls-${id}`, id, later)
        .run();
      await db
        .prepare(
          `INSERT INTO verification (id, identifier, value, "expiresAt", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(`v-${id}`, `reset-password:${id}`, id, soon, soon, soon)
        .run();
    }
    return made;
  }

  /** Asks the server to delete the account, from its own page unless told otherwise. */
  const destroy = (
    made: Awaited<ReturnType<typeof setup>>,
    body: unknown,
    origin = `http://${made.host}`,
    asAccount = true,
  ) =>
    app.request(
      `http://${made.host}/api/account`,
      {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          Origin: origin,
          ...(asAccount ? made.signedIn : {}),
        },
        body: JSON.stringify(body),
      },
      made.env,
    );

  it("removes everything held for the account, and nothing of anyone else's", async () => {
    const made = await full();
    await made.givePassword("correct horse");
    const before = await holds(made.db, "u1");
    // Something in every table, or this proves nothing.
    expect(Object.entries(before).filter(([, n]) => n === 0)).toEqual([]);
    const theirs = await holds(made.db, "u2");

    const res = await destroy(made, { password: "correct horse" });
    expect(res.status).toBe(200);
    expect(await holds(made.db, "u1")).toEqual(
      Object.fromEntries(HELD.map(([table]) => [table, 0])),
    );
    expect(await holds(made.db, "u2")).toEqual(theirs);

    // The sign-in that asked is gone with the rest.
    expect((await made.get("/api/account/overview")).status).toBe(401);
    expect(await (await made.accountPage()).text()).not.toBe(BUILT_PAGE);
  });

  it.each([
    ["the wrong password", { password: "not it" }],
    ["no password", {}],
  ])("deletes nothing with %s", async (_name, body) => {
    const made = await full();
    await made.givePassword("correct horse");
    const before = await holds(made.db, "u1");
    const res = await destroy(made, body);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "wrong_password" });
    expect(await holds(made.db, "u1")).toEqual(before);
  });

  it("takes a sign-in made today as proof on an account with no password, and no older one", async () => {
    const today = await full();
    expect((await destroy(today, {})).status).toBe(200);
    expect((await holds(today.db, "u1")).user).toBe(0);

    const old = await full(25 * 3_600_000);
    const before = await holds(old.db, "u1");
    const stale = await destroy(old, {});
    expect(stale.status).toBe(403);
    expect(await stale.json()).toEqual({ error: "stale" });
    expect(await holds(old.db, "u1")).toEqual(before);
  });

  it("refuses a page on another site and nobody, and deletes nothing", async () => {
    const made = await full();
    const before = await holds(made.db, "u1");
    expect((await destroy(made, {}, "https://evil.example")).status).toBe(403);
    expect((await destroy(made, {}, undefined, false)).status).toBe(401);
    expect(await holds(made.db, "u1")).toEqual(before);
  });

  it("lets the same email address make a new account afterwards", async () => {
    const made = await full();
    expect((await destroy(made, {})).status).toBe(200);
    const again = await app.request(
      `http://${made.host}/api/auth/sign-up/email`,
      {
        method: "POST",
        headers: { "content-type": "application/json", Origin: `http://${made.host}` },
        body: JSON.stringify({ name: "U", email: "u@example.com", password: "correct horse" }),
      },
      made.env,
    );
    expect(again.status).toBe(200);
    const row = await made.db
      .prepare(`SELECT id FROM "user" WHERE email = 'u@example.com'`)
      .first<{ id: string }>();
    expect(row?.id).not.toBe("u1");
  });
});

describe("the sync key from the account space", () => {
  const KEY = {
    kdf: "argon2id",
    params_json: '{"memorySize":65536,"iterations":3,"parallelism":1}',
    passphrase_salt: "ps",
    recovery_salt: "rs",
    wrapped_by_passphrase: "wp",
    wrapped_by_recovery: "wr",
  };
  type Made = Awaited<ReturnType<typeof setup>>;

  const put = (made: Made, body: unknown, origin = `http://${made.host}`, asAccount = true) =>
    app.request(
      `http://${made.host}/api/keys`,
      {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          Origin: origin,
          ...(asAccount ? made.signedIn : {}),
        },
        body: JSON.stringify(body),
      },
      made.env,
    );
  const stored = async (made: Made) =>
    (await (await made.get("/api/keys")).json()) as typeof KEY & { updated_at: number };

  it("tells the account space whether there is a sync passphrase", async () => {
    const made = await setup();
    expect((await made.overview()).syncPassphrase).toBe(false);
    expect((await put(made, { ...KEY, updated_at: 5 })).status).toBe(200);
    expect((await made.overview()).syncPassphrase).toBe(true);
  });

  it("replaces the copy that was read, and sets the time itself", async () => {
    const made = await setup();
    await put(made, { ...KEY, updated_at: 5 });
    const res = await put(made, { ...KEY, wrapped_by_passphrase: "wp2", expect_updated_at: 5 });
    expect(res.status).toBe(200);
    const now = await stored(made);
    expect(now.wrapped_by_passphrase).toBe("wp2");
    expect(now.updated_at).toBeGreaterThan(5);
    expect(await res.json()).toEqual({ ok: true, updated_at: now.updated_at });
  });

  it("moves the time on even when the stored one is ahead of the clock", async () => {
    const made = await setup();
    const ahead = Date.now() + 86_400_000;
    await put(made, { ...KEY, updated_at: ahead });
    expect((await put(made, { ...KEY, expect_updated_at: ahead })).status).toBe(200);
    expect((await stored(made)).updated_at).toBe(ahead + 1);
  });

  it("turns down a change made from a copy that has since been replaced", async () => {
    const made = await setup();
    await put(made, { ...KEY, updated_at: 5 });
    const first = await put(made, { ...KEY, wrapped_by_passphrase: "first", expect_updated_at: 5 });
    expect(first.status).toBe(200);
    const second = await put(made, {
      ...KEY,
      wrapped_by_passphrase: "second",
      expect_updated_at: 5,
    });
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "changed" });
    expect((await stored(made)).wrapped_by_passphrase).toBe("first");
  });

  it("makes no key where there was none when a copy is expected", async () => {
    const made = await setup();
    expect((await put(made, { ...KEY, expect_updated_at: 5 })).status).toBe(409);
    expect((await made.get("/api/keys")).status).toBe(404);
  });

  it.each([
    "passphrase_salt",
    "recovery_salt",
    "wrapped_by_passphrase",
    "wrapped_by_recovery",
  ] as const)("does not replace a key with one missing its %s", async (part) => {
    const made = await setup();
    await put(made, { ...KEY, updated_at: 5 });
    for (const extra of [{ updated_at: 6 }, { expect_updated_at: 5 }]) {
      const res = await put(made, { ...KEY, ...extra, [part]: "" });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "incomplete" });
    }
    expect(await stored(made)).toEqual({ ...KEY, updated_at: 5 });
  });

  it("refuses a page on another site, and nobody", async () => {
    const made = await setup();
    await put(made, { ...KEY, updated_at: 5 });
    const body = { ...KEY, wrapped_by_passphrase: "theirs", expect_updated_at: 5 };
    expect((await put(made, body, "https://evil.example")).status).toBe(403);
    expect((await put(made, { ...body, updated_at: 9 }, "https://evil.example")).status).toBe(403);
    expect((await put(made, body, undefined, false)).status).toBe(401);
    expect(await stored(made)).toEqual({ ...KEY, updated_at: 5 });
  });

  it("still takes the app's write, which sends no Origin and its own time", async () => {
    const made = await setup();
    const res = await app.request(
      `http://${made.host}/api/keys`,
      {
        method: "PUT",
        headers: { "content-type": "application/json", ...made.signedIn },
        body: JSON.stringify({ ...KEY, updated_at: 77 }),
      },
      made.env,
    );
    expect(res.status).toBe(200);
    expect(await stored(made)).toEqual({ ...KEY, updated_at: 77 });
  });
});

describe("handing a sign-in to the desktop app", () => {
  const STATE = "0123456789abcdef0123456789abcdef";
  const CHROME_ON_WINDOWS =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  /** The browser coming back from the provider, signed in or not. */
  async function handOver(s: Awaited<ReturnType<typeof setup>>, asAccount = true) {
    const res = await app.request(
      `http://${s.host}/desktop/done?port=5123&state=${STATE}`,
      { headers: { "User-Agent": CHROME_ON_WINDOWS, ...(asAccount ? s.signedIn : {}) } },
      s.env,
    );
    return new URL(res.headers.get("Location") ?? "http://none.test");
  }

  it("gives the app a sign-in of its own, on the port and with the state it asked with", async () => {
    const s = await setup();
    const to = await handOver(s);
    expect(to.origin).toBe("http://127.0.0.1:5123");
    expect(to.searchParams.get("state")).toBe(STATE);
    const token = to.searchParams.get("token") ?? "";
    expect(token).not.toBe("");
    expect(token).not.toBe("tok-1");
    const asApp = await app.request(
      `http://${s.host}/api/account/overview`,
      { headers: { Authorization: `Bearer ${token}` } },
      s.env,
    );
    expect(asApp.status).toBe(200);
    expect(((await asApp.json()) as OverviewBody).email).toBe("u@example.com");
  });

  it("lists it as the bootible app on the computer the browser ran on", async () => {
    const s = await setup();
    await handOver(s);
    expect((await s.overview()).signIns.map((x) => [x.device, x.current])).toEqual([
      ["Unknown device", true],
      ["The bootible app on Windows", false],
    ]);
  });

  it("leaves the app signed in when the browser's sign-in ends", async () => {
    const s = await setup();
    const token = (await handOver(s)).searchParams.get("token") ?? "";
    await s.db.prepare(`DELETE FROM "session" WHERE "token" = 'tok-1'`).run();
    expect((await s.get("/api/account/overview")).status).toBe(401);
    const asApp = await app.request(
      `http://${s.host}/api/account/overview`,
      { headers: { Authorization: `Bearer ${token}` } },
      s.env,
    );
    expect(asApp.status).toBe(200);
  });

  it("hands nothing to the app, and makes no sign-in, for a browser that is not signed in", async () => {
    const s = await setup();
    const to = await handOver(s, false);
    expect(to.searchParams.get("error")).toBe("no_session");
    expect(to.searchParams.get("token")).toBeNull();
    const sessions = await s.db.prepare(`SELECT "token" FROM "session"`).all();
    expect(sessions.results).toHaveLength(1);
  });

  it("refuses a port or a state that is not the app's kind", async () => {
    const s = await setup();
    for (const query of ["port=abc&state=0123456789abcdef", "port=5123&state=nope"]) {
      const res = await s.get(`/desktop/done?${query}`);
      expect(res.status).toBe(400);
    }
  });
});
