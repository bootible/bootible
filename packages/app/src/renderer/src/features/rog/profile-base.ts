/**
 * Which base a loaded profile leaves selected. Profiles load on the Customise
 * screen, after the user has already picked a base, so that pick wins: loading a
 * profile saved for Full ROG must not quietly turn a Raw Windows build into a
 * strip-kit one. The profile's base only fills in when nothing was picked yet.
 * `note` says so when the profile was saved for a different base.
 */
export function baseAfterProfileLoad(
  picked: string,
  saved: string | undefined,
  label: (id: string) => string,
): { baseId: string; note?: string } {
  if (!picked) return { baseId: saved ?? "" };
  if (saved && saved !== picked) {
    return {
      baseId: picked,
      note: `saved for ${label(saved)}; kept ${label(picked)}`,
    };
  }
  return { baseId: picked };
}
