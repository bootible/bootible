/**
 * D1 access for the files an account keeps. Every account query is scoped by
 * `accountId`, so one account can never read or change another's links. The
 * stored files themselves (`file_blob`) are shared: two accounts holding the
 * same file link to one row.
 */
import type { FileManifest } from "@bootible/core/account-files";
import type { D1Like } from "../db";

/** An account's link to a stored file, as the app reads it. */
export interface FileRow {
  id: string;
  ref: string;
  size: number;
  info_enc: string;
  updated_at: number;
}

const FILE_COLS = "id, ref, size, info_enc, updated_at";

export function listFiles(db: D1Like, accountId: string): Promise<FileRow[]> {
  return db
    .prepare(`SELECT ${FILE_COLS} FROM account_file WHERE account_id = ?`)
    .bind(accountId)
    .all<FileRow>()
    .then((r) => r.results);
}

export function getFile(db: D1Like, accountId: string, id: string): Promise<FileRow | null> {
  return db
    .prepare(`SELECT ${FILE_COLS} FROM account_file WHERE account_id = ? AND id = ?`)
    .bind(accountId, id)
    .first<FileRow>();
}

/** The bytes this account keeps, leaving out the file `exceptId` (the one being replaced). */
export async function accountBytes(
  db: D1Like,
  accountId: string,
  exceptId: string,
): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COALESCE(SUM(size), 0) AS total FROM account_file WHERE account_id = ? AND id != ?",
    )
    .bind(accountId, exceptId)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

/** A stored file's manifest, or null when no account has finished sending it. */
export async function getBlob(db: D1Like, ref: string): Promise<FileManifest | null> {
  const row = await db
    .prepare("SELECT size, chunks_json FROM file_blob WHERE ref = ?")
    .bind(ref)
    .first<{ size: number; chunks_json: string }>();
  return row ? { size: row.size, chunks: JSON.parse(row.chunks_json) as string[] } : null;
}

/** Record a stored file once every chunk of it is in the bucket. */
export async function putBlob(
  db: D1Like,
  ref: string,
  manifest: FileManifest,
  now: number,
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO file_blob (ref, size, chunks_json, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(ref) DO NOTHING",
    )
    .bind(ref, manifest.size, JSON.stringify(manifest.chunks), now)
    .run();
}

/** Link a stored file to this account under `id`, replacing what was there. */
export async function linkFile(db: D1Like, accountId: string, row: FileRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO account_file (account_id, id, ref, size, info_enc, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, id) DO UPDATE SET
         ref = excluded.ref, size = excluded.size, info_enc = excluded.info_enc,
         updated_at = excluded.updated_at`,
    )
    .bind(accountId, row.id, row.ref, row.size, row.info_enc, row.updated_at)
    .run();
}

export async function unlinkFile(db: D1Like, accountId: string, id: string): Promise<void> {
  await db
    .prepare("DELETE FROM account_file WHERE account_id = ? AND id = ?")
    .bind(accountId, id)
    .run();
}

/** Remove every link this account has, and say which stored files they pointed at. */
export async function unlinkAccount(db: D1Like, accountId: string): Promise<string[]> {
  const refs = await db
    .prepare("SELECT DISTINCT ref FROM account_file WHERE account_id = ?")
    .bind(accountId)
    .all<{ ref: string }>();
  await db.prepare("DELETE FROM account_file WHERE account_id = ?").bind(accountId).run();
  return refs.results.map((r) => r.ref);
}

/** True when some account still links to this stored file. */
export async function blobInUse(db: D1Like, ref: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS used FROM account_file WHERE ref = ? LIMIT 1")
    .bind(ref)
    .first<{ used: number }>();
  return row !== null;
}

export async function deleteBlob(db: D1Like, ref: string): Promise<void> {
  await db.prepare("DELETE FROM file_blob WHERE ref = ?").bind(ref).run();
}
