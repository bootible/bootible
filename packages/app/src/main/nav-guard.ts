/**
 * Where the window may go. The app is one page: it never navigates away from
 * the file (or dev-server URL) it was loaded from. http(s) links go to the system
 * browser, and the two macOS settings links bootible offers go to System
 * Settings. Pure, so it runs under vitest.
 */
import { MAC_FULL_DISK_ACCESS, MAC_PRIVACY_SETTINGS } from "./errors";

/** True for a link that is safe to hand to the system browser. */
export function isExternalHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** Settings pages a link may open besides web pages, only on a Mac: Full Disk
 *  Access (writing a drive) and Local Network (finding a device). */
const SETTINGS_LINKS: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: [MAC_FULL_DISK_ACCESS.url, MAC_PRIVACY_SETTINGS.url],
};

/** True for a link the system may open: a web page, or a settings page named above. */
export function isOpenableLink(url: string, platform: NodeJS.Platform = process.platform): boolean {
  return isExternalHttpUrl(url) || (SETTINGS_LINKS[platform]?.includes(url) ?? false);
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
