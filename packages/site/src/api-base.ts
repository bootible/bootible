/** The API a copy of the page talks to: the live site uses the live API, and every
 *  other host (Pages previews, a local copy) uses staging. */
export function apiBase(hostname: string): string {
  return hostname === "bootible.dev"
    ? "https://api.bootible.dev"
    : "https://api.staging.bootible.dev";
}
