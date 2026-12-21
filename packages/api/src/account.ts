/**
 * What the account space reads and does that the account system's own calls do
 * not give it in a safe shape. A sign-in is known to the page by a short id made
 * from its token; the token itself never leaves the server.
 */

/** One place the account is signed in, as the account space shows it. */
export interface SignInRow {
  id: string;
  /** "Chrome on Windows", "The bootible app on Windows", or "Unknown device". */
  device: string;
  startedAt: string;
  lastUsedAt: string;
  /** The sign-in that asked. */
  current: boolean;
}

/** A stored sign-in, as much of it as this file reads. */
export interface StoredSignIn {
  token: string;
  userAgent?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  expiresAt: Date | string;
}

const OS: readonly [RegExp, string][] = [
  [/Windows/, "Windows"],
  [/Android/, "Android"],
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Macintosh|Mac OS X/, "Mac"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];

// Order matters: Edge and Opera also say Chrome, and Chrome also says Safari.
const BROWSER: readonly [RegExp, string][] = [
  [/Edg(?:A|iOS)?\//, "Edge"],
  [/OPR\//, "Opera"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];

/**
 * A name for where a sign-in came from, read from what the browser said it was.
 * The desktop app says "bootible/<version> (<system>)"; versions before it said
 * only "node".
 */
export function deviceName(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const os = OS.find(([pattern]) => pattern.test(ua))?.[1];
  if (/^bootible\//.test(ua)) return os ? `The bootible app on ${os}` : "The bootible app";
  if (/^node\b|undici|Electron\//.test(ua)) return "The bootible app";
  const browser = BROWSER.find(([pattern]) => pattern.test(ua))?.[1];
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? "Unknown device";
}

/**
 * What a sign-in handed to the desktop app is recorded as: what the app itself
 * says it is. The hand-over runs in the browser on the same computer, so the
 * browser names the system.
 */
export function appAgent(browserAgent: string | null | undefined): string {
  const os = OS.find(([pattern]) => pattern.test(browserAgent ?? ""))?.[1];
  if (!os) return "bootible/app";
  return `bootible/app (${os === "Mac" ? "Mac OS X" : os})`;
}

/** The id the page knows a sign-in by: the start of its token's SHA-256. */
export async function signInId(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest).slice(0, 8)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const iso = (at: Date | string): string => new Date(at).toISOString();

/** The sign-ins still good at `now`, the asking one first, then the latest used. */
export async function signInRows(
  stored: readonly StoredSignIn[],
  currentToken: string,
  now: number,
): Promise<SignInRow[]> {
  const live = stored.filter((s) => new Date(s.expiresAt).getTime() > now);
  return Promise.all(
    live.map(async (s) => ({
      id: await signInId(s.token),
      device: deviceName(s.userAgent),
      startedAt: iso(s.createdAt),
      lastUsedAt: iso(s.updatedAt),
      current: s.token === currentToken,
    })),
  ).then(inListOrder);
}

/** The order the account space lists sign-ins in: the asking one, then the latest used. */
export function inListOrder(rows: readonly SignInRow[]): SignInRow[] {
  return [...rows].sort(
    (a, b) => Number(b.current) - Number(a.current) || b.lastUsedAt.localeCompare(a.lastUsedAt),
  );
}

/** The stored sign-in the page called `id`, if it is one of these. */
export async function findSignIn(
  stored: readonly StoredSignIn[],
  id: string,
): Promise<StoredSignIn | null> {
  for (const s of stored) {
    if ((await signInId(s.token)) === id) return s;
  }
  return null;
}
