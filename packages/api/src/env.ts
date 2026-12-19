import type { D1Database, Fetcher, KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import type { createAuth } from "./auth";

/** Worker bindings + secrets. OAuth secrets are optional — a provider only turns
 *  on when its id+secret are both present, so the Worker boots with just
 *  email/password + passkeys until the Bootible account's OAuth apps are wired. */
export interface Bindings {
  DATABASE: D1Database;
  KV: KVNamespace;
  /** Where the files an account keeps are stored, encrypted. Unbound where the
   *  bucket has not been made yet: the file routes then answer "unavailable". */
  FILES?: R2Bucket;
  BETTER_AUTH_URL?: string;
  BETTER_AUTH_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  TWITCH_CLIENT_ID?: string;
  TWITCH_CLIENT_SECRET?: string;
  /** Resend API key (secret) — when present, verification + reset emails send. */
  RESEND_API_KEY?: string;
  /** From address for transactional email, e.g. "bootible <noreply@send.bootible.dev>". */
  EMAIL_FROM?: string;
  /** The name passkeys belong to: "bootible.dev" in production. Changing it strands every passkey made so far. */
  PASSKEY_RP_ID?: string;
  /** The account space's built page and its files (`npm run build:account`). Unbound in tests. */
  ASSETS?: Fetcher;
  /** Comma-separated origins allowed to start and collect a link request; a host may start with "*." */
  ALLOWED_ORIGINS?: string;
  /** Rate limit for link requests. Unbound in local dev and tests, where requests are allowed. */
  LINK_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** A looser limit on polls from one address, across every request it holds. Unbound in local dev and tests. */
  LINK_POLL_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

export type Variables = { auth: ReturnType<typeof createAuth> };
export type Env = { Bindings: Bindings; Variables: Variables };
