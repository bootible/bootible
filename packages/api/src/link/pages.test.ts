import type { D1Database } from "@cloudflare/workers-types";
import { describe, expect, it } from "vitest";
import type { D1Like, D1StmtLike } from "../db";
import type { Bindings } from "../env";
import app from "../index";
import { freshDb } from "../test-d1";
import { startLink } from "./db";
import { approvePage, donePage, goneLinkPage, signInPage } from "./pages";

const ID = "0123456789abcdef0123456789abcdef";

describe("sign-in page", () => {
  it("offers only the providers that are set up", () => {
    const html = signInPage(ID, ["github", "twitch"]);
    expect(html).toContain("Continue with GitHub");
    expect(html).toContain("Continue with Twitch");
    expect(html).not.toContain("Continue with Google");
    expect(html).not.toContain("Continue with Discord");
  });

  it("always offers email and password", () => {
    const html = signInPage(ID, []);
    expect(html).toContain("Sign in to bootible");
    expect(html).toContain("Email");
    expect(html).toContain('type="password"');
    expect(html).toContain("Sign in</button>");
    expect(html).not.toContain("Continue with");
  });

  it("has the authenticator step, the messages and the foot", () => {
    const html = signInPage(ID, []);
    expect(html).toContain("6-digit code");
    expect(html).toContain("Continue</button>");
    expect(html).toContain("That email or password isn&#39;t right.");
    expect(html).toContain("Check your email for the link we sent, then sign in again.");
    expect(html).toContain("No account yet? Make one in the bootible app on your PC.");
  });

  it("gives the id to the script as data, not as script text", () => {
    const html = signInPage(ID, []);
    expect(html).toContain(`data-id="${ID}"`);
    const script = html.slice(html.indexOf("<script"));
    expect(script).not.toContain(ID);
  });

  it("carries the nonce on its one script, and uses no inline handlers", () => {
    const html = signInPage(ID, ["google"], "abc123");
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain('<script nonce="abc123">');
    expect(html).not.toMatch(/\son[a-z]+=/);
    expect(html).not.toContain("javascript:");
  });
});

describe("approve page", () => {
  it("shows the code and both answers", () => {
    const html = approvePage(ID, "7K3Q");
    expect(html).toContain("Allow this device?");
    expect(html).toContain("Does the device show this code?");
    expect(html).toContain("7K3Q");
    expect(html).toContain("Yes, allow");
    expect(html).toContain(">No</button>");
  });

  it("says what is and is not shared", () => {
    const html = approvePage(ID, "7K3Q");
    expect(html).toContain("A device wants to read your saved profiles for one hour.");
    expect(html).toContain("It can't change them, and it can't see your saved passwords.");
  });

  it("escapes what it is given", () => {
    const html = approvePage('"><b>x</b>', "<img src=x onerror=1>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>x</b>");
  });

  it("names the account being asked", () => {
    const html = approvePage(ID, "7K3Q", "n1", "u@example.com");
    expect(html).toContain("<p>Signed in as u@example.com</p>");
    expect(html.indexOf("Allow this device?")).toBeLessThan(html.indexOf("Signed in as"));
  });

  it("lets a long email wrap inside the page", () => {
    expect(approvePage(ID, "7K3Q", "n1", "u@example.com")).toMatch(
      /\np\{[^}]*overflow-wrap:anywhere/,
    );
  });

  it("escapes the account's email", () => {
    const html = approvePage(ID, "7K3Q", "n1", '"><img src=x onerror=1>@example.com');
    expect(html).not.toContain("<img");
    expect(html).toContain("Signed in as &quot;&gt;&lt;img src=x onerror=1&gt;@example.com");
  });

  it("shows no account line when there is no email", () => {
    expect(approvePage(ID, "7K3Q", "n1")).not.toContain("Signed in as");
    expect(approvePage(ID, "7K3Q", "n1", "")).not.toContain("Signed in as");
  });

  it("carries the id and the end-of-flow copy as data for the script", () => {
    const html = approvePage(ID, "7K3Q", "n1");
    expect(html).toContain(`data-id="${ID}"`);
    expect(html).toContain("Allowed. You can put your phone down.");
    expect(html).toContain("Not allowed. Nothing was shared.");
    expect(html).toContain("This code has run out. Make a new one on your handheld.");
    expect(html).toContain('<script nonce="n1">');
  });
});

describe("done and gone pages", () => {
  it("says what happened", () => {
    expect(donePage(true)).toContain("Allowed. You can put your phone down.");
    expect(donePage(false)).toContain("Not allowed. Nothing was shared.");
  });

  it("says the code has run out", () => {
    expect(goneLinkPage()).toContain("This code has run out. Make a new one on your handheld.");
  });
});

// ── GET /link/:id ────────────────────────────────────────────────────────────

/** better-auth needs batch, exec and prepare on its database; this adds them to the in-memory one. */
function withAuthShape(db: D1Like): D1Database {
  const unsupported = async () => {
    throw new Error("better-auth used a D1 call this fake does not have");
  };
  const wrap = (stmt: D1StmtLike): unknown => ({
    bind: (...values: unknown[]) => wrap(stmt.bind(...values)),
    all: async () => ({ ...(await stmt.all()), meta: { changes: 0 } }),
    first: () => stmt.first(),
    run: () => stmt.run(),
  });
  return {
    prepare: (q: string) => wrap(db.prepare(q)),
    batch: unsupported,
    exec: unsupported,
  } as unknown as D1Database;
}

