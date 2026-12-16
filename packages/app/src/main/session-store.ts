/**
 * The sign-ins kept on this computer between runs, one for each service address.
 *
 * A token means nothing to a service that didn't issue it. Kept without its
 * address, a staging sign-in was sent to production by the next normal launch,
 * refused there, and deleted, so the person had to sign in every time.
 *
 * Pure: the caller does the encryption and the file.
 */

/** The session token for each service address. */
export type SavedSessions = Readonly<Record<string, string>>;

export function encodeSessions(sessions: SavedSessions): string {
  return JSON.stringify({ sessions });
}

/**
 * Read the saved sign-ins. An earlier build saved the token alone, without
 * saying whose it was: it is taken as `apiBase`'s, as that build would have.
 */
export function decodeSessions(text: string, apiBase: string): SavedSessions {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return text ? { [apiBase]: text } : {};
  }
  const sessions = (v as { sessions?: unknown } | null)?.sessions;
  if (typeof sessions !== "object" || sessions === null) return {};
  return Object.fromEntries(
    Object.entries(sessions).filter(
      (e): e is [string, string] => typeof e[1] === "string" && e[1] !== "",
    ),
  );
}

/** The sign-ins with this service's replaced, or removed when `token` is null. */
export function withSession(
  sessions: SavedSessions,
  apiBase: string,
  token: string | null,
): SavedSessions {
  const rest = Object.fromEntries(Object.entries(sessions).filter(([base]) => base !== apiBase));
  return token === null ? rest : { ...rest, [apiBase]: token };
}
