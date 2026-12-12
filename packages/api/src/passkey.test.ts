import { createHash, createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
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
    "0002_two_factor.sql",
    "0005_link.sql",
    "0006_link_secrets.sql",
    "0007_passkey.sql",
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

  /** Asks the server to remove a passkey, as the signed-in account. */
  const remove = async (id: string): Promise<Response> => post("delete-passkey", { id }, signedIn);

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

  it("is the built page for a signed-in person, private and allowed only its own files", async () => {
    const { accountPage } = await setup();
    const res = await accountPage();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(BUILT_PAGE);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'",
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
  canAddPasskey: boolean;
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
  it("takes the account's own passkey away, and it no longer signs in", async () => {
    const { db, device, register, remove, signIn } = await setup();
    await register(device);
    const row = await db.prepare(`SELECT "id" FROM "passkey"`).first<{ id: string }>();
    expect((await remove(row?.id ?? "")).status).toBe(200);
    expect((await db.prepare(`SELECT "id" FROM "passkey"`).all()).results).toHaveLength(0);
    expect((await signIn(device)).status).toBe(401);
  });

  it("refuses to remove another account's passkey", async () => {
    const { db, remove } = await setup();
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u2', 'V', 'v@example.com', 1, ?, ?)`,
      )
      .bind(now, now)
      .run();
    await db
      .prepare(
        `INSERT INTO "passkey" (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp") VALUES ('theirs', 'k', 'u2', 'c', 0, 'singleDevice', 0)`,
      )
      .run();
    expect((await remove("theirs")).status).toBeGreaterThanOrEqual(400);
    expect((await db.prepare(`SELECT "id" FROM "passkey"`).all()).results).toHaveLength(1);
  });
});
