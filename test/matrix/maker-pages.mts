/**
 * Checks the pages the device script reads for apps winget cannot install.
 *
 * Each such app names a page on its maker's site and a pattern for the download
 * link in that page (`makerDownload` in the catalog). The maker can change the
 * page at any time, and nothing else notices until a real device says "its page
 * names no download". This asks each page the way the device script does and
 * fails, naming the app, when a page gives no link or the link gives no file.
 *
 * Run: npx tsx test/matrix/maker-pages.mts
 */
import { fileURLToPath } from "node:url";
import { CATALOG } from "@bootible/core";

export type MakerPage = { name: string; page: string; link: string };
export type MakerPageResult = { name: string; ok: boolean; detail: string };

/** A caller named plainly, as the device script names itself: ES-DE's site
 *  answers a caller that calls itself a browser with a challenge page. */
const AGENT = { "user-agent": "bootible" };

export function makerPages(): MakerPage[] {
  return CATALOG.flatMap((app) =>
    app.makerDownload ? [{ name: app.name, page: app.makerDownload.page, link: app.makerDownload.link }] : [],
  );
}

/** The first link in the page's text that matches the app's pattern, or null. */
export function makerLink(text: string, link: string): string | null {
  return new RegExp(link).exec(text)?.[0] ?? null;
}

export async function checkMakerPage(app: MakerPage, get: typeof fetch = fetch): Promise<MakerPageResult> {
  const fail = (detail: string) => ({ name: app.name, ok: false, detail });
  let text: string;
  try {
    const page = await get(app.page, { headers: AGENT });
    if (!page.ok) return fail(`its page answered ${page.status}: ${app.page}`);
    text = await page.text();
  } catch (error) {
    return fail(`its page could not be reached: ${String(error)}`);
  }
  const url = makerLink(text, app.link);
  if (!url) return fail(`its page names no download: ${app.page}`);
  try {
    // The first byte is enough to know the file is there; some hosts refuse HEAD.
    const file = await get(url, { headers: { ...AGENT, range: "bytes=0-0" } });
    await file.body?.cancel();
    if (!file.ok) return fail(`its download answered ${file.status}: ${url}`);
  } catch (error) {
    return fail(`its download could not be reached: ${String(error)}`);
  }
  return { name: app.name, ok: true, detail: url };
}

async function main(): Promise<void> {
  const results = await Promise.all(makerPages().map((app) => checkMakerPage(app)));
  for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}: ${r.detail}`);
  if (results.length === 0) {
    console.log("FAIL no app in the catalog has a maker download, so nothing was checked");
    process.exit(1);
  }
  if (results.some((r) => !r.ok)) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
