/**
 * The account name Windows makes for someone who signs in with a personal
 * Microsoft account and takes the default: up to five characters from the part
 * of the email before the "@". The rule and its test cases come from
 * docs/v2/research-windows-msa-username.md, which was checked against Windows
 * 11's own routine.
 *
 * It is a suggestion, not a fact: Windows adds a random ending when the name is
 * taken on that PC, and newer setups let the person choose the name.
 */

/** Skipped by Windows, with U+0001 to U+001F. One literal backslash. */
const EXCLUDED = ' ,"/\\[]:|<>+=;?*.';

/**
 * The first name Windows would try for this sign-in email, or null when
 * nothing in it survives the filter (Windows then makes up a name).
 * Throws for text that is not an email address.
 */
export function windowsMsaUsernameCandidate(email: string): string | null {
  if (typeof email !== "string") throw new TypeError("Expected an email string");
  const at = email.indexOf("@");
  if (at < 1 || at === email.length - 1 || email.includes("\0")) {
    throw new RangeError("Expected a Microsoft account sign-in email");
  }

  let local = email.slice(0, at);
  // Windows checks the whole local part for DOS device names before filtering.
  if (/^(?:aux|com[1-9]|con|lpt[1-9]|nul|prn)$/i.test(local)) {
    local += "_";
  } else {
    // The dotted-prefix table leaves NUL out.
    local = local.replace(/^(aux|com[1-9]|con|lpt[1-9]|prn)\./i, "$1_");
  }

  let candidate = "";
  // UTF-16 code units, as the Windows routine indexes WCHARs: five units, which
  // can end on half of a character outside the basic plane.
  for (let i = 0; i < local.length && candidate.length < 5; i++) {
    if (local.charCodeAt(i) > 0x1f && !EXCLUDED.includes(local.charAt(i))) {
      candidate += local.charAt(i);
    }
  }
  return candidate || null;
}

/**
 * The same, for text someone is still typing: null until it is an email
 * address, and null when Windows would make up a name.
 */
export function suggestWindowsAccountName(typed: string): string | null {
  const email = typed.trim();
  const at = email.indexOf("@");
  if (at < 1 || at === email.length - 1 || email.includes("\0")) return null;
  return windowsMsaUsernameCandidate(email);
}
