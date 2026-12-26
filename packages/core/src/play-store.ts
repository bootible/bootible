/**
 * Play Store apps the person names themselves, beyond the ones bootible lists.
 * bootible cannot install from the Play Store: it opens the app's page on the
 * device and the person taps Install. What it needs for that is the app's
 * package, which it looks up from a link, a package or a name on the Play Store's
 * public pages.
 *
 * Pure, no Node imports: the caller hands in how to fetch a page.
 */

/** An app on the Play Store that the person named. */
export interface StoreApp {
  package: string;
  /** The app's name as the Play Store gives it. */
  name: string;
}

/** An Android package name: dotted parts of letters, digits and underscores, each
 *  starting with a letter. Nothing else reaches a command on the device. */
const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const NAME_LIMIT = 80;
/** How many of the person's own Play Store apps a setup keeps. */
export const STORE_APPS_LIMIT = 100;
/** The start of the id a step and the screen know one of these apps by. */
const OWN_ID = "store:";

export function isPlayPackage(text: string): boolean {
  return text.length <= 255 && PACKAGE.test(text);
}

/** The id of one of the person's own Play Store apps. */
export function storeAppId(pkg: string): string {
  return `${OWN_ID}${pkg}`;
}

/** The package behind such an id; null for any other id. */
export function storeAppPackage(id: string): string | null {
  if (!id.startsWith(OWN_ID)) return null;
  const pkg = id.slice(OWN_ID.length);
  return isPlayPackage(pkg) ? pkg : null;
}

/** The package a line names outright: a Play Store link (the web page or the
 *  `market://` form) or a package on its own. Null for anything else, a name
 *  included. */
export function parsePlayLink(text: string): string | null {
  const trimmed = text.trim();
  if (isPlayPackage(trimmed)) return trimmed;
  if (!/^(https?:\/\/|market:\/\/|play\.google\.com\/)/i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  const web =
    parsed.protocol !== "market:" &&
    parsed.host.toLowerCase() === "play.google.com" &&
    parsed.pathname.replace(/\/$/, "") === "/store/apps/details";
  const market = parsed.protocol === "market:" && parsed.host === "details";
  if (!web && !market) return null;
  const pkg = parsed.searchParams.get("id") ?? "";
  return isPlayPackage(pkg) ? pkg : null;
}

/** An app's page, in English so its title reads the same everywhere. */
export function playDetailsUrl(pkg: string): string {
  return `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}&hl=en`;
}

/** The Play Store's search for apps by name. */
export function playSearchUrl(name: string): string {
  return `https://play.google.com/store/search?q=${encodeURIComponent(name)}&c=apps&hl=en`;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith("#")) {
      const hex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** A name fit to show and keep: one line, no control characters, not too long. */
function cleanName(text: string): string {
  return [...text]
    .map((char) => ((char.codePointAt(0) ?? 0) < 0x20 ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_LIMIT);
}

/** The app's name from its Play Store page (the page's shared title, which ends
 *  " - Apps on Google Play"). Null when the page has none. */
export function parsePlayTitle(html: string): string | null {
  const title = /<meta\s+property="og:title"\s+content="([^"]*)"/i.exec(html)?.[1];
  if (title === undefined) return null;
  const name = cleanName(decodeEntities(title).replace(/\s+-\s+Apps on Google Play\s*$/i, ""));
  return name || null;
}

/** The packages a Play Store search page links to, in the page's order, once
 *  each. */
export function parsePlaySearch(html: string): string[] {
  const found = [...html.matchAll(/\/store\/apps\/details\?id=([A-Za-z0-9_.]+)/g)].flatMap((m) =>
    m[1] && isPlayPackage(m[1]) ? [m[1]] : [],
  );
  return [...new Set(found)];
}

/** A page as fetched: its HTTP status and text. */
export interface FetchedPage {
  status: number;
  text: string;
}

/** What looking a line up came to. */
export type StoreLookup =
  | { ok: true; app: StoreApp }
  /** `missing`: the Play Store has no such app. `unreachable`: it could not be
   *  asked, so nothing is known about the app. */
  | { ok: false; reason: "missing" | "unreachable" }
  /** bootible lists this app itself, under this id: it is picked there. */
  | { ok: false; reason: "listed"; id: string };

/** Find the app a line names: by its link or package, or else the first app the
 *  Play Store's own search gives for the words. `listed` gives the id bootible
 *  lists a package under, when it lists it. */
export async function lookUpStoreApp(
  line: string,
  get: (url: string) => Promise<FetchedPage>,
  listed: (pkg: string) => string | undefined = () => undefined,
): Promise<StoreLookup> {
  const text = line.trim();
  if (!text) return { ok: false, reason: "missing" };
  const page = async (url: string): Promise<FetchedPage | null> => {
    try {
      return await get(url);
    } catch {
      return null;
    }
  };
  let pkg = parsePlayLink(text);
  if (!pkg) {
    const search = await page(playSearchUrl(text));
    if (search?.status !== 200) return { ok: false, reason: "unreachable" };
    pkg = parsePlaySearch(search.text)[0] ?? null;
    if (!pkg) return { ok: false, reason: "missing" };
  }
  const id = listed(pkg);
  if (id !== undefined) return { ok: false, reason: "listed", id };
  const details = await page(playDetailsUrl(pkg));
  if (!details) return { ok: false, reason: "unreachable" };
  if (details.status === 404) return { ok: false, reason: "missing" };
  if (details.status !== 200) return { ok: false, reason: "unreachable" };
  return { ok: true, app: { package: pkg, name: parsePlayTitle(details.text) ?? pkg } };
}

/** The person's own Play Store apps as a setup keeps them: real packages only,
 *  once each, with a tidy name. */
export function normalizeStoreApps(value: unknown): StoreApp[] {
  if (!Array.isArray(value)) return [];
  const apps = new Map<string, StoreApp>();
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const { package: pkg, name } = entry as Partial<Record<keyof StoreApp, unknown>>;
    if (typeof pkg !== "string" || !isPlayPackage(pkg) || apps.has(pkg)) continue;
    apps.set(pkg, { package: pkg, name: (typeof name === "string" && cleanName(name)) || pkg });
    if (apps.size === STORE_APPS_LIMIT) break;
  }
  return [...apps.values()];
}
