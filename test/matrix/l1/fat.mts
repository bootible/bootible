/** Characters Windows refuses in a FAT or exFAT name (control characters are checked by code). */
const ILLEGAL = new Set(["<", ">", ":", '"', "\\", "|", "?", "*"]);

function hasIllegalChar(segment: string): boolean {
  return [...segment].some((c) => ILLEGAL.has(c) || c.charCodeAt(0) < 0x20);
}

/** Why a bundle path can't live on a FAT or exFAT stick, or null if it can. */
export function fatPathProblem(path: string): string | null {
  for (const segment of path.split("/")) {
    if (segment.length === 0) return "has an empty path segment";
    if (segment.length > 255) return `"${segment.slice(0, 20)}…" is longer than 255 characters`;
    if (hasIllegalChar(segment)) return `"${segment}" has a character FAT can't store`;
    if (/[. ]$/.test(segment)) return `"${segment}" ends in a dot or a space, which Windows drops`;
  }
  return null;
}
