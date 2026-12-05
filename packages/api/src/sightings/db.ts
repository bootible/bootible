/**
 * D1 data-access for the device registry. A sighting is what an Android device
 * says about itself, counted by model. Nothing here records who sent it.
 */
import type { Sighting } from "@bootible/core/sighting";
import type { D1Like } from "../db";

/** Most new rows one table accepts per day; known rows keep counting past it. */
export const NEW_ROWS_PER_DAY = 200;

type Outcome = "recorded" | "full";

/**
 * Count a sighting against its row, creating the row if there is room today.
 * `keyColumns` and `key` name the primary key of `table`. One statement, so two
 * first sightings of the same row at once both count, and a race cannot push a
 * day past the ceiling: the row is written only when it already exists or today
 * still has room, and the rows the statement changed say which happened.
 */
async function bump(
  db: D1Like,
  table: string,
  keyColumns: string[],
  key: string[],
  today: string,
): Promise<Outcome> {
  const keys = keyColumns.map((c) => `"${c}"`);
  const columns = [...keys, '"first_seen"', '"last_seen"'].join(", ");
  const marks = [...keys, "first_seen", "last_seen"].map(() => "?").join(", ");
  const where = keys.map((c) => `${c} = ?`).join(" AND ");
  const { meta } = await db
    .prepare(
      `INSERT INTO ${table} (${columns})
       SELECT ${marks}
       WHERE (SELECT COUNT(*) FROM ${table} WHERE "first_seen" = ?) < ?
          OR EXISTS (SELECT 1 FROM ${table} WHERE ${where})
       ON CONFLICT (${keys.join(", ")}) DO UPDATE SET
         "count" = "count" + 1, "last_seen" = excluded."last_seen"`,
    )
    .bind(...key, today, today, today, NEW_ROWS_PER_DAY, ...key)
    .run();
  return meta.changes > 0 ? "recorded" : "full";
}

/**
 * Record one sighting. `today` is "YYYY-MM-DD" (UTC). "full" means a new
 * make/model/device combination was refused by the daily ceiling; a full
 * chips or screens table never turns a recorded sighting into "full".
 */
export async function recordSighting(db: D1Like, s: Sighting, today: string): Promise<Outcome> {
  const outcome = await bump(
    db,
    "registry_sighting",
    ["make", "model", "device"],
    [s.make, s.model, s.device],
    today,
  );
  if (outcome === "full") return outcome;
  if (s.soc || s.platform) {
    await bump(
      db,
      "registry_sighting_chip",
      ["make", "model", "device", "soc", "platform"],
      [s.make, s.model, s.device, s.soc, s.platform],
      today,
    );
  }
  if (s.screens.length === 0) return outcome;
  await bump(
    db,
    "registry_sighting_screens",
    ["make", "model", "device", "screens"],
    [s.make, s.model, s.device, s.screens.join(",")],
    today,
  );
  return "recorded";
}
