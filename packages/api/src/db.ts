/**
 * D1 data-access for cloud profile sync (account-scoped). The server is a dumb
 * versioned store — merge/conflict logic lives in the client (see design.md).
 * Every query is scoped by `accountId` (the better-auth user id) so one account
 * can never read or write another's rows.
 */

/** The slice of the Cloudflare D1 API used here; the real `D1Database` satisfies it. */
export interface D1Like {
  prepare(query: string): D1StmtLike;
}
export interface D1StmtLike {
  bind(...values: unknown[]): D1StmtLike;
  first<T = unknown>(): Promise<T | null>;
  /** D1 reports the rows a write changed in `meta.changes`. */
  run(): Promise<{ meta: { changes: number } }>;
  all<T = unknown>(): Promise<{ results: T[] }>;
}

export interface ProfileSummaryRow {
  id: string;
  name: string;
  version: number;
  updated_at: number;
  deleted: number;
}
export interface ProfileRow extends ProfileSummaryRow {
  device_id: string | null;
  base_id: string | null;
  ui_json: string;
  secrets_enc: string | null;
}
export interface KeyRow {
  kdf: string;
  params_json: string;
  passphrase_salt: string;
  recovery_salt: string;
  wrapped_by_passphrase: string;
  wrapped_by_recovery: string;
  updated_at: number;
}

const PROFILE_COLS =
  "id, name, device_id, base_id, ui_json, secrets_enc, version, updated_at, deleted";

/** Lightweight list for the sync pull — summaries + tombstones, not the payloads. */
export function listProfiles(db: D1Like, accountId: string): Promise<ProfileSummaryRow[]> {
  return db
    .prepare("SELECT id, name, version, updated_at, deleted FROM profile WHERE account_id = ?")
    .bind(accountId)
    .all<ProfileSummaryRow>()
    .then((r) => r.results);
}

export function getProfile(db: D1Like, accountId: string, id: string): Promise<ProfileRow | null> {
  return db
    .prepare(`SELECT ${PROFILE_COLS} FROM profile WHERE account_id = ? AND id = ?`)
    .bind(accountId, id)
    .first<ProfileRow>();
}

/** Insert or replace a profile for this account (client owns versioning). */
export async function upsertProfile(db: D1Like, accountId: string, p: ProfileRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO profile (account_id, id, name, device_id, base_id, ui_json, secrets_enc, version, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, id) DO UPDATE SET
         name = excluded.name, device_id = excluded.device_id, base_id = excluded.base_id,
         ui_json = excluded.ui_json, secrets_enc = excluded.secrets_enc,
         version = excluded.version, updated_at = excluded.updated_at, deleted = excluded.deleted`,
    )
    .bind(
      accountId,
      p.id,
      p.name,
      p.device_id,
      p.base_id,
      p.ui_json,
      p.secrets_enc,
      p.version,
      p.updated_at,
      p.deleted,
    )
    .run();
}

/** What the app on a handheld sends when it saves: the name and the choices. */
export interface DeviceProfileSave {
  id: string;
  name: string;
  ui_json: string;
  updated_at: number;
}

/**
 * Add a profile saved by the app on a handheld. It starts at version 1 with no
 * saved passwords. False when the account already has a profile with this id:
 * nothing is replaced.
 */
export async function addProfileFromDevice(
  db: D1Like,
  accountId: string,
  p: DeviceProfileSave & { device_id: string },
): Promise<boolean> {
  const done = await db
    .prepare(
      `INSERT INTO profile (account_id, id, name, device_id, base_id, ui_json, secrets_enc, version, updated_at, deleted)
       VALUES (?, ?, ?, ?, NULL, ?, NULL, 1, ?, 0)
       ON CONFLICT(account_id, id) DO NOTHING`,
    )
    .bind(accountId, p.id, p.name, p.device_id, p.ui_json, p.updated_at)
    .run();
  return done.meta.changes === 1;
}

/**
 * Change a profile from the app on a handheld: its name and its choices, and
 * nothing else. The device it is for, what it was made from and its saved
 * passwords stay as stored. It lands only on a live profile for one of
 * `devices` that is still at `expectVersion`, and moves it to the next version,
 * all in one statement, so two saves cannot both land on the same version.
 */
export async function changeProfileFromDevice(
  db: D1Like,
  accountId: string,
  p: DeviceProfileSave,
  expectVersion: number,
  devices: readonly string[],
): Promise<boolean> {
  if (devices.length === 0) return false;
  const done = await db
    .prepare(
      `UPDATE profile SET name = ?, ui_json = ?, version = version + 1, updated_at = ?
       WHERE account_id = ? AND id = ? AND version = ? AND deleted = 0
         AND device_id IN (${devices.map(() => "?").join(", ")})`,
    )
    .bind(p.name, p.ui_json, p.updated_at, accountId, p.id, expectVersion, ...devices)
    .run();
  return done.meta.changes === 1;
}

/**
 * Save a profile from the app on a computer only if the account's copy is still
 * the one that app last saw: at `expectVersion`, or not there at all when that
 * is null. Each is one statement, so of two saves that started from the same
 * copy only one lands; the other app is told, and keeps both sets of changes.
 * What replaces a copy must carry a newer version than it: a save of the same
 * number would leave another computer, in step at that number, sure nothing
 * had changed.
 */
export async function saveProfileIfUnchanged(
  db: D1Like,
  accountId: string,
  p: ProfileRow,
  expectVersion: number | null,
): Promise<boolean> {
  const values = [
    p.name,
    p.device_id,
    p.base_id,
    p.ui_json,
    p.secrets_enc,
    p.version,
    p.updated_at,
    p.deleted,
  ];
  const done =
    expectVersion === null
      ? await db
          .prepare(
            `INSERT INTO profile (name, device_id, base_id, ui_json, secrets_enc, version, updated_at, deleted, account_id, id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(account_id, id) DO NOTHING`,
          )
          .bind(...values, accountId, p.id)
          .run()
      : await db
          .prepare(
            `UPDATE profile SET name = ?, device_id = ?, base_id = ?, ui_json = ?, secrets_enc = ?,
               version = ?, updated_at = ?, deleted = ?
             WHERE account_id = ? AND id = ? AND version = ? AND version < ?`,
          )
          .bind(...values, accountId, p.id, expectVersion, p.version)
          .run();
  return done.meta.changes === 1;
}

/** Mark a profile deleted (tombstone) so the delete propagates to other devices. */
export async function tombstoneProfile(
  db: D1Like,
  accountId: string,
  id: string,
  updatedAt: number,
): Promise<void> {
  await db
    .prepare(
      "UPDATE profile SET deleted = 1, version = version + 1, updated_at = ? WHERE account_id = ? AND id = ?",
    )
    .bind(updatedAt, accountId, id)
    .run();
}

export function getKeys(db: D1Like, accountId: string): Promise<KeyRow | null> {
  return db
    .prepare(
      "SELECT kdf, params_json, passphrase_salt, recovery_salt, wrapped_by_passphrase, wrapped_by_recovery, updated_at FROM account_keys WHERE account_id = ?",
    )
    .bind(accountId)
    .first<KeyRow>();
}

/** Store/replace the wrapped DEK material. Server can unwrap none of it. */
export async function putKeys(db: D1Like, accountId: string, k: KeyRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO account_keys (account_id, kdf, params_json, passphrase_salt, recovery_salt, wrapped_by_passphrase, wrapped_by_recovery, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET
         kdf = excluded.kdf, params_json = excluded.params_json,
         passphrase_salt = excluded.passphrase_salt, recovery_salt = excluded.recovery_salt,
         wrapped_by_passphrase = excluded.wrapped_by_passphrase,
         wrapped_by_recovery = excluded.wrapped_by_recovery, updated_at = excluded.updated_at`,
    )
    .bind(
      accountId,
      k.kdf,
      k.params_json,
      k.passphrase_salt,
      k.recovery_salt,
      k.wrapped_by_passphrase,
      k.wrapped_by_recovery,
      k.updated_at,
    )
    .run();
}

