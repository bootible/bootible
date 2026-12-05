import { beforeEach, describe, expect, it } from "vitest";
import type { D1Like } from "../db";
import { freshDb } from "../test-d1";
import { NEW_ROWS_PER_DAY, recordSighting } from "./db";

const thor = {
  make: "AYN",
  model: "AYN Thor",
  device: "thor",
  soc: "",
  platform: "",
  screens: [],
};
const nova = {
  make: "Moorechip",
  model: "Retroid Pocket Nova",
  device: "kalama",
  soc: "QCS8550",
  platform: "kalama",
  screens: [],
};
let db: D1Like;
beforeEach(() => {
  db = freshDb("0003_registry_sightings.sql", "0004_registry_sighting_chip.sql");
});
const rows = (t: string) =>
  db
    .prepare(`SELECT * FROM ${t}`)
    .all<Record<string, unknown>>()
    .then((r) => r.results);

describe("recordSighting", () => {
  it("inserts a new combination with count 1", async () => {
    expect(await recordSighting(db, thor, "2026-12-05")).toBe("recorded");
    expect(await rows("registry_sighting")).toEqual([
      {
        make: "AYN",
        model: "AYN Thor",
        device: "thor",
        count: 1,
        first_seen: "2026-12-05",
        last_seen: "2026-12-05",
      },
    ]);
  });

  it("counts a repeat and moves last_seen only", async () => {
    await recordSighting(db, thor, "2026-12-05");
    await recordSighting(db, thor, "2026-12-09");
    expect(await rows("registry_sighting")).toMatchObject([
      { count: 2, first_seen: "2026-12-05", last_seen: "2026-12-09" },
    ]);
  });

  it("stores screens in their own table, not in the main key", async () => {
    await recordSighting(db, { ...thor, screens: ["1080x1240", "1080x1920"] }, "2026-12-05");
    await recordSighting(db, { ...thor, screens: ["1080x1920"] }, "2026-12-05");
    expect(await rows("registry_sighting")).toMatchObject([{ count: 2 }]);
    expect((await rows("registry_sighting_screens")).map((r) => r.screens).sort()).toEqual([
      "1080x1240,1080x1920",
      "1080x1920",
    ]);
  });

  it("writes no screens row when none were sent", async () => {
    await recordSighting(db, thor, "2026-12-05");
    expect(await rows("registry_sighting_screens")).toEqual([]);
  });

  it("stores the chip in its own table, not in the main key", async () => {
    await recordSighting(db, nova, "2026-12-05");
    await recordSighting(db, { ...nova, soc: "SM8550" }, "2026-12-05");
    await recordSighting(db, nova, "2026-12-06");
    expect(await rows("registry_sighting")).toMatchObject([{ count: 3 }]);
    const chips = await rows("registry_sighting_chip");
    expect(chips.map((r) => [r.soc, r.platform, r.count]).sort()).toEqual([
      ["QCS8550", "kalama", 2],
      ["SM8550", "kalama", 1],
    ]);
  });

  it("writes a chip row when only the platform was reported", async () => {
    await recordSighting(db, { ...thor, platform: "kalama" }, "2026-12-05");
    expect(await rows("registry_sighting_chip")).toMatchObject([{ soc: "", platform: "kalama" }]);
  });

  it("writes no chip row when neither was reported", async () => {
    await recordSighting(db, thor, "2026-12-05");
    expect(await rows("registry_sighting_chip")).toEqual([]);
  });

  it("refuses new combinations at the daily ceiling but still counts known ones", async () => {
    for (let i = 0; i < NEW_ROWS_PER_DAY; i++) {
      await recordSighting(db, { ...thor, device: `d${i}` }, "2026-12-05");
    }
    expect(await recordSighting(db, { ...thor, device: "one-more" }, "2026-12-05")).toBe("full");
    expect(await recordSighting(db, { ...thor, device: "d0" }, "2026-12-05")).toBe("recorded");
    expect(await recordSighting(db, { ...thor, device: "one-more" }, "2026-12-06")).toBe(
      "recorded",
    );
    expect((await rows("registry_sighting")).length).toBe(NEW_ROWS_PER_DAY + 1);
  });

  it("records two first sightings of the same combination started together", async () => {
    const both = await Promise.all([
      recordSighting(db, thor, "2026-12-05"),
      recordSighting(db, thor, "2026-12-05"),
    ]);
    expect(both).toEqual(["recorded", "recorded"]);
    expect(await rows("registry_sighting")).toMatchObject([{ count: 2 }]);
  });

  it("has no column that could hold a sender", async () => {
    const cols = await db
      .prepare(`SELECT name FROM pragma_table_info('registry_sighting')`)
      .all<{ name: string }>();
    expect(cols.results.map((c) => c.name)).toEqual([
      "make",
      "model",
      "device",
      "count",
      "first_seen",
      "last_seen",
    ]);
  });

  it("has no column that could hold a sender in the chip table", async () => {
    const cols = await db
      .prepare(`SELECT name FROM pragma_table_info('registry_sighting_chip')`)
      .all<{ name: string }>();
    expect(cols.results.map((c) => c.name)).toEqual([
      "make",
      "model",
      "device",
      "soc",
      "platform",
      "count",
      "first_seen",
      "last_seen",
    ]);
  });

  it("has no column that could hold a sender in the screens table", async () => {
    const cols = await db
      .prepare(`SELECT name FROM pragma_table_info('registry_sighting_screens')`)
      .all<{ name: string }>();
    expect(cols.results.map((c) => c.name)).toEqual([
      "make",
      "model",
      "device",
      "screens",
      "count",
      "first_seen",
      "last_seen",
    ]);
  });
});
