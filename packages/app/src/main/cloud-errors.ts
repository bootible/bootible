/**
 * Plain copy for a failed call to the bootible service: what went wrong and what
 * to do next. A raw "fetch failed", an errno or "HTTP 500" never reaches the
 * screen. No Electron imports, so it runs under vitest.
 */

export const OFFLINE =
  "You're offline, or the bootible service can't be reached. Check your connection and try again, or continue without an account.";
export const TIMED_OUT =
  "The bootible service took too long to answer. Check your connection and try again, or continue without an account.";
export const SERVICE_DOWN =
  "The bootible service is having a problem. Try again in a few minutes, or continue without an account.";
export const RATE_LIMITED = "Too many attempts. Wait a minute, then try again.";
export const SIGNED_OUT = "You've been signed out. Sign in again to carry on.";
export const UNEXPECTED =
  "Something went wrong talking to the bootible service. Try again; if it keeps happening, continue without an account.";

/** How long any one call to the service may take before it counts as a timeout. */
export const REQUEST_TIMEOUT_MS = 15_000;
/** The launch-time session check gets less: the window is waiting on it. */
export const STATUS_TIMEOUT_MS = 8_000;

function errorName(e: unknown): string {
  return e instanceof Error ? e.name : "";
}

function httpStatusOf(e: unknown): number | null {
  if (typeof e !== "object" || e === null) return null;
  const status = (e as { status?: unknown }).status;
  return typeof status === "number" ? status : null;
}

/** The service refused the sign-in itself: it expired or was ended elsewhere. */
export function signInRefused(e: unknown): boolean {
  return httpStatusOf(e) === 401;
}

/**
 * Copy for a call that threw: a timeout, a dropped connection, or core's
 * CloudError (which carries the HTTP status). Anything unrecognised gets the
 * generic line, never its own raw text.
 */
export function cloudFailure(e: unknown): string {
  const name = errorName(e);
  if (name === "TimeoutError" || name === "AbortError") return TIMED_OUT;
  const status = httpStatusOf(e);
  if (status !== null) {
    if (status === 429) return RATE_LIMITED;
    // The session token was refused: it expired or was revoked elsewhere.
    if (status === 401) return SIGNED_OUT;
    return status >= 500 ? SERVICE_DOWN : UNEXPECTED;
  }
  // Node's fetch rejects with a TypeError ("fetch failed") for DNS, refused and
  // reset connections alike.
  if (e instanceof TypeError) return OFFLINE;
  return UNEXPECTED;
}

/**
 * Copy for a response that came back with an error status. The server's own
 * message is used when it has one and the failure is the user's to fix (a wrong
 * password, an address already in use); a server fault never is.
 */
export function httpFailure(status: number, serverMessage: unknown, fallback: string): string {
  if (status >= 500) return SERVICE_DOWN;
  if (status === 429) return RATE_LIMITED;
  if (typeof serverMessage === "string" && serverMessage.trim()) return serverMessage.trim();
  return fallback;
}
