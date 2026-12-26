import { describe, expect, it } from "vitest";
import {
  type FetchedPage,
  lookUpStoreApp,
  normalizeStoreApps,
  parsePlayLink,
  parsePlaySearch,
  parsePlayTitle,
  STORE_APPS_LIMIT,
  storeAppId,
  storeAppPackage,
} from "./play-store";

const STARDEW = "com.chucklefish.stardewvalley";
/** The parts of the Play Store's pages the lookup reads (shapes read off the
 *  live pages, 20 December 2026). */
const detailsPage = (title: string) =>
  `<html><head><meta property="og:title" content="${title} - Apps on Google Play"></head></html>`;
const searchPage = (...ids: string[]) =>
  ids.map((id) => `<a href="/store/apps/details?id=${id}">x</a>`).join("") +
  `<a href="/store/apps/details?id=${ids[0]}">again</a>`;

describe("parsePlayLink", () => {
  it("reads the package from a Play Store link, however it was pasted", () => {
    for (const text of [
      STARDEW,
      `  https://play.google.com/store/apps/details?id=${STARDEW}&hl=en_NZ&gl=US  `,
      `play.google.com/store/apps/details?id=${STARDEW}`,
      `http://play.google.com/store/apps/details/?id=${STARDEW}`,
      `market://details?id=${STARDEW}`,
    ]) {
      expect(parsePlayLink(text), text).toBe(STARDEW);
    }
  });

  it("takes nothing else for a package: a name, another site, or text made to break out", () => {
    for (const text of [
      "",
      "Stardew Valley",
      "stardew",
      "Dr. Mario",
      "https://example.com/store/apps/details?id=com.example.app",
      "https://play.google.com/store/books/details?id=com.example.app",
      "https://play.google.com/store/apps/details?id=x'; reboot",
      "https://play.google.com/store/apps/details",
      "com.example.app'; reboot",
      "com..example",
      "1com.example",
    ]) {
      expect(parsePlayLink(text), text).toBeNull();
    }
  });
});

describe("the id of one of the person's own apps", () => {
  it("carries the package and gives it back, and nothing but a package", () => {
    expect(storeAppId(STARDEW)).toBe(`store:${STARDEW}`);
    expect(storeAppPackage(`store:${STARDEW}`)).toBe(STARDEW);
    expect(storeAppPackage("chrome")).toBeNull();
    expect(storeAppPackage(STARDEW)).toBeNull();
    expect(storeAppPackage("store:x'; reboot")).toBeNull();
  });
});

describe("reading the Play Store's pages", () => {
  it("takes the app's name from its page", () => {
    expect(parsePlayTitle(detailsPage("Stardew Valley"))).toBe("Stardew Valley");
    expect(parsePlayTitle(detailsPage("Tom &amp; Jerry&#39;s &#x41;pp"))).toBe("Tom & Jerry's App");
    expect(parsePlayTitle("<html></html>")).toBeNull();
    expect(parsePlayTitle(detailsPage(""))).toBeNull();
  });

  it("takes the apps a search found, in order, once each", () => {
    expect(parsePlaySearch(searchPage(STARDEW, "com.other.app"))).toEqual([
      STARDEW,
      "com.other.app",
    ]);
    expect(parsePlaySearch("<html>no results</html>")).toEqual([]);
  });
});