/** The account's passkeys, oldest first, without their key material. */
export async function listPasskeys(
  db: D1Like,
  userId: string,
): Promise<{ id: string; name: string | null; synced: boolean; createdAt: string | null }[]> {
  const { results } = await db
    .prepare(
      `SELECT "id", "name", "backedUp", "createdAt" FROM "passkey" WHERE "userId" = ? ORDER BY "createdAt", "id"`,
    )
    .bind(userId)
    .all<{ id: string; name: string | null; backedUp: number; createdAt: string | null }>();
  return results.map((r) => ({
    id: r.id,
    name: r.name,
    synced: !!r.backedUp,
    createdAt: r.createdAt,
  }));
}

/**
 * Replace the wrapped DEK material only if it is still the copy last read:
 * `expected` is that copy's updated_at. False when it has changed since, or has
 * gone. Two changes made from the same copy cannot both land.
 */
export async function replaceKeys(
  db: D1Like,
  accountId: string,
  k: KeyRow,
  expected: number,
): Promise<boolean> {
  const done = await db
    .prepare(
      `UPDATE account_keys SET kdf = ?, params_json = ?, passphrase_salt = ?, recovery_salt = ?,
         wrapped_by_passphrase = ?, wrapped_by_recovery = ?, updated_at = ?
       WHERE account_id = ? AND updated_at = ?`,
    )
    .bind(
      k.kdf,
      k.params_json,
      k.passphrase_salt,
      k.recovery_salt,
      k.wrapped_by_passphrase,
      k.wrapped_by_recovery,
      k.updated_at,
      accountId,
      expected,
    )
    .run();
  return done.meta.changes > 0;
}

/** Account deletion: wipe this account's profiles and wrapped key material. */
export async function deleteAccountData(db: D1Like, accountId: string): Promise<void> {
  await db.prepare("DELETE FROM profile WHERE account_id = ?").bind(accountId).run();
  await db.prepare("DELETE FROM account_keys WHERE account_id = ?").bind(accountId).run();
}

/**
 * Account deletion: what the account system's own delete leaves behind. Its
 * passkeys and two-factor secret, anything a phone was approving or collecting,
 * and codes still waiting to be used (a password reset holds the account's id).
 */
export async function deleteAccountRecords(db: D1Like, accountId: string): Promise<void> {
  const held: readonly [table: string, column: string][] = [
    ["passkey", "userId"],
    ["twoFactor", "userId"],
    ["link_secret", "account_id"],
    ["link_token", "account_id"],
    ["device_token", "account_id"],
    ["link_request", "account_id"],
    ["verification", "value"],
  ];
  for (const [table, column] of held) {
    await db.prepare(`DELETE FROM "${table}" WHERE "${column}" = ?`).bind(accountId).run();
  }
}
