/**
 * What a link token may do: read profiles, and nothing else. Only the two profile
 * GET routes call this; every other route resolves the account from the session.
 */
import type { MiddlewareHandler } from "hono";
import type { D1Like, ProfileRow } from "../db";
import type { Env } from "../env";
import { originAllowed } from "../sightings/worker";
import { accountForToken } from "./db";

const SCHEME = "Link ";

/** Seconds a browser may reuse a preflight answer, so each poll and read is not two requests. */
export const PREFLIGHT_MAX_AGE = "600";

/** "Authorization: Link <token>" -> account id; null for any other header. */
export async function linkReader(
  db: D1Like,
  authorization: string | undefined,
  now: number,
): Promise<string | null> {
  if (!authorization?.startsWith(SCHEME)) return null;
  return accountForToken(db, authorization.slice(SCHEME.length).trim(), now);
}

/** A profile row as a token may see it: secrets_enc is always null. */
export function forLinkReader(row: ProfileRow): ProfileRow {
  return { ...row, secrets_enc: null };
}

/**
 * CORS for the setup page's profile reads: its origin only, never "*", and no
 * cookies. A page on any other origin gets no CORS headers, so the browser keeps
 * the answer from it; the route itself refuses a token from such a page.
 */
export const linkReadCors: MiddlewareHandler<Env> = async (c, next) => {
  const origin = c.req.header("Origin");
  if (!originAllowed(origin, c.env.ALLOWED_ORIGINS ?? "")) return next();
  if (c.req.method === "OPTIONS") {
    c.header("Access-Control-Allow-Origin", origin);
    c.header("Vary", "Origin");
    c.header("Access-Control-Allow-Methods", "GET");
    c.header("Access-Control-Allow-Headers", "Authorization");
    c.header("Access-Control-Max-Age", PREFLIGHT_MAX_AGE);
    return c.body(null, 204);
  }
  if (c.req.header("Authorization")?.startsWith(SCHEME)) {
    c.header("Access-Control-Allow-Origin", origin);
    c.header("Vary", "Origin");
  }
  return next();
};
