/**
 * Staged device matching, in the order Handheld Toolkit uses across 103 Android
 * handhelds (docs/v2/research-handheld-toolkit.md, "Device identification"):
 *
 *   1. the model string equals one of a candidate's aliases (trimmed, any case);
 *   2. the same after dropping everything but letters and digits (RP-Duo = rpduo);
 *   3. the model string contains an alias of 4+ letters and digits (a BIOS name
 *      such as "ROG Ally RC71L_RC71L" contains "RC71L").
 *
 * Each stage stops at the first safe answer. Two candidates matching at the same
 * stage are told apart by screen resolution; if that doesn't settle it, nothing
 * matches. A wrong device is worse than none: a match unlocks applying a setup.
 *
 * Pure, no Node imports.
 */

/** One device that could be the one plugged in. */
export interface ModelCandidate {
  id: string;
  /** Model strings this device reports (or has reported). */
  models: readonly string[];
  /** Screen sizes as "WIDTHxHEIGHT", either orientation. */
  resolutions?: readonly string[];
}

/** Lowercase letters and digits only. */
export function normaliseModel(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** "1080x1920" and "1920x1080" are the same panel (Android reports the native,
 *  often portrait, size). Returns "SHORTxLONG", or undefined if it isn't a size. */
export function normaliseResolution(s: string | undefined): string | undefined {
  const m = s?.match(/(\d+)\s*x\s*(\d+)/i);
  if (!m) return undefined;
  const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
  return `${a}x${b}`;
}

/** The id of the one candidate this model string (and resolution) identifies, or
 *  null when none does or the evidence can't separate two. */
export function matchModel(
  candidates: readonly ModelCandidate[],
  model: string | undefined,
  resolution?: string,
): string | null {
  const exact = (model ?? "").trim().toLowerCase();
  if (!exact) return null;
  const norm = normaliseModel(exact);
  const stages: ((alias: string) => boolean)[] = [
    (alias) => alias.trim().toLowerCase() === exact,
    (alias) => normaliseModel(alias) === norm,
    (alias) => {
      const a = normaliseModel(alias);
      return a.length >= 4 && norm.includes(a);
    },
  ];
  const res = normaliseResolution(resolution);
  for (const test of stages) {
    const hits = candidates.filter((c) => c.models.some(test));
    if (hits.length === 1) return hits[0]?.id ?? null;
    if (hits.length > 1) {
      const byRes = res
        ? hits.filter((c) => c.resolutions?.some((r) => normaliseResolution(r) === res))
        : [];
      return byRes.length === 1 ? (byRes[0]?.id ?? null) : null;
    }
  }
  return null;
}
