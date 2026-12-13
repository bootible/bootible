import type { KeyMaterialDTO } from "@bootible/core";

/**
 * The app's Account screen reaches the account through here: one call that
 * forwards to the service with the app's bearer token. The screen runs in the
 * renderer, which is never given the token, so this is the whole of what it can
 * ask for: the calls listed below, by exact method and exact path, and nothing
 * else. The address is built here from the app's own API base.
 */

/** What comes back: the service's status and its answer. 0 is "couldn't reach it". */
export interface AccountCallResult {
  status: number;
  body: unknown;
}

/**
 * Every call the Account screen may make, as "METHOD path". Exact strings: a
 * path with a query, a dot segment, an encoded slash or a host matches none.
 */
export const ACCOUNT_CALLS: ReadonlySet<string> = new Set([
  "GET /api/account/overview",
  "POST /api/account/passkeys/remove",
  "POST /api/account/email/change",
  "POST /api/account/password/set",
  "POST /api/account/providers/unlink",
  "POST /api/account/sign-ins/end",
  "POST /api/account/sign-ins/end-others",
  "DELETE /api/account",
  "POST /api/auth/change-password",
  "POST /api/auth/two-factor/enable",
  "POST /api/auth/two-factor/verify-totp",
  "POST /api/auth/two-factor/disable",
  "POST /api/auth/two-factor/generate-backup-codes",
  // The sync key, read and saved again wrapped anew (a new passphrase or recovery
  // code). It is only ever wrapped here: the key work is done in the screen.
  "GET /api/keys",
  "PUT /api/keys",
]);

const METHODS: ReadonlySet<string> = new Set(["GET", "POST", "PUT", "DELETE"]);

/** The largest answer or request passed along. The real ones are far smaller. */
const MAX_BYTES = 256 * 1024;

export function allowedAccountCall(method: unknown, path: unknown): boolean {
  return (
    typeof method === "string" &&
    typeof path === "string" &&
    METHODS.has(method) &&
    ACCOUNT_CALLS.has(`${method} ${path}`)
  );
}

export interface AccountCallDeps {
  /** The app's configured API base, e.g. https://api.bootible.dev. */
  apiBase: string;
  fetch: typeof fetch;
  /** The bearer token in use, or null when nobody is signed in. */
  token(): string | null;
  /** Keep a token the service handed out in place of the one sent. */
  keepToken(token: string): void;
  /** The account was deleted: the token is for nobody now. */
  endSession(): void;
  /** The stored sync key was saved again, as sent. */
  keysReplaced(dto: KeyMaterialDTO): void;
  /** A signal that gives up on a call that hangs. */
  timeout(): AbortSignal;
}

const refused = (status: number, error: string): AccountCallResult => ({
  status,
  body: { error },
});

/** The answer without anything that signs in: the token stays in this process. */
function withoutToken(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const { token: _token, ...rest } = body as Record<string, unknown>;
  return rest;
}

export async function accountCall(
  deps: AccountCallDeps,
  method: unknown,
  path: unknown,
  body: unknown,
): Promise<AccountCallResult> {
  if (!allowedAccountCall(method, path)) return refused(400, "not_allowed");
  const verb = method as string;
  const sent = verb === "GET" ? undefined : JSON.stringify(body ?? {});
  if (sent !== undefined && (typeof sent !== "string" || sent.length > MAX_BYTES)) {
    return refused(400, "not_allowed");
  }
  const token = deps.token();
  if (!token) return refused(401, "unauthorized");

  const base = new URL(deps.apiBase);
  const url = new URL(path as string, base);
  // The list is exact, so this cannot differ; checked all the same.
  if (url.origin !== base.origin || url.pathname !== path || url.search) {
    return refused(400, "not_allowed");
  }

  let res: Response;
  let text: string;
  try {
    res = await deps.fetch(url, {
      method: verb,
      signal: deps.timeout(),
      redirect: "error",
      headers: {
        // The account system turns down a change with no Origin; the app sends the service's own.
        Origin: base.origin,
        authorization: `Bearer ${token}`,
        ...(sent === undefined ? {} : { "content-type": "application/json" }),
      },
      body: sent,
    });
    text = await res.text();
  } catch {
    return { status: 0, body: null };
  }

  // Changing the password or two-factor replaces the sign-in; keep the new one.
  const replaced = res.headers.get("set-auth-token");
  if (res.ok && replaced) deps.keepToken(replaced);
  if (res.ok && verb === "DELETE") deps.endSession();
  if (res.ok && verb === "PUT" && path === "/api/keys" && sent !== undefined) {
    deps.keysReplaced(JSON.parse(sent) as KeyMaterialDTO);
  }

  let answer: unknown = null;
  if (text.length <= MAX_BYTES) {
    try {
      answer = text ? JSON.parse(text) : null;
    } catch {
      answer = null;
    }
  }
  return { status: res.status, body: withoutToken(answer) };
}
