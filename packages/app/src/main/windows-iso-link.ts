/**
 * A Windows 11 ISO download link from Microsoft, on every system the app runs on.
 *
 * This is the conversation Fido (github.com/pbatard/Fido) has with Microsoft's
 * download service, made from the app: open a session, pass Microsoft's checks on
 * it, list the languages for the edition, then ask for the links for one language.
 * The Windows writer used to download Fido and run it as administrator; it is now
 * handed the link instead (-IsoUrl), so no downloaded script is ever run.
 *
 * Microsoft changes the edition IDs with each Windows release, and Fido is updated
 * when it does, so the IDs and the service's constants are read from the current
 * Fido script (as data: nothing in it is run). The values below are used when that
 * can't be read.
 */
import { randomUUID } from "node:crypto";

/** Which image: Fido's -Rel, -Ed, -Lang and -Arch. */
export interface IsoChoice {
  rel: string;
  ed: string;
  lang: string;
  arch: string;
}

/** Microsoft's download service constants, and the Windows 11 releases and editions. */
export interface FidoData {
  orgId: string;
  profileId: string;
  instanceId: string;
  /** Newest first, as Fido lists them. */
  releases: { name: string; editions: { name: string; ids: number[] }[] }[];
}

export const FIDO_SCRIPT_URL = "https://github.com/pbatard/Fido/raw/master/Fido.ps1";

/** Fido 1.72's values (Windows 11 26H2), for when the current script can't be read. */
export const FIDO_FALLBACK: FidoData = {
  orgId: "y6jn8c31",
  profileId: "606624d44113",
  instanceId: "560dc9f3-1aa5-4a2f-b63c-9e18f8d0e175",
  releases: [{ name: "26H2", editions: [{ name: "Windows 11 Home/Pro/Edu", ids: [3813, 3816] }] }],
};

const REFERER = "https://www.microsoft.com/software-download/windows11";
const LOCALE = "en-US";
const ARCH_BY_TYPE: Record<number, string> = { 0: "x86", 1: "x64", 2: "ARM64" };

/** Read the constants and the Windows 11 block from Fido's text, or null. */
export function parseFido(text: string): FidoData | null {
  const constant = (name: string) => new RegExp(`\\$${name}\\s*=\\s*"([^"]+)"`).exec(text)?.[1];
  const orgId = constant("OrgId");
  const profileId = constant("ProfileId");
  const instanceId = constant("InstanceId");
  const start = text.indexOf('@("Windows 11", "windows11")');
  if (!orgId || !profileId || !instanceId || start < 0) return null;
  const end = text.indexOf('@("Windows 10"', start);
  const block = text.slice(start, end > start ? end : undefined);

  const releases: FidoData["releases"] = [];
  for (const line of block.split(/\r?\n/).slice(1)) {
    const [, editionName, idList] = /@\("([^"]+)",\s*@\(([\d,\s]+)\)\)/.exec(line) ?? [];
    if (editionName && idList) {
      const ids = idList
        .split(",")
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      releases.at(-1)?.editions.push({ name: editionName.trim(), ids });
      continue;
    }
    const releaseName = /^\s*"([^"]+)",?\s*$/.exec(line)?.[1];
    if (releaseName) releases.push({ name: releaseName, editions: [] });
  }
  const usable = releases.filter((r) => r.editions.some((e) => e.ids.length > 0));
  return usable.length > 0 ? { orgId, profileId, instanceId, releases: usable } : null;
}

/** The edition IDs for a choice, as Fido picks them: "Latest" is the first
 *  release, and the edition is matched as a pattern, ignoring case. */
export function editionIds(data: FidoData, choice: IsoChoice): number[] {
  const release =
    choice.rel === "Latest"
      ? data.releases[0]
      : data.releases.find((r) => r.name.startsWith(choice.rel));
  if (!release) throw new Error(`Windows 11 has no release "${choice.rel}"`);
  const pattern = new RegExp(choice.ed, "i");
  const edition = release.editions.find((e) => pattern.test(e.name));
  if (!edition) throw new Error(`Windows 11 ${release.name} has no edition "${choice.ed}"`);
  return edition.ids;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface IsoLinkDeps {
  fetch: Fetch;
  /** Wait between tries; the service sometimes answers empty the first time. */
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  newSessionId: () => string;
}

const realDeps: IsoLinkDeps = {
  fetch: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
  newSessionId: () => randomUUID(),
};

interface SkuReply {
  Skus?: { Id: string; Language: string }[];
  Errors?: { Type?: number; Value: string }[];
}

interface LinksReply {
  ProductDownloadOptions?: { DownloadType: number; Uri: string }[];
  Errors?: { Type?: number; Value: string }[];
}

/** The service's own error text, or the HTTP status. */
async function json<T>(response: Response): Promise<T | null> {
  if (!response.ok) throw new Error(`Microsoft's server answered ${response.status}`);
  const text = await response.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("Microsoft's server sent something that isn't a reply bootible understands");
  }
}

