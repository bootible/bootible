/**
 * D1 data-access for linking a handheld to an account. The handheld starts a
 * request and shows a short code; a phone that is signed in approves it; the
 * handheld then collects a token that reads profiles for an hour, or, when the
 * bootible app on the handheld is what asked, a device token (./device). The
 * request's secret and the token are stored only as hashes, so a copy of the
 * tables cannot be used to collect or read anything.
 */
import type { D1Like } from "../db";
import { type Asker, issueDeviceToken } from "./device";
import { randomHex, sha256Hex } from "./hash";

export const REQUEST_TTL_MS = 600_000;
export const TOKEN_TTL_MS = 3_600_000;
/** How long a handheld may wait for the phone to send saved passwords. */
export const SECRET_TTL_MS = 600_000;
/** No 0, 1, I, L or O, which look alike on a TV across the room. 31 characters. */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
/** The largest multiple of the alphabet size that fits in a byte (8 x 31). */
const UNBIASED_BYTES = 248;
const CODE_LENGTH = 4;

export type LinkStatus = "waiting" | "approved" | "refused";
export interface LinkStart {
  id: string;
  code: string;
  secret: string;
  expiresAt: number;
}
export type Collected =
  | { state: "waiting" }
  | { state: "refused" }
  | { state: "expired" }
  | { state: "approved"; token: string; expiresAt: number; email?: string; kind?: "device" };

interface RequestRow {
  secret_hash: string;
  status: LinkStatus;
  account_id: string | null;
  expires_at: number;
  client: string | null;
  device: string | null;
}

/** The app that started a request; null when the setup page did. */
function askerOf(row: { client: string | null; device: string | null } | null): Asker | null {
  return row?.client === "android" && row.device ? { client: "android", device: row.device } : null;
}

/** Characters drawn without modulo bias: bytes at or above 248 are thrown away. */
function randomCode(): string {
  let code = "";
  while (code.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(CODE_LENGTH * 2))) {
      if (byte < UNBIASED_BYTES && code.length < CODE_LENGTH) {
        code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      }
    }
  }
  return code;
}

/**
 * Start a request, for the setup page or for `asker`. Also deletes requests and
 * tokens past expiry, so nothing needs a sweeper.
 */
export async function startLink(
  db: D1Like,
  now: number,
  asker: Asker | null = null,
): Promise<LinkStart> {
  await db.prepare("DELETE FROM link_request WHERE expires_at <= ?").bind(now).run();
  await db.prepare("DELETE FROM link_token WHERE expires_at <= ?").bind(now).run();
  await db.prepare("DELETE FROM link_secret WHERE expires_at <= ?").bind(now).run();
  await db.prepare("DELETE FROM device_token WHERE expires_at <= ?").bind(now).run();
  const id = randomHex(16);
  const code = randomCode();
  const secret = randomHex(32);
  const expiresAt = now + REQUEST_TTL_MS;
  await db
    .prepare(
      `INSERT INTO link_request (id, code, secret_hash, status, account_id, expires_at, client, device)
       VALUES (?, ?, ?, 'waiting', NULL, ?, ?, ?)`,
    )
    .bind(
      id,
      code,
      await sha256Hex(secret),
      expiresAt,
      asker?.client ?? null,
      asker?.device ?? null,
    )
    .run();
  return { id, code, secret, expiresAt };
}

/** The code and status for the phone page; null when unknown or past expiry. */
export async function peekLink(
  db: D1Like,
  id: string,
  now: number,
): Promise<{ code: string; status: LinkStatus } | null> {
  return db
    .prepare("SELECT code, status FROM link_request WHERE id = ? AND expires_at > ?")
    .bind(id, now)
    .first<{ code: string; status: LinkStatus }>();
}

/** The app that started a request, for the phone's page to name; null when the setup page did. */
export async function linkAsker(db: D1Like, id: string): Promise<Asker | null> {
  return askerOf(
    await db
      .prepare("SELECT client, device FROM link_request WHERE id = ?")
      .bind(id)
      .first<{ client: string | null; device: string | null }>(),
  );
}

/**
 * waiting -> approved or refused. One conditional UPDATE, so two phones cannot
 * both decide: the rows it changed say whether this call was the one that did.
 */
export async function decideLink(
  db: D1Like,
  id: string,
  accountId: string,
  allow: boolean,
  now: number,
): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `UPDATE link_request SET status = ?, account_id = ?
       WHERE id = ? AND status = 'waiting' AND expires_at > ?`,
    )
    .bind(allow ? "approved" : "refused", accountId, id, now)
    .run();
  return meta.changes === 1;
}

/**
 * What the handheld sees when it asks. A wrong secret reads as "expired" so it
 * learns nothing about a request that is not its own. "approved" is returned
 * once: deleting the request is what claims it, and only the call that deleted
 * it makes the token.
 */
