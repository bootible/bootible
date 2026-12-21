import { newLinkKeyPair, openFromLink, sealForLink } from "@bootible/core/link-secrets";
import type { D1Database } from "@cloudflare/workers-types";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { D1Like } from "../db";
import type { Bindings, Env } from "../env";
import { freshDb } from "../test-d1";
import { openLinkSecret, putLinkSecret, SECRET_TTL_MS, startLink, takeLinkSecret } from "./db";
import { linkRoutes } from "./routes";

// Saved passwords locked on the phone for the handheld (design-web-signin.md,
// choice B). The server keeps one bundle per allowed request and cannot open it.

const HANDHELD = "https://bootible.dev";
const API = "http://localhost";

function setup(over: Partial<Bindings> = {}) {
  let signedIn: string | null = "acct-1";
  const app = new Hono<Env>().route(
    "/",
    linkRoutes(async () => signedIn),
  );
  const db = freshDb(
    "0000_better_auth.sql",
    "0005_link.sql",
    "0006_link_secrets.sql",
    "0009_device.sql",
  );
  const env = {
    DATABASE: db as unknown as D1Database,
    ALLOWED_ORIGINS: HANDHELD,
    LINK_LIMIT: { limit: async () => ({ success: true }) },
    ...over,
  } as unknown as Bindings;
  const request = (path: string, init?: RequestInit) => app.request(path, init, env);
  const phone = (path: string, body: unknown, origin: string | null = API) =>
    request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return {
    db: db as D1Like,
    request,
    as: (account: string | null) => {
      signedIn = account;
    },
    start: async () =>
      (await (
        await request("/api/link", { method: "POST", headers: { Origin: HANDHELD } })
      ).json()) as { id: string; secret: string },
    decide: (id: string, allow: boolean) => phone(`/api/link/${id}/decide`, { allow }),
    collect: (st: { id: string; secret: string }) =>
      request(`/api/link/${st.id}`, {
        headers: { Origin: HANDHELD, "X-Link-Secret": st.secret },
      }),
    send: (id: string, body: unknown, origin?: string | null) =>
      phone(`/api/link/${id}/secrets`, body, origin),
    take: (st: { id: string; secret: string }, secret = st.secret, origin = HANDHELD) =>
      request(`/api/link/${st.id}/secrets`, {
        headers: { Origin: origin, "X-Link-Secret": secret },
      }),
    rows: async () =>
      (await db.prepare("SELECT * FROM link_secret").all<Record<string, unknown>>()).results,
  };
}

async function bundleFor(id: string) {
  const handheld = await newLinkKeyPair();
  const passwords = { "profile-a": { sunshinePass: "correct horse" } };
  return { handheld, passwords, bundle: await sealForLink(handheld.publicKey, id, passwords) };
}