async function setup(over: Partial<Bindings> = {}) {
  const db = freshDb("0000_better_auth.sql", "0005_link.sql", "0006_link_secrets.sql");
  const started = await startLink(db, Date.now());
  const env = {
    DATABASE: withAuthShape(db),
    ALLOWED_ORIGINS: "https://bootible.dev",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-1234",
    ...over,
  } as unknown as Bindings;
  const now = new Date().toISOString();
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
    .bind(new Date(Date.now() + 3_600_000).toISOString(), now, now)
    .run();
  const get = (id: string, signedIn = false) =>
    app.request(
      `http://localhost/link/${id}`,
      signedIn ? { headers: { Authorization: "Bearer tok-1" } } : {},
      env,
    );
  return { db, started, get };
}

describe("GET /link/:id", () => {
  it("answers 404 with the run-out page for an id that is not 32 hex characters", async () => {
    const { get } = await setup();
    const res = await get("not-an-id");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("This code has run out.");
  });

  it("answers 410 for an id nobody started", async () => {
    const { get } = await setup();
    const res = await get("f".repeat(32));
    expect(res.status).toBe(410);
    expect(await res.text()).toContain("This code has run out.");
  });

  it("answers 410 for a request that has already been decided", async () => {
    const { db, started, get } = await setup();
    await db
      .prepare("UPDATE link_request SET status = 'refused' WHERE id = ?")
      .bind(started.id)
      .run();
    expect((await get(started.id)).status).toBe(410);
  });

  it("shows the sign-in page when nobody is signed in", async () => {
    const { started, get } = await setup({ GITHUB_CLIENT_ID: "i", GITHUB_CLIENT_SECRET: "s" });
    const res = await get(started.id);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Sign in to bootible");
    expect(html).toContain("Continue with GitHub");
    expect(html).not.toContain("Continue with Google");
    expect(html).not.toContain(started.code);
  });

  it("shows the code to a signed-in account", async () => {
    const { started, get } = await setup();
    const res = await get(started.id, true);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Allow this device?");
    expect(html).toContain(started.code);
  });

  it("names the signed-in account on the approve page", async () => {
    const { started, get } = await setup();
    const html = await (await get(started.id, true)).text();
    expect(html).toContain("<p>Signed in as u@example.com</p>");
  });

  it("sends the headers that keep the page private and unframed", async () => {
    const { started, get } = await setup();
    for (const res of [await get(started.id), await get("nope")]) {
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    }
  });

  it("allows only its own nonce'd script, and no other origin, in the policy", async () => {
    const { started, get } = await setup();
    const res = await get(started.id);
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
    expect(nonce.length).toBeGreaterThanOrEqual(16);
    expect(csp).toBe(
      `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; base-uri 'none'`,
    );
    expect(await res.text()).toContain(`<script nonce="${nonce}">`);
  });

  it("uses a new nonce for every response", async () => {
    const { started, get } = await setup();
    const a = (await get(started.id)).headers.get("Content-Security-Policy");
    const b = (await get(started.id)).headers.get("Content-Security-Policy");
    expect(a).not.toBe(b);
  });
});

describe("the approve page's saved passwords step", () => {
  it("is in the page, hidden, with its script beside the inline one", async () => {
    const { started, get } = await setup();
    const html = await (await get(started.id, true)).text();
    expect(html).toContain('<form id="unlock" hidden');
    expect(html).toContain("Send your saved passwords too?");
    expect(html).toContain('<script src="/link/unlock.js" defer></script>');
    expect(html).toContain("bootible can't read them.");
  });

  it("lets the approve page alone load that script and run its WebAssembly", async () => {
    const { started, get } = await setup();
    const approve = (await get(started.id, true)).headers.get("Content-Security-Policy") ?? "";
    const nonce = /script-src 'nonce-([^']+)'/.exec(approve)?.[1] ?? "";
    expect(approve).toBe(
      `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}' 'self' 'wasm-unsafe-eval'; connect-src 'self'; form-action 'none'; base-uri 'none'`,
    );
    const signIn = (await get(started.id)).headers.get("Content-Security-Policy") ?? "";
    expect(signIn).not.toContain("'self' 'wasm-unsafe-eval'");
    expect(signIn).not.toContain("unsafe-eval'; connect");
  });

  it("serves the script, and does not take its address for a request id", async () => {
    const { get } = await setup();
    const res = await get("unlock.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const js = await res.text();
    expect(js.length).toBeGreaterThan(10_000);
    expect(js).toContain("bootibleUnlock");
  });

  it("keeps the sign-in page's one script as it was, with the handheld's key kept in the tab", () => {
    const html = signInPage(ID, [], "n1");
    expect(html).not.toContain("/link/unlock.js");
    expect(html).toContain('sessionStorage.setItem("bootible-link-key:" + id');
  });
});
