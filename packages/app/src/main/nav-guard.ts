/**
 * Where the window may go. The app is one page: it never navigates away from
 * the file (or dev-server URL) it was loaded from, and only http(s) links are
 * handed to the system browser. Pure, so it runs under vitest.
 */

/** True for a link that is safe to hand to the system browser. */
export function isExternalHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * True when `target` is the page the app is already on, give or take the hash.
 * A dropped file, a link and a typed address all fail this, so the window stays
 * on the app.
 */
export function isSameAppPage(target: string, current: string): boolean {
  try {
    const a = new URL(target);
    const b = new URL(current);
    return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;
  } catch {
    return false;
  }
}