describe("saved passwords left for a handheld", () => {
  it("reach the handheld once, and open only there", async () => {
    const s = setup();
    const st = await s.start();
    await s.decide(st.id, true);
    const { handheld, passwords, bundle } = await bundleFor(st.id);

    expect((await s.take(st)).status).toBe(204);
    expect((await s.send(st.id, bundle)).status).toBe(200);

    const taken = await s.take(st);
    expect(taken.status).toBe(200);
    expect(taken.headers.get("Cache-Control")).toBe("no-store");
    expect(taken.headers.get("Access-Control-Allow-Origin")).toBe(HANDHELD);
    expect(await openFromLink(handheld.privateKey, st.id, await taken.json())).toEqual(passwords);

    expect((await s.take(st)).status).toBe(404);
    expect(await s.rows()).toEqual([]);
  });

  it("still arrive after the handheld has collected its approval", async () => {
    const s = setup();
    const st = await s.start();
    await s.decide(st.id, true);
    expect(((await (await s.collect(st)).json()) as { state: string }).state).toBe("approved");
    const { bundle } = await bundleFor(st.id);
    expect((await s.send(st.id, bundle)).status).toBe(200);
    expect((await s.take(st)).status).toBe(200);
  });

  it("are kept as the phone locked them, with nothing readable", async () => {
    const s = setup();
    const st = await s.start();
    await s.decide(st.id, true);
    const { bundle } = await bundleFor(st.id);
    await s.send(st.id, bundle);
    const text = JSON.stringify(await s.rows());
    expect(text).not.toContain("horse");
    expect(text).not.toContain(st.secret);
  });

  it("can be left only by the account that allowed the request, and only once", async () => {
    const s = setup();
    const st = await s.start();
    const { bundle } = await bundleFor(st.id);

    expect((await s.send(st.id, bundle)).status).toBe(404); // not allowed yet
    await s.decide(st.id, true);

    s.as("acct-2");
    expect((await s.send(st.id, bundle)).status).toBe(404);
    s.as(null);
    expect((await s.send(st.id, bundle)).status).toBe(401);
    s.as("acct-1");
    expect((await s.send(st.id, bundle, "https://evil.example")).status).toBe(403);
    expect((await s.send(st.id, bundle, null)).status).toBe(403);

    expect((await s.send(st.id, bundle)).status).toBe(200);
    expect((await s.send(st.id, bundle)).status).toBe(409);
  });

  it("have no place when the phone said no", async () => {
    const s = setup();
    const st = await s.start();
    await s.decide(st.id, false);
    const { bundle } = await bundleFor(st.id);
    expect((await s.send(st.id, bundle)).status).toBe(404);
    expect((await s.take(st)).status).toBe(404);
  });

  it("are refused when they are not a bundle", async () => {
    const s = setup();
    const st = await s.start();
    await s.decide(st.id, true);
    const { bundle } = await bundleFor(st.id);
    const bad: unknown[] = [
      { ...bundle, extra: 1 },
      { ...bundle, sealed: "A".repeat(20_000) },
      { passwords: { a: { sunshinePass: "plain" } } },
      { none: true, sealed: "x" },
      "not json",
      {},
    ];
    for (const body of bad) expect((await s.send(st.id, body)).status).toBe(400);
    expect((await s.rows())[0]?.bundle).toBeNull();
  });

  it("end the handheld's wait when the phone has nothing to send", async () => {
    const s = setup();
    const st = await s.start();
    await s.decide(st.id, true);
    expect((await s.take(st)).status).toBe(204);
    expect((await s.send(st.id, { none: true })).status).toBe(200);
    expect((await s.take(st)).status).toBe(404);
    expect((await s.send(st.id, { none: true })).status).toBe(404);
  });

  it("go only to the handheld that holds the request's secret", async () => {
    const s = setup();
    const st = await s.start();
    await s.decide(st.id, true);
    const { bundle } = await bundleFor(st.id);
    await s.send(st.id, bundle);
    expect((await s.take(st, "f".repeat(64))).status).toBe(404);
    expect((await s.take(st, "")).status).toBe(404);
    expect((await s.take(st, st.secret, "https://evil.example")).status).toBe(403);
    expect(await s.rows()).toHaveLength(1);
    expect((await s.take(st)).status).toBe(200);
  });

  it("answer the handheld's preflight", async () => {
    const s = setup();
    const res = await s.request("/api/link/abc/secrets", {
      method: "OPTIONS",
      headers: { Origin: HANDHELD },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("GET");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("X-Link-Secret");
  });

  it("are held to the limit, counted per request", async () => {
    const keys: string[] = [];
    const s = setup({
      LINK_LIMIT: {
        limit: async ({ key }: { key: string }) => {
          keys.push(key);
          return { success: !key.startsWith("secrets:") };
        },
      },
    } as unknown as Partial<Bindings>);
    const st = await s.start();
    expect((await s.take(st)).status).toBe(429);
    expect(keys).toContain(`secrets:${st.id}`);
  });
});

describe("the place a bundle waits", () => {
  const T = 1_800_000_000_000;

  async function allowed(db: D1Like) {
    const st = await startLink(db, T);
    await db
      .prepare("UPDATE link_request SET status = 'approved', account_id = 'acct-1' WHERE id = ?")
      .bind(st.id)
      .run();
    await openLinkSecret(db, st.id, T);
    return st;
  }

  it("runs out ten minutes after the phone allowed the request", async () => {
    const db = freshDb(
      "0000_better_auth.sql",
      "0005_link.sql",
      "0006_link_secrets.sql",
      "0009_device.sql",
    );
    const st = await allowed(db);
    expect(await putLinkSecret(db, st.id, "acct-1", "{}", T + SECRET_TTL_MS)).toBe("gone");
    expect(await putLinkSecret(db, st.id, "acct-1", "{}", T + SECRET_TTL_MS - 1)).toBe("ok");
    expect(await takeLinkSecret(db, st.id, st.secret, T + SECRET_TTL_MS)).toBe("gone");
    expect(await takeLinkSecret(db, st.id, st.secret, T + SECRET_TTL_MS - 1)).toBe("{}");
  });

  it("is swept away with the next request once it has run out", async () => {
    const db = freshDb(
      "0000_better_auth.sql",
      "0005_link.sql",
      "0006_link_secrets.sql",
      "0009_device.sql",
    );
    await allowed(db);
    await startLink(db, T + SECRET_TTL_MS + 1);
    const { results } = await db.prepare("SELECT * FROM link_secret").all();
    expect(results).toEqual([]);
  });
});