describe("lookUpStoreApp", () => {
  const pages = (answers: Record<string, FetchedPage>) => {
    const asked: string[] = [];
    const get = async (url: string): Promise<FetchedPage> => {
      asked.push(url);
      const hit = Object.entries(answers).find(([part]) => url.includes(part));
      return hit ? hit[1] : { status: 404, text: "" };
    };
    return { asked, get };
  };

  it("names an app from its link without searching", async () => {
    const { asked, get } = pages({
      [`details?id=${STARDEW}`]: { status: 200, text: detailsPage("Stardew Valley") },
    });
    expect(
      await lookUpStoreApp(`https://play.google.com/store/apps/details?id=${STARDEW}`, get),
    ).toEqual({ ok: true, app: { package: STARDEW, name: "Stardew Valley" } });
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toContain("search");
  });

  it("says so when the app is one bootible lists itself, and looks no further", async () => {
    const { asked, get } = pages({
      "search?q=authy": { status: 200, text: searchPage("com.authy.authy") },
    });
    const listed = (pkg: string) => (pkg === "com.authy.authy" ? "authy" : undefined);
    expect(await lookUpStoreApp("authy", get, listed)).toEqual({
      ok: false,
      reason: "listed",
      id: "authy",
    });
    expect(asked.some((url) => url.includes("details?id="))).toBe(false);
    expect(await lookUpStoreApp("com.authy.authy", get, listed)).toEqual({
      ok: false,
      reason: "listed",
      id: "authy",
    });
  });

  it("finds an app by name: the first the Play Store's search gives", async () => {
    const { asked, get } = pages({
      "search?q=stardew%20valley": { status: 200, text: searchPage(STARDEW, "com.other.app") },
      [`details?id=${STARDEW}`]: { status: 200, text: detailsPage("Stardew Valley") },
    });
    expect(await lookUpStoreApp("  stardew valley ", get)).toEqual({
      ok: true,
      app: { package: STARDEW, name: "Stardew Valley" },
    });
    expect(asked).toHaveLength(2);
  });

  it("says the Play Store has no such app, for a dead link or a name nothing matches", async () => {
    const { get } = pages({ "search?q=": { status: 200, text: "<html></html>" } });
    expect(await lookUpStoreApp("com.gone.app", get)).toEqual({ ok: false, reason: "missing" });
    expect(await lookUpStoreApp("no such app", get)).toEqual({ ok: false, reason: "missing" });
    expect(await lookUpStoreApp("   ", get)).toEqual({ ok: false, reason: "missing" });
  });

  it("does not call an app missing when the Play Store could not be asked", async () => {
    const offline = async (): Promise<FetchedPage> => {
      throw new Error("offline");
    };
    expect(await lookUpStoreApp(STARDEW, offline)).toEqual({ ok: false, reason: "unreachable" });
    expect(await lookUpStoreApp("stardew", offline)).toEqual({ ok: false, reason: "unreachable" });
    const busy = async (): Promise<FetchedPage> => ({ status: 429, text: "" });
    expect(await lookUpStoreApp(STARDEW, busy)).toEqual({ ok: false, reason: "unreachable" });
    expect(await lookUpStoreApp("stardew", busy)).toEqual({ ok: false, reason: "unreachable" });
  });

  it("keeps the package as the name when the page gives none", async () => {
    const { get } = pages({ [`details?id=${STARDEW}`]: { status: 200, text: "<html></html>" } });
    expect(await lookUpStoreApp(STARDEW, get)).toEqual({
      ok: true,
      app: { package: STARDEW, name: STARDEW },
    });
  });
});

describe("normalizeStoreApps", () => {
  it("keeps real packages once each, with a one-line name", () => {
    expect(
      normalizeStoreApps([
        { package: STARDEW, name: "  Stardew\n Valley " },
        { package: STARDEW, name: "again" },
        { package: "x'; reboot", name: "bad" },
        { package: "com.no.name" },
        "com.just.text",
        null,
      ]),
    ).toEqual([
      { package: STARDEW, name: "Stardew Valley" },
      { package: "com.no.name", name: "com.no.name" },
    ]);
    expect(normalizeStoreApps(undefined)).toEqual([]);
    expect(normalizeStoreApps("nope")).toEqual([]);
  });

  it("keeps no more than the limit", () => {
    const many = Array.from({ length: STORE_APPS_LIMIT + 5 }, (_, i) => ({
      package: `com.example.app${i}`,
      name: `App ${i}`,
    }));
    expect(normalizeStoreApps(many)).toHaveLength(STORE_APPS_LIMIT);
  });
});