export async function collectLink(
  db: D1Like,
  id: string,
  secret: string,
  now: number,
): Promise<Collected> {
  const row = await db
    .prepare(
      "SELECT secret_hash, status, account_id, expires_at, client, device FROM link_request WHERE id = ?",
    )
    .bind(id)
    .first<RequestRow>();
  if (!row || row.expires_at <= now || row.secret_hash !== (await sha256Hex(secret))) {
    return { state: "expired" };
  }
  if (row.status === "waiting") return { state: "waiting" };
  if (row.status === "refused" || row.account_id === null) return { state: "refused" };

  // The handheld shows whose account said yes, so a stranger who scanned the code
  // first is seen. The email goes out; the account id never does. It is read
  // before the request is claimed, so a failed read leaves the code collectable.
  const user = await db
    .prepare('SELECT email FROM "user" WHERE id = ?')
    .bind(row.account_id)
    .first<{ email: string | null }>();

  const { meta } = await db
    .prepare("DELETE FROM link_request WHERE id = ? AND status = 'approved'")
    .bind(id)
    .run();
  if (meta.changes !== 1) return { state: "expired" };

  const email = user?.email ? { email: user.email } : {};
  const asker = askerOf(row);
  if (asker) {
    const issued = await issueDeviceToken(db, row.account_id, asker, now);
    return { state: "approved", ...issued, ...email, kind: "device" };
  }
  const token = randomHex(32);
  const expiresAt = now + TOKEN_TTL_MS;
  await db
    .prepare("INSERT INTO link_token (token_hash, account_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(token), row.account_id, expiresAt)
    .run();
  return { state: "approved", token, expiresAt, ...email };
}

/**
 * Saved passwords, locked on the phone for the handheld (design-web-signin.md,
 * choice B). The handheld collects its approval and the request row goes, often
 * before the phone has finished with the passphrase, so the place for a bundle
 * is its own row. It is made when the phone allows the request and carries what
 * the two later calls are checked against: the account that allowed it, and the
 * hash of the handheld's secret.
 */
export async function openLinkSecret(db: D1Like, id: string, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO link_secret (request_id, account_id, secret_hash, bundle, expires_at)
       SELECT id, account_id, secret_hash, NULL, ? FROM link_request
       WHERE id = ? AND status = 'approved' AND account_id IS NOT NULL`,
    )
    .bind(now + SECRET_TTL_MS, id)
    .run();
}

/**
 * The phone leaves its bundle, or with null says there is nothing to send, which
 * ends the handheld's wait. Only the account that allowed the request may do
 * either, and a bundle is left once.
 */
export async function putLinkSecret(
  db: D1Like,
  id: string,
  accountId: string,
  bundle: string | null,
  now: number,
): Promise<"ok" | "gone" | "taken"> {
  if (bundle === null) {
    const { meta } = await db
      .prepare("DELETE FROM link_secret WHERE request_id = ? AND account_id = ? AND bundle IS NULL")
      .bind(id, accountId)
      .run();
    return meta.changes === 1 ? "ok" : "gone";
  }
  const { meta } = await db
    .prepare(
      `UPDATE link_secret SET bundle = ?
       WHERE request_id = ? AND account_id = ? AND bundle IS NULL AND expires_at > ?`,
    )
    .bind(bundle, id, accountId, now)
    .run();
  if (meta.changes === 1) return "ok";
  const held = await db
    .prepare(
      "SELECT 1 AS held FROM link_secret WHERE request_id = ? AND account_id = ? AND expires_at > ?",
    )
    .bind(id, accountId, now)
    .first<{ held: number }>();
  return held ? "taken" : "gone";
}

/**
 * What the handheld gets when it asks: the bundle, once; null while the phone
 * has not sent one; "gone" when there is nothing to wait for. A wrong secret
 * reads as "gone" and leaves the row alone.
 */
export async function takeLinkSecret(
  db: D1Like,
  id: string,
  secret: string,
  now: number,
): Promise<string | null | "gone"> {
  const row = await db
    .prepare("SELECT secret_hash, bundle, expires_at FROM link_secret WHERE request_id = ?")
    .bind(id)
    .first<{ secret_hash: string; bundle: string | null; expires_at: number }>();
  if (!row || row.expires_at <= now || row.secret_hash !== (await sha256Hex(secret))) {
    return "gone";
  }
  if (row.bundle === null) return null;
  const { meta } = await db
    .prepare("DELETE FROM link_secret WHERE request_id = ? AND bundle IS NOT NULL")
    .bind(id)
    .run();
  return meta.changes === 1 ? row.bundle : "gone";
}

/** The account a token reads for; null when unknown or past expiry. */
export async function accountForToken(
  db: D1Like,
  token: string,
  now: number,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT account_id FROM link_token WHERE token_hash = ? AND expires_at > ?")
    .bind(await sha256Hex(token), now)
    .first<{ account_id: string }>();
  return row ? row.account_id : null;
}
