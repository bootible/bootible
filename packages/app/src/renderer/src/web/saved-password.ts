// The Sunshine password for the profile loaded from the account, when the
// person's phone has sent it (docs/v2/design-web-signin.md, choice B).
//
// It is never put with the page's choices: those are kept for a reload
// (web/keep) and sent for a short code (web/code), and a password must be in
// neither. The download step asks here instead, at the moment it makes the
// script, so a password that arrives late is still used.

let source: (() => string | undefined) | null = null;

/** Set by the saved-profiles view, which holds the sign-in. */
export function setSavedPasswordSource(from: (() => string | undefined) | null): void {
  source = from;
}

/** The loaded profile's saved Sunshine password, or nothing. */
export function savedSunshinePass(): string | undefined {
  return source?.() || undefined;
}
