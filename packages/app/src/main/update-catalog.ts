/**
 * The WiFi driver from the Microsoft Update Catalog, for hosts without
 * prepare-usb.ps1: the same search, download and unpack it does (Resolve-Driver).
 * The catalog has no API, so its pages are read for the update's ID and the
 * .cab's address. A miss is not fatal to the write: Windows installs without the
 * driver and WiFi is connected after first boot.
 */
const CATALOG = "https://www.catalog.update.microsoft.com";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The first update's ID on a catalog search page, or undefined. */
export function updateIdFrom(searchPage: string): string | undefined {
  return (
    /updateIDs=.*?"([0-9a-f-]{36})"/.exec(searchPage)?.[1] ??
    /([0-9a-f-]{36})_link/.exec(searchPage)?.[1]
  );
}

/** The .cab (or .msu) address on the catalog's download dialog, or undefined. */
export function cabUrlFrom(dialog: string): string | undefined {
  return /(https?:\/\/[^']*\.(cab|msu))/.exec(dialog)?.[1];
}

async function text(response: Response): Promise<string> {
  if (!response.ok) throw new Error(`the catalog answered ${response.status}`);
  return response.text();
}

/** The address of the driver's .cab for a search, from the catalog. */
export async function catalogDriverUrl(query: string, fetchFn: Fetch = fetch): Promise<string> {
  const search = await text(await fetchFn(`${CATALOG}/Search.aspx?q=${encodeURIComponent(query)}`));
  const id = updateIdFrom(search);
  if (!id) throw new Error("no catalog result parsed");
  const body = `updateIDs=[{"size":0,"updateID":"${id}"}]`;
  const dialog = await text(
    await fetchFn(`${CATALOG}/DownloadDialog.aspx`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    }),
  );
  const url = cabUrlFrom(dialog);
  if (!url) throw new Error("no download URL parsed");
  return url;
}

/** Why the driver couldn't be fetched, in the words prepare-usb.ps1 uses. */
export function driverMissNote(error: unknown): string {
  return `WiFi driver not fetched, so the stick is written without it (connect WiFi after first boot). ${(error as Error).message}`;
}
