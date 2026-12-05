import type { D1Database } from "@cloudflare/workers-types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freshDb } from "../test-d1";
import { NEW_ROWS_PER_DAY } from "./db";
import app, { originAllowed, type SightingsBindings } from "./worker";

const env = (over: Partial<SightingsBindings> = {}) =>
  ({
    DATABASE: freshDb(
      "0003_registry_sightings.sql",
      "0004_registry_sighting_chip.sql",
    ) as unknown as D1Database,
    SIGHTINGS_LIMIT: { limit: async () => ({ success: true }) },
    ALLOWED_ORIGINS: "https://bootible.dev,https://*.bootible-a2h.pages.dev",
    ...over,
  }) satisfies SightingsBindings;
const post = (body: unknown, e = env(), headers: Record<string, string> = {}) =>
  app.request(
    "/api/registry/sightings",
    {
      method: "POST",
      headers: { Origin: "https://bootible.dev", "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
    e,
  );
const thor = { make: "AYN", model: "AYN Thor", device: "thor" };

type Db = { prepare(q: string): { all<T>(): Promise<{ results: T[] }> } };
const rows = async (e: SightingsBindings, table = "registry_sighting") =>
  (
    await (e.DATABASE as unknown as Db)
      .prepare(`SELECT * FROM ${table}`)
      .all<Record<string, unknown>>()
  ).results;

afterEach(() => vi.restoreAllMocks());

describe("POST /api/registry/sightings", () => {
  it("records a valid body and counts a repeat", async () => {
    const e = env();
    expect((await post(thor, e)).status).toBe(204);
    expect((await rows(e)).map((r) => r.count)).toEqual([1]);
    expect((await post(thor, e)).status).toBe(204);
    expect((await rows(e)).map((r) => r.count)).toEqual([2]);
  });

  it("refuses a foreign origin and a missing origin", async () => {
    const e = env();
    const foreign = await post(thor, e, { Origin: "https://evil.example" });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toEqual({ error: "origin" });
    expect(foreign.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const none = await app.request(
      "/api/registry/sightings",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(thor),
      },
      e,
    );
    expect(none.status).toBe(403);
    expect(await rows(e)).toEqual([]);
  });

  it("accepts a wildcard-host origin", async () => {
    const res = await post(thor, env(), { Origin: "https://docs-v2.bootible-a2h.pages.dev" });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://docs-v2.bootible-a2h.pages.dev",
    );
    expect(res.headers.get("Vary")).toContain("Origin");
  });

  it("rejects a body with an extra key", async () => {
    const e = env();
    const res = await post({ ...thor, serial: "AB12CD34" }, e);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid" });
    expect(await rows(e)).toEqual([]);
  });

  it("rejects a body that is not JSON, too long, or not declared JSON", async () => {
    const e = env();
    const notJson = await post("not json", e);
    expect(notJson.status).toBe(400);
    expect(await notJson.json()).toEqual({ error: "body" });
    expect((await post({ ...thor, model: "x".repeat(2000) }, e)).status).toBe(400);
    expect((await post(thor, e, { "Content-Type": "text/plain" })).status).toBe(400);
    expect(await rows(e)).toEqual([]);
  });

  it("rejects a declared length over the limit before reading the body", async () => {
    const e = env();
    const res = await post(thor, e, { "Content-Length": "5000" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "body" });
    expect(await rows(e)).toEqual([]);
  });

  it("answers 429 when the limiter refuses", async () => {
    const e = env({ SIGHTINGS_LIMIT: { limit: async () => ({ success: false }) } });
    const res = await post(thor, e);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate" });
    expect(await rows(e)).toEqual([]);
  });

  it("answers 503 when the table is full for the day", async () => {
    const e = env();
    for (let i = 0; i < NEW_ROWS_PER_DAY; i++) await post({ ...thor, device: `d${i}` }, e);
    const res = await post({ ...thor, device: "one-more" }, e);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "full" });
  });

  it("answers an allowed preflight without credentials", async () => {
    const res = await app.request(
      "/api/registry/sightings",
      { method: "OPTIONS", headers: { Origin: "https://bootible.dev" } },
      env(),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://bootible.dev");
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("POST");
    expect(res.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type");
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });

  it("answers 404 to a GET", async () => {
    const res = await app.request(
      "/api/registry/sightings",
      { headers: { Origin: "https://bootible.dev" } },
      env(),
    );
    expect(res.status).toBe(404);
  });

  it("keys the limiter on the client address but never stores it", async () => {
    const e = env();
    const ip = "203.0.113.77";
    const limit = vi.fn(async (_o: { key: string }) => ({ success: true }));
    e.SIGHTINGS_LIMIT = { limit };
    const res = await post({ ...thor, screens: ["1080x1920"] }, e, { "CF-Connecting-IP": ip });
    expect(res.status).toBe(204);
    expect(limit).toHaveBeenCalledWith({ key: ip });
    for (const table of ["registry_sighting", "registry_sighting_screens"]) {
      const all = await rows(e, table);
      expect(all.length).toBe(1);
      expect(JSON.stringify(all)).not.toContain(ip);
    }
  });

  it("stores the chip and its platform, and nothing about the sender", async () => {
    const e = env();
    const ip = "203.0.113.78";
    const res = await post({ ...thor, soc: "SM8550", platform: "kalama" }, e, {
      "CF-Connecting-IP": ip,
    });
    expect(res.status).toBe(204);
    const chips = await rows(e, "registry_sighting_chip");
    expect(chips).toMatchObject([{ model: "AYN Thor", soc: "SM8550", platform: "kalama" }]);
    expect(JSON.stringify(chips)).not.toContain(ip);
  });

  it("answers 500 without logging when the database throws", async () => {
    const spies = (["log", "error", "warn"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const e = env({
      DATABASE: {
        prepare() {
          throw new Error("boom");
        },
      } as unknown as D1Database,
    });
    const res = await post(thor, e);
    expect(res.status).toBe(500);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://bootible.dev");
    expect(await res.json()).toEqual({ error: "server" });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("originAllowed", () => {
  it("matches exact origins only", () => {
    expect(originAllowed("https://bootible.dev.evil.example", "https://bootible.dev")).toBe(false);
    expect(originAllowed("https://bootible.dev", "https://bootible.dev")).toBe(true);
    expect(originAllowed(undefined, "https://bootible.dev")).toBe(false);
  });

  it("matches a wildcard host on scheme and subdomain", () => {
    const allowed = "https://*.bootible-a2h.pages.dev";
    expect(originAllowed("https://a.bootible-a2h.pages.dev", allowed)).toBe(true);
    expect(originAllowed("http://a.bootible-a2h.pages.dev", allowed)).toBe(false);
    expect(originAllowed("https://bootible-a2h.pages.dev", allowed)).toBe(false);
    expect(originAllowed("https://a.bootible-a2h.pages.dev.evil.example", allowed)).toBe(false);
  });
});
