import { describe, expect, it } from "vitest";
import { cabUrlFrom, catalogDriverUrl, driverMissNote, updateIdFrom } from "./update-catalog";

const ID = "0a1b2c3d-4e5f-6789-abcd-ef0123456789";
const SEARCH = `<a id="${ID}_link" href="javascript:void(0)">MediaTek - Net - 3.5.0.1</a>`;
const DIALOG = `downloadInformation[0].files[0].url = 'https://catalog.s.download.windowsupdate.com/d/drvs/x_driver.cab';`;

describe("the Update Catalog driver", () => {
  it("reads the update's ID and the .cab's address from the catalog's pages", () => {
    expect(updateIdFrom(SEARCH)).toBe(ID);
    expect(updateIdFrom("<p>no results</p>")).toBeUndefined();
    expect(cabUrlFrom(DIALOG)).toBe(
      "https://catalog.s.download.windowsupdate.com/d/drvs/x_driver.cab",
    );
  });

  it("searches, then asks the download dialog for that update", async () => {
    const asked: Array<{ url: string; body?: unknown }> = [];
    const url = await catalogDriverUrl("MediaTek Wi-Fi 6E MT7922", async (u, init) => {
      asked.push({ url: u, body: init?.body });
      return new Response(u.includes("Search.aspx") ? SEARCH : DIALOG);
    });
    expect(url).toMatch(/x_driver\.cab$/);
    expect(asked[0]?.url).toBe(
      "https://www.catalog.update.microsoft.com/Search.aspx?q=MediaTek%20Wi-Fi%206E%20MT7922",
    );
    expect(asked[1]?.body).toBe(`updateIDs=[{"size":0,"updateID":"${ID}"}]`);
  });

  it("says what went wrong when the catalog has no result", async () => {
    await expect(
      catalogDriverUrl("nothing", async () => new Response("<p>no results</p>")),
    ).rejects.toThrow("no catalog result parsed");
    expect(driverMissNote(new Error("no catalog result parsed"))).toMatch(
      /^WiFi driver not fetched.*connect WiFi after first boot\). no catalog result parsed$/,
    );
  });
});
