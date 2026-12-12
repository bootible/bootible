import type { D1Database } from "@cloudflare/workers-types";
import { describe, expect, it } from "vitest";
import { type D1Like, type D1StmtLike, upsertProfile } from "./db";
import type { Bindings } from "./env";
import app from "./index";
import { collectLink, decideLink, startLink } from "./link/db";
import { freshDb } from "./test-d1";

const SETUP = "https://bootible.dev";

/**
 * better-auth only starts on a database that has batch, exec and prepare, and its
 * queries read `meta` off every result. This adds those to the in-memory database.
 * Transactions (batch, exec) are never reached by a read, so they fail loudly.
 */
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

async function setup() {
  const db = freshDb(
    "0000_better_auth.sql",
    "0001_app.sql",
    "0005_link.sql",
    "0006_link_secrets.sql",
  );
  const profile = {
    name: "Deck",
    device_id: null,
    base_id: null,
    ui_json: "{}",
    secrets_enc: "sealed",
    version: 1,
    updated_at: 1,
  };
  await upsertProfile(db, "acct-1", { id: "keep", ...profile, deleted: 0 });
  await upsertProfile(db, "acct-1", { id: "gone", ...profile, deleted: 1 });
  await upsertProfile(db, "acct-2", { id: "theirs", ...profile, deleted: 0 });
  const s = await startLink(db, Date.now());
  await decideLink(db, s.id, "acct-1", true, Date.now());
  const collected = await collectLink(db, s.id, s.secret, Date.now());
  if (collected.state !== "approved") throw new Error("setup: not approved");
  const env = {
    DATABASE: withAuthShape(db),
    ALLOWED_ORIGINS: SETUP,
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-1234",
  } as unknown as Bindings;
  const call = (path: string, init: RequestInit = {}) =>
    app.request(`http://localhost${path}`, init, env);
  const asLink = (origin: string | null = SETUP): RequestInit => ({
    headers: {
      Authorization: `Link ${collected.token}`,
      ...(origin ? { Origin: origin } : {}),
    },
  });
  return { call, asLink, token: collected.token, db, env };
}

describe("profile reads with a link token", () => {
  it("lists the account's live profiles", async () => {
    const { call, asLink } = await setup();
    const res = await call("/api/profiles", asLink());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { profiles: { id: string }[] };
    expect(body.profiles.map((p) => p.id)).toEqual(["keep"]);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(SETUP);
  });

  it("reads one profile without its saved passwords", async () => {
    const { call, asLink } = await setup();
    const res = await call("/api/profiles/keep", asLink());
    expect(res.status).toBe(200);
    expect(((await res.json()) as { secrets_enc: unknown }).secrets_enc).toBeNull();
  });

  it("does not read another account's profile", async () => {
    const { call, asLink } = await setup();
    expect((await call("/api/profiles/theirs", asLink())).status).toBe(404);
  });

  it("refuses a token read from a page that is not allowed", async () => {
    const { call, asLink } = await setup();
    for (const origin of ["https://evil.example", null]) {
      const res = await call("/api/profiles", asLink(origin));
      expect(res.status).toBe(403);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });

  it("refuses a Bearer header with the same token", async () => {
    const { call, token } = await setup();
    const res = await call("/api/profiles", {
      headers: { Authorization: `Bearer ${token}`, Origin: SETUP },
    });
    expect(res.status).toBe(401);
  });

  it("a link token cannot write, delete, or read the keys", async () => {
    const { call, asLink } = await setup();
    const link = asLink().headers;
    const tries: [string, string][] = [
      ["PUT", "/api/profiles/keep"],
      ["DELETE", "/api/profiles/keep"],
      ["GET", "/api/keys"],
      ["PUT", "/api/keys"],
      ["DELETE", "/api/account"],
    ];
    for (const [method, path] of tries) {
      const res = await call(path, {
        method,
        headers: link,
        body: method === "PUT" ? "{}" : undefined,
      });
      expect([method, path, res.status]).toEqual([method, path, 401]);
    }
  });

  it("answers the preflight for an allowed page", async () => {
    const { call } = await setup();
    const res = await call("/api/profiles", {
      method: "OPTIONS",
      headers: {
        Origin: SETUP,
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization",
      },
    });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(SETUP);
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
  });

  it("lets the browser keep the preflight for ten minutes", async () => {
    const { call } = await setup();
    const res = await call("/api/profiles", {
      method: "OPTIONS",
      headers: { Origin: SETUP, "Access-Control-Request-Method": "GET" },
    });
    expect(res.headers.get("Access-Control-Max-Age")).toBe("600");
  });

  it("a link token's list holds no choices and no saved passwords", async () => {
    const { call, asLink } = await setup();
    const body = (await (await call("/api/profiles", asLink())).json()) as {
      profiles: Record<string, unknown>[];
    };
    expect(body.profiles.length).toBeGreaterThan(0);
    for (const item of body.profiles) {
      expect(Object.keys(item).sort()).toEqual(["deleted", "id", "name", "updated_at", "version"]);
    }
  });

  it("a signed-in session still reads deleted profiles and saved passwords", async () => {
    const { db, env } = await setup();
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('acct-1', 'U', 'u@example.com', 1, ?, ?)`,
      )
      .bind(now, now)
      .run();
    await db
      .prepare(
        `INSERT INTO "session" (id, expiresAt, token, createdAt, updatedAt, userId) VALUES ('s1', ?, 'tok-1', ?, ?, 'acct-1')`,
      )
      .bind(new Date(Date.now() + 3_600_000).toISOString(), now, now)
      .run();
    const session: RequestInit = { headers: { Authorization: "Bearer tok-1" } };
    // index.ts keeps one better-auth per origin, bound to the first database it saw;
    // an origin of this test's own reads its sessions from this test's database.
    const call = (path: string, init: RequestInit) =>
      app.request(`http://session-read.localhost${path}`, init, env);

    const list = await call("/api/profiles", session);
    expect(list.status).toBe(200);
    const ids = ((await list.json()) as { profiles: { id: string }[] }).profiles.map((p) => p.id);
    expect(ids).toContain("gone");
    expect(ids).toContain("keep");

    const one = await call("/api/profiles/keep", session);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { secrets_enc: unknown }).secrets_enc).toBe("sealed");
  });
});
