/**
 * The device-registry sightings endpoint, deliberately its own Worker so that
 * Cloudflare logging can be off for it (see wrangler.sightings.jsonc). The
 * privacy rule is the point: neither the request body nor the client address
 * may reach a log or storage. So there is no log call anywhere in this file,
 * and the client address is used once, as the rate-limit key, and dropped.
 */

import { parseSighting } from "@bootible/core/sighting";
import type { D1Database } from "@cloudflare/workers-types";
import { Hono } from "hono";
import { recordSighting } from "./db";

export interface SightingsBindings {
  DATABASE: D1Database;
  SIGHTINGS_LIMIT: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** Comma-separated origins; a host may start with "*." */
  ALLOWED_ORIGINS: string;
}

const MAX_BODY_BYTES = 1024;
const HOST_LABELS = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/i;

/** True when `origin` is exactly one of the comma-separated `allowed` origins. */
export function originAllowed(origin: string | undefined, allowed: string): origin is string {
  if (!origin) return false;
  return allowed
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean)
    .some((pattern) => {
      if (pattern === origin) return true;
      const [scheme, host] = pattern.split("://");
      if (!host?.startsWith("*.")) return false;
      const prefix = `${scheme}://`;
      if (!origin.startsWith(prefix)) return false;
      const originHost = origin.slice(prefix.length);
      const suffix = host.slice(1);
      return (
        originHost.length > suffix.length &&
        originHost.endsWith(suffix) &&
        HOST_LABELS.test(originHost.slice(0, -suffix.length))
      );
    });
}

const app = new Hono<{ Bindings: SightingsBindings }>();

app.on(["POST", "OPTIONS"], "/api/registry/sightings", async (c) => {
  const origin = c.req.header("Origin");
  if (!originAllowed(origin, c.env.ALLOWED_ORIGINS)) {
    return c.json({ error: "origin" }, 403);
  }
  c.header("Access-Control-Allow-Origin", origin);
  c.header("Vary", "Origin");

  if (c.req.method === "OPTIONS") {
    c.header("Access-Control-Allow-Methods", "POST");
    c.header("Access-Control-Allow-Headers", "Content-Type");
    return c.body(null, 204);
  }

  const { success } = await c.env.SIGHTINGS_LIMIT.limit({
    key: c.req.header("CF-Connecting-IP") ?? "unknown",
  });
  if (!success) return c.json({ error: "rate" }, 429);

  const type = c.req.header("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) return c.json({ error: "body" }, 400);
  const declared = c.req.header("Content-Length");
  if (declared !== undefined && Number(declared) > MAX_BODY_BYTES) {
    return c.json({ error: "body" }, 400);
  }
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength > MAX_BODY_BYTES) return c.json({ error: "body" }, 400);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return c.json({ error: "body" }, 400);
  }

  const parsed = parseSighting(body);
  if (!parsed.ok) return c.json({ error: "invalid" }, 400);

  const outcome = await recordSighting(
    c.env.DATABASE,
    parsed.sighting,
    new Date().toISOString().slice(0, 10),
  );
  if (outcome === "full") return c.json({ error: "full" }, 503);
  return c.body(null, 204);
});

// No logging: the request carries a device's make and model and the sender's address.
app.onError((_err, c) => c.json({ error: "server" }, 500));

export default app;
