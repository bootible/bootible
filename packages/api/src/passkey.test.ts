import { createHash, createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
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

  it("leaves the offer out after a sign-in the server would find too old", async () => {
    const { approve } = await setup(23.5 * 3_600_000);
    const html = await (await approve()).text();
    expect(html).toContain("Allow this device?");
    expect(html).not.toContain('id="passkey-offer"');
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
