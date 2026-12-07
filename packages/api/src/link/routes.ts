/**
 * The link request routes. A handheld starts a request and polls for the answer;
 * a signed-in phone approves or refuses it. The handheld's calls come from the
 * web page on an allowed origin and carry no cookies, so each sets its own CORS
 * headers (the request's origin, never "*"); the API's other routes send none.
 */
import { type Context, Hono } from "hono";
import type { Env } from "../env";
import { originAllowed } from "../sightings/worker";
import { collectLink, decideLink, startLink } from "./db";
import { PREFLIGHT_MAX_AGE } from "./reader";

type Ctx = Context<Env>;

/** `account` resolves the signed-in account for a request; index.ts passes its own accountId. */
export function linkRoutes(account: (c: Ctx) => Promise<string | null>): Hono<Env> {
  const app = new Hono<Env>();

  /** The allowed handheld origin for this request, or null (and nothing is set). */
  function handheldOrigin(c: Ctx): string | null {
    const origin = c.req.header("Origin");
    if (!originAllowed(origin, c.env.ALLOWED_ORIGINS ?? "")) return null;
    c.header("Access-Control-Allow-Origin", origin);
    c.header("Vary", "Origin");
    return origin;
  }

  // Starts count per address, polls per request: only one handheld polls a
  // request, so two handhelds in one home never use up each other's polls.
  // One address holding many requests is held by a second, looser limit on
  // all its polls together.
  async function overLimit(limiter: Ctx["env"]["LINK_LIMIT"], key: string): Promise<boolean> {
    if (!limiter) return false;
    const { success } = await limiter.limit({ key });
    return !success;
  }

  const address = (c: Ctx): string => c.req.header("CF-Connecting-IP") ?? "unknown";

  app.options("/api/link", (c) => {
    if (!handheldOrigin(c)) return c.json({ error: "bad-origin" }, 403);
    c.header("Access-Control-Allow-Methods", "POST");
    c.header("Access-Control-Allow-Headers", "Content-Type");
    c.header("Access-Control-Max-Age", PREFLIGHT_MAX_AGE);
    return c.body(null, 204);
  });

  app.options("/api/link/:id", (c) => {
    if (!handheldOrigin(c)) return c.json({ error: "bad-origin" }, 403);
    c.header("Access-Control-Allow-Methods", "GET");
    c.header("Access-Control-Allow-Headers", "X-Link-Secret, Content-Type");
    c.header("Access-Control-Max-Age", PREFLIGHT_MAX_AGE);
    return c.body(null, 204);
  });

  app.post("/api/link", async (c) => {
    if (!handheldOrigin(c)) return c.json({ error: "bad-origin" }, 403);
    if (await overLimit(c.env.LINK_LIMIT, `start:${address(c)}`)) {
      return c.json({ error: "rate" }, 429);
    }
    return c.json(await startLink(c.env.DATABASE, Date.now()));
  });

  app.get("/api/link/:id", async (c) => {
    if (!handheldOrigin(c)) return c.json({ error: "bad-origin" }, 403);
    if (
      (await overLimit(c.env.LINK_POLL_LIMIT, `polls:${address(c)}`)) ||
      (await overLimit(c.env.LINK_LIMIT, `poll:${c.req.param("id")}`))
    ) {
      return c.json({ error: "rate" }, 429);
    }
    c.header("Cache-Control", "no-store");
    const collected = await collectLink(
      c.env.DATABASE,
      c.req.param("id"),
      c.req.header("X-Link-Secret") ?? "",
      Date.now(),
    );
    return c.json(collected);
  });

  app.post("/api/link/:id/decide", async (c) => {
    // Only the bootible site's own pages decide; a page on another origin could
    // otherwise ride the phone's session cookie to approve a stranger's request.
    if (c.req.header("Origin") !== new URL(c.req.url).origin) {
      return c.json({ error: "bad-origin" }, 403);
    }
    const accountId = await account(c);
    if (!accountId) return c.json({ error: "unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    const allow = (body as { allow?: unknown } | null)?.allow;
    if (typeof allow !== "boolean") return c.json({ error: "invalid" }, 400);
    const decided = await decideLink(
      c.env.DATABASE,
      c.req.param("id"),
      accountId,
      allow,
      Date.now(),
    );
    if (!decided) return c.json({ error: "gone" }, 410);
    return c.json({ ok: true });
  });

  return app;
}
