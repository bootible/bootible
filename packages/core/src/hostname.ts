/** A valid Windows computer name from arbitrary input: alphanumeric + hyphen,
 *  <=15 chars. Empty if nothing usable. Pure, so the app can show the name a
 *  device will really get while it is being typed, and main can bake the same. */
export function windowsComputerName(raw: string | undefined): string {
  return (raw ?? "")
    .trim()
    .replace(/[^A-Za-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 15);
}
