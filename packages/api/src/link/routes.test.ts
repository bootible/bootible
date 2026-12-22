import type { D1Database } from "@cloudflare/workers-types";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { D1Like } from "../db";
import type { Bindings, Env } from "../env";
import { freshDb } from "../test-d1";
import { linkRoutes } from "./routes";

const HANDHELD = "https://bootible.dev";
const API = "http://localhost";

type Db = { prepare(q: string): { all<T>(): Promise<{ results: T[] }> } };

function setup(signedIn: string | null = "acct-1", over: Partial<Bindings> = {}) {
  const app = new Hono<Env>().route(
    "/",
    linkRoutes(async () => signedIn),
  );
  const env = {
    DATABASE: freshDb(
      "0000_better_auth.sql",
      "0005_link.sql",
      "0006_link_secrets.sql",
      "0009_device.sql",
    ) as unknown as D1Database,
    ALLOWED_ORIGINS: HANDHELD,
    LINK_LIMIT: { limit: async () => ({ success: true }) },
    ...over,
  } as unknown as Bindings;
  return {
    env,
    request: (path: string, init?: RequestInit) => app.request(path, init, env),
    requests: async () =>
      (await (env.DATABASE as unknown as Db).prepare("SELECT * FROM link_request").all()).results,
    rows: async (table: "link_secret" | "link_token" | "device_token") =>
      (await (env.DATABASE as unknown as Db).prepare(`SELECT * FROM ${table}`).all()).results,
  };
}

type Started = { id: string; code: string; secret: string; expiresAt: number };
const start = async (s: ReturnType<typeof setup>): Promise<Started> =>
  (await (
    await s.request("/api/link", { method: "POST", headers: { Origin: HANDHELD } })
  ).json()) as Started;
const collect = (s: ReturnType<typeof setup>, st: Started, secret = st.secret) =>
  s.request(`/api/link/${st.id}`, { headers: { Origin: HANDHELD, "X-Link-Secret": secret } });