/** Open a session and pass Microsoft's checks on it, as the download page does. */
async function openSession(data: FidoData, d: IsoLinkDeps): Promise<string> {
  const session = d.newSessionId();
  await d.fetch(`https://vlscppe.microsoft.com/tags?org_id=${data.orgId}&session_id=${session}`, {
    redirect: "manual",
  });
  const mdt = await d.fetch(
    `https://ov-df.microsoft.com/mdt.js?instanceId=${data.instanceId}&PageId=si&session_id=${session}`,
    { redirect: "manual" },
  );
  const script = await mdt.text();
  const w = /[?&]w=([A-F0-9]+)/.exec(script)?.[1];
  const rticks = /rticks="\+?(\d+)/.exec(script)?.[1];
  if (!w || !rticks) throw new Error("Could not extract ov-df data");
  await d.fetch(
    `https://ov-df.microsoft.com/?session_id=${session}&CustomerId=${data.instanceId}&PageId=si&w=${w}&mdt=${d.now()}&rticks=${rticks}`,
    { redirect: "manual" },
  );
  return session;
}

const service = "https://www.microsoft.com/software-download-connector/api";

/** The ISO's download link for a choice. Throws "Couldn't get a download link
 *  from Microsoft: <reason>", which the app explains (errors.ts). */
export async function windowsIsoLink(
  choice: IsoChoice,
  data: FidoData,
  deps: Partial<IsoLinkDeps> = {},
): Promise<string> {
  const d = { ...realDeps, ...deps };
  try {
    const ids = editionIds(data, choice);
    const language = new RegExp(`^${choice.lang.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
    const skus: { session: string; sku: string }[] = [];
    for (const id of ids) {
      const session = await openSession(data, d);
      const url = `${service}/getskuinformationbyproductedition?profile=${data.profileId}&productEditionId=${id}&SKU=undefined&friendlyFileName=undefined&Locale=${LOCALE}&sessionID=${session}`;
      let reply: SkuReply | null = null;
      for (let attempt = 0; ; attempt++) {
        if (attempt > 0) await d.sleep(2000);
        reply = await json<SkuReply>(await d.fetch(url));
        if (reply && !reply.Errors?.length && reply.Skus?.length) break;
        if (attempt >= 2) {
          throw new Error(reply?.Errors?.[0]?.Value ?? "Could not retrieve languages from server");
        }
      }
      for (const sku of reply?.Skus ?? []) {
        if (language.test(sku.Language)) skus.push({ session, sku: sku.Id });
      }
    }
    if (skus.length === 0) throw new Error(`No ${choice.lang} download for this edition`);

    for (const { session, sku } of skus) {
      const url = `${service}/GetProductDownloadLinksBySku?profile=${data.profileId}&productEditionId=undefined&SKU=${sku}&friendlyFileName=undefined&Locale=${LOCALE}&sessionID=${session}`;
      const reply = await json<LinksReply>(await d.fetch(url, { headers: { Referer: REFERER } }));
      const error = reply?.Errors?.[0];
      if (error) {
        throw new Error(
          error.Type === 9
            ? `Your IP address has been banned by Microsoft for issuing too many ISO download requests (message code 715-123130, session ID ${session})`
            : error.Value,
        );
      }
      const link = reply?.ProductDownloadOptions?.find(
        (o) => ARCH_BY_TYPE[o.DownloadType]?.toLowerCase() === choice.arch.toLowerCase(),
      );
      if (link?.Uri?.startsWith("https")) return link.Uri;
    }
    throw new Error(`No ${choice.arch} download for this edition`);
  } catch (error) {
    const reason = (error as Error).message.replace(/\s+/g, " ").trim().replace(/\.$/, "");
    throw new Error(`Couldn't get a download link from Microsoft: ${reason}`);
  }
}

/** The ISO's download link for a choice, with Fido's current data read over the
 *  network. What every writer uses. */
export async function fetchWindowsIsoLink(choice: IsoChoice): Promise<string> {
  return windowsIsoLink(choice, await currentFidoData(async (url) => (await fetch(url)).text()));
}

/** Fido's current data, or the built-in values when it can't be fetched or read. */
export async function currentFidoData(
  fetchText: (url: string) => Promise<string>,
): Promise<FidoData> {
  try {
    return parseFido(await fetchText(FIDO_SCRIPT_URL)) ?? FIDO_FALLBACK;
  } catch {
    return FIDO_FALLBACK;
  }
}
