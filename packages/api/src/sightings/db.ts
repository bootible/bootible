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
 * `keyColumns` and `key` name the primary key of `table`.
 */
async function bump(
  db: D1Like,
  table: string,
  keyColumns: string[],
  key: string[],
  today: string,
): Promise<Outcome> {
  const where = keyColumns.map((c) => `"${c}" = ?`).join(" AND ");
  const existing = await db
    .prepare(`SELECT 1 AS found FROM ${table} WHERE ${where}`)
    .bind(...key)
    .first();
  if (existing) {
    await db
      .prepare(`UPDATE ${table} SET "count" = "count" + 1, "last_seen" = ? WHERE ${where}`)
      .bind(today, ...key)
      .run();
    return "recorded";
  }
  const added = await db
    .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE "first_seen" = ?`)
    .bind(today)
    .first<{ n: number }>();
  if ((added?.n ?? 0) >= NEW_ROWS_PER_DAY) return "full";
  const columns = [...keyColumns, "first_seen", "last_seen"].map((c) => `"${c}"`).join(", ");
  const marks = [...keyColumns, "first_seen", "last_seen"].map(() => "?").join(", ");
  await db
    .prepare(`INSERT INTO ${table} (${columns}) VALUES (${marks})`)
    .bind(...key, today, today)
    .run();
  return "recorded";
}

/**
 * Record one sighting. `today` is "YYYY-MM-DD" (UTC). "full" means a new
 * make/model/device combination was refused by the daily ceiling; a full
 * screens table never turns a recorded sighting into "full".
 */
export async function recordSighting(db: D1Like, s: Sighting, today: string): Promise<Outcome> {
  const outcome = await bump(
    db,
    "registry_sighting",
    ["make", "model", "device"],
    [s.make, s.model, s.device],
    today,
  );
  if (outcome === "full" || s.screens.length === 0) return outcome;
  await bump(
    db,
    "registry_sighting_screens",
    ["make", "model", "device", "screens"],
    [s.make, s.model, s.device, s.screens.join(",")],
    today,
  );
  return "recorded";
}
