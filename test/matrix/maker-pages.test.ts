import { describe, expect, it } from "vitest";
import { checkMakerPage, makerLink, makerPages } from "./maker-pages.mts";

const APP = {
  name: "ES-DE",
  page: "https://maker.example/latest.json",
  link: 'https://files\\.maker\\.example/[^"]+-x64\\.exe',
};
const FILE = "https://files.maker.example/3.5.0/ES-DE_3.5.0-x64.exe";

/** A stand-in for the network: each address answers with a status and a body. */
function network(answers: Record<string, { status: number; body?: string }>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const answer = answers[String(input)];
    if (!answer) throw new Error("no such host");
    return new Response(answer.body ?? "", { status: answer.status });
  }) as typeof fetch;
}

describe("the maker pages in the catalog", () => {
  it("are all read over https, with a link pattern that names its host", () => {
    const pages = makerPages();
    expect(pages.length).toBeGreaterThan(0);
    for (const p of pages) {
      expect(p.page).toMatch(/^https:\/\//);
      expect(p.link).toMatch(/^https:\/\/[a-z0-9\\.-]+\//);
    }
  });
});

describe("makerLink", () => {
  it("takes the first link that matches", () => {
    expect(makerLink(`{"url": "${FILE}", "other": "${FILE}2"}`, APP.link)).toBe(FILE);
  });

  it("gives nothing when the page names no download", () => {
    expect(makerLink("<html>We have moved.</html>", APP.link)).toBeNull();
  });
});

describe("checkMakerPage", () => {
  it("passes when the page names a download that is there", async () => {
    const get = network({ [APP.page]: { status: 200, body: `"${FILE}"` }, [FILE]: { status: 206 } });
    expect(await checkMakerPage(APP, get)).toEqual({ name: "ES-DE", ok: true, detail: FILE });
  });

  it("fails when the page names no download", async () => {
    const get = network({ [APP.page]: { status: 200, body: "moved" } });
    expect(await checkMakerPage(APP, get)).toEqual({
      name: "ES-DE",
      ok: false,
      detail: `its page names no download: ${APP.page}`,
    });
  });

  it("fails when the page is gone", async () => {
    const get = network({ [APP.page]: { status: 404 } });
    expect((await checkMakerPage(APP, get)).detail).toBe(`its page answered 404: ${APP.page}`);
  });

  it("fails when the download it names is gone", async () => {
    const get = network({ [APP.page]: { status: 200, body: `"${FILE}"` }, [FILE]: { status: 404 } });
    expect((await checkMakerPage(APP, get)).detail).toBe(`its download answered 404: ${FILE}`);
  });

  it("fails, and does not throw, when the site cannot be reached", async () => {
    const result = await checkMakerPage(APP, network({}));
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("its page could not be reached");
  });
});