const decide = (
  s: ReturnType<typeof setup>,
  id: string,
  allow: boolean,
  origin: string | null = API,
) =>
  s.request(`/api/link/${id}/decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify({ allow }),
  });

describe("link routes", () => {
  it("starts a request for an allowed origin", async () => {
    const s = setup();
    const res = await s.request("/api/link", { method: "POST", headers: { Origin: HANDHELD } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Started;
    expect(body.id).toMatch(/^[a-f0-9]{32}$/);
    expect(body.code).toHaveLength(4);
    expect(body.secret).toMatch(/^[a-f0-9]{64}$/);
    expect(body.expiresAt).toBeGreaterThan(Date.now());
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(HANDHELD);
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });

  it("refuses to start for another origin", async () => {
    const s = setup();
    const res = await s.request("/api/link", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "bad-origin" });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(await s.requests()).toEqual([]);
  });

  it("starts for an app, which sends no Origin header, and gives it no CORS headers", async () => {
    const s = setup();
    const res = await s.request("/api/link", { method: "POST" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(await s.requests()).toHaveLength(1);
  });

  it("gives the bootible app on a handheld a device token, and holds a place open for its files' keys", async () => {
    const s = setup();
    const st = (await (
      await s.request("/api/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client: "android", device: "AYN Thor" }),
      })
    ).json()) as Started;
    expect(await s.requests()).toMatchObject([{ client: "android", device: "AYN Thor" }]);
    expect((await decide(s, st.id, true)).status).toBe(200);
    expect(await s.rows("link_secret")).toMatchObject([
      { request_id: st.id, account_id: "acct-1", bundle: null },
    ]);
    const got = (await (
      await s.request(`/api/link/${st.id}`, { headers: { "X-Link-Secret": st.secret } })
    ).json()) as { state: string; kind?: string; token?: string };
    expect(got).toMatchObject({ state: "approved", kind: "device" });
    expect(await s.rows("link_token")).toEqual([]);
    expect(await s.rows("device_token")).toMatchObject([
      { account_id: "acct-1", client: "android", device: "AYN Thor" },
    ]);
  });

  it("gives a page the one-hour token whatever it says it is", async () => {
    const s = setup();
    const st = (await (
      await s.request("/api/link", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: HANDHELD },
        body: JSON.stringify({ client: "android", device: "AYN Thor" }),
      })
    ).json()) as Started;
    expect(await s.requests()).toMatchObject([{ client: null, device: null }]);
    expect((await decide(s, st.id, true)).status).toBe(200);
    const got = (await (await collect(s, st)).json()) as { state: string; kind?: string };
    expect(got.state).toBe("approved");
    expect(got.kind).toBeUndefined();
    expect(await s.rows("device_token")).toEqual([]);
    expect(await s.rows("link_token")).toHaveLength(1);
  });

  it("answers a preflight for the secret header", async () => {
    const s = setup();
    const res = await s.request("/api/link/abc", {
      method: "OPTIONS",
      headers: { Origin: HANDHELD },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(HANDHELD);
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("X-Link-Secret");
    expect(res.headers.get("Access-Control-Max-Age")).toBe("600");
  });

  it("lets the browser keep the start preflight for ten minutes", async () => {
    const s = setup();
    const res = await s.request("/api/link", {
      method: "OPTIONS",
      headers: { Origin: HANDHELD },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Max-Age")).toBe("600");
  });

  it("two handhelds on one address do not use up each other's polls", async () => {
    const seen: string[] = [];
    let spent = "";
    const s = setup("acct-1", {
      LINK_LIMIT: {
        limit: async ({ key }: { key: string }) => {
          seen.push(key);
          // One handheld's polls have run out; the other's have not.
          return { success: key !== spent };
        },
      },
    });
    const ip = { Origin: HANDHELD, "CF-Connecting-IP": "203.0.113.7" };
    const begin = async () =>
      (await (await s.request("/api/link", { method: "POST", headers: ip })).json()) as Started;
    const first = await begin();
    const second = await begin();
    spent = `poll:${first.id}`;
    const poll = (st: Started) =>
      s.request(`/api/link/${st.id}`, { headers: { ...ip, "X-Link-Secret": st.secret } });

    expect((await poll(first)).status).toBe(429);
    const other = await poll(second);
    expect(other.status).toBe(200);
    expect(await other.json()).toEqual({ state: "waiting" });
    expect(seen).toEqual([
      "start:203.0.113.7",
      "start:203.0.113.7",
      `poll:${first.id}`,
      `poll:${second.id}`,
    ]);
  });

  it("says 429 when one address polls too much across its requests", async () => {
    const seen: string[] = [];
    const s = setup("acct-1", {
      LINK_POLL_LIMIT: {
        limit: async ({ key }: { key: string }) => {
          seen.push(key);
          return { success: false };
        },
      },
    });
    const st = await start(s);
    const res = await s.request(`/api/link/${st.id}`, {
      headers: { Origin: HANDHELD, "CF-Connecting-IP": "203.0.113.7", "X-Link-Secret": st.secret },
    });
    expect(res.status).toBe(429);
    expect(seen).toEqual(["polls:203.0.113.7"]);
  });

  it("says 429 when the limit is reached", async () => {
    const s = setup("acct-1", { LINK_LIMIT: { limit: async () => ({ success: false }) } });
    const res = await s.request("/api/link", { method: "POST", headers: { Origin: HANDHELD } });
    expect(res.status).toBe(429);
    expect(await s.requests()).toEqual([]);
    const poll = await s.request("/api/link/x", {
      headers: { Origin: HANDHELD, "X-Link-Secret": "y" },
    });
    expect(poll.status).toBe(429);
  });

  it("allows requests when no limiter is bound", async () => {
    const s = setup("acct-1", { LINK_LIMIT: undefined });
    const res = await s.request("/api/link", { method: "POST", headers: { Origin: HANDHELD } });
    expect(res.status).toBe(200);
  });

  it("collect is waiting, then approved once, then expired", async () => {
    const s = setup();
    const st = await start(s);
    expect(await (await collect(s, st)).json()).toEqual({ state: "waiting" });

    expect((await decide(s, st.id, true)).status).toBe(200);
    const approved = (await (await collect(s, st)).json()) as Record<string, unknown>;
    expect(approved.state).toBe("approved");
    expect(approved.token).toMatch(/^[a-f0-9]{64}$/);
    expect(typeof approved.expiresAt).toBe("number");

    expect(await (await collect(s, st)).json()).toEqual({ state: "expired" });
  });

  it("collect with a wrong secret says expired", async () => {
    const s = setup();
    const st = await start(s);
    await decide(s, st.id, true);
    expect(await (await collect(s, st, "wrong")).json()).toEqual({ state: "expired" });
    const noHeader = await s.request(`/api/link/${st.id}`, { headers: { Origin: HANDHELD } });
    expect(await noHeader.json()).toEqual({ state: "expired" });
  });

  it("collect is never cacheable", async () => {
    const s = setup();
    const st = await start(s);
    expect((await collect(s, st)).headers.get("Cache-Control")).toBe("no-store");
    await decide(s, st.id, true);
    expect((await collect(s, st)).headers.get("Cache-Control")).toBe("no-store");
  });

  it("collect from another origin is refused", async () => {
    const s = setup();
    const st = await start(s);
    const res = await s.request(`/api/link/${st.id}`, {
      headers: { Origin: "https://evil.example", "X-Link-Secret": st.secret },
    });
    expect(res.status).toBe(403);
  });

  it("decide needs a signed-in account", async () => {
    const s = setup(null);
    const st = await start(s);
    const res = await decide(s, st.id, true);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(await (await collect(s, st)).json()).toEqual({ state: "waiting" });
  });

  it("decide from another origin is refused", async () => {
    const s = setup();
    const st = await start(s);
    const res = await decide(s, st.id, true, "https://bootible.dev");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "bad-origin" });
    expect(await decide(s, st.id, true, null)).toHaveProperty("status", 403);
    expect(await (await collect(s, st)).json()).toEqual({ state: "waiting" });
  });

  it("decide on a run-out or already decided request is 410", async () => {
    const s = setup();
    expect((await decide(s, "0".repeat(32), true)).status).toBe(410);

    const st = await start(s);
    expect((await decide(s, st.id, true)).status).toBe(200);
    const again = await decide(s, st.id, false);
    expect(again.status).toBe(410);
    expect(await again.json()).toEqual({ error: "gone" });
  });

  it("decide refuses a body that is not allow true or false", async () => {
    const s = setup();
    const st = await start(s);
    const res = await s.request(`/api/link/${st.id}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: API },
      body: JSON.stringify({ allow: "yes" }),
    });
    expect(res.status).toBe(400);
    expect(await (await collect(s, st)).json()).toEqual({ state: "waiting" });
  });

  it("a No is final for the handheld", async () => {
    const s = setup();
    const st = await start(s);
    expect((await decide(s, st.id, false)).status).toBe(200);
    expect(await (await collect(s, st)).json()).toEqual({ state: "refused" });
  });

  it("an approved collect names the account's email, and still not its id", async () => {
    const s = setup("acct-secret-id");
    await (s.env.DATABASE as unknown as D1Like)
      .prepare(
        `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('acct-secret-id', 'U', 'u@example.com', 1, '2026-12-07', '2026-12-07')`,
      )
      .run();
    const st = await start(s);
    await decide(s, st.id, true);
    const text = await (await collect(s, st)).text();
    expect(text).not.toContain("acct-secret-id");
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(body.email).toBe("u@example.com");
    expect(Object.keys(body).sort()).toEqual(["email", "expiresAt", "state", "token"]);
  });

  it("an approved collect never includes the account id", async () => {
    const s = setup("acct-secret-id");
    const st = await start(s);
    await decide(s, st.id, true);
    const text = await (await collect(s, st)).text();
    expect(text).not.toContain("acct-secret-id");
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["expiresAt", "state", "token"]);
  });
});
