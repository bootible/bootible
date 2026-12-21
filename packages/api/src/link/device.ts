/**
 * The bootible app on a handheld, signed in. It asks the way the setup page
 * does and a phone allows it; what it is given is a device token, which lasts
 * 30 days from its last use, reads profiles, and is listed in the account space
 * beside the browsers and PC apps, where it can be signed out.
 * (docs/v2/design-android-app-account.md)
 */
import type { SignInRow } from "../account";
import type { D1Like } from "../db";
import { randomHex, sha256Hex } from "./hash";

export const DEVICE_TTL_MS = 30 * 86_400_000;
/** A read moves the expiry on at most this often, so most reads write nothing. */
export const DEVICE_TOUCH_MS = 3_600_000;

const SCHEME = "Device ";
/** What the account space calls a device's row, so it is never taken for a browser's. */
const ROW_PREFIX = "device-";

/** What a start request says is asking. */
export interface Asker {
  client: "android";
  device: string;
}

/** The device's own name for itself, kept to what is safe to show and to store. */
const DEVICE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,39}$/;

/** `{"client":"android","device":"AYN Thor"}` -> an asker; null for anything else. */
export function parseAsker(body: unknown): Asker | null {
  if (!body || typeof body !== "object") return null;
  const { client, device } = body as { client?: unknown; device?: unknown };
  if (client !== "android") return null;
  const name = typeof device === "string" ? device.trim().replace(/\s+/g, " ") : "";
  return { client, device: DEVICE_NAME.test(name) ? name : "Android" };
}

/** "The bootible app on AYN Thor": the phone's page and the account space both say this. */
export const askerName = (asker: Pick<Asker, "device">): string =>
  `The bootible app on ${asker.device}`;

export interface DeviceRow {
  id: string;
  device: string;
  created_at: number;
  last_used_at: number;
}

/** Make a device's token. The token goes to the device once and is kept here as a hash. */
export async function issueDeviceToken(
  db: D1Like,
  accountId: string,
  asker: Asker,
  now: number,
): Promise<{ token: string; expiresAt: number }> {
  const token = randomHex(32);
  const expiresAt = now + DEVICE_TTL_MS;
  await db
    .prepare(
      `INSERT INTO device_token
         (id, token_hash, account_id, client, device, created_at, last_used_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      randomHex(8),
      await sha256Hex(token),
      accountId,
      asker.client,
      asker.device,
      now,
      now,
      expiresAt,
    )
    .run();
  return { token, expiresAt };
}

/**
 * "Authorization: Device <token>" -> the device and its account; null for any
 * other header, an unknown token, or one past its 30 days. A use moves the 30
 * days on.
 */
export async function deviceReader(
  db: D1Like,
  authorization: string | undefined,
  now: number,
): Promise<{ id: string; accountId: string } | null> {
  if (!authorization?.startsWith(SCHEME)) return null;
  const row = await db
    .prepare(
      "SELECT id, account_id, last_used_at FROM device_token WHERE token_hash = ? AND expires_at > ?",
    )
    .bind(await sha256Hex(authorization.slice(SCHEME.length).trim()), now)
    .first<{ id: string; account_id: string; last_used_at: number }>();
  if (!row) return null;
  if (now - row.last_used_at >= DEVICE_TOUCH_MS) {
    await db
      .prepare("UPDATE device_token SET last_used_at = ?, expires_at = ? WHERE id = ?")
      .bind(now, now + DEVICE_TTL_MS, row.id)
      .run();
  }
  return { id: row.id, accountId: row.account_id };
}

/** The account's devices still signed in at `now`. */
export async function listDevices(
  db: D1Like,
  accountId: string,
  now: number,
): Promise<DeviceRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, device, created_at, last_used_at FROM device_token
       WHERE account_id = ? AND expires_at > ?`,
    )
    .bind(accountId, now)
    .all<DeviceRow>();
  return results;
}

/** Devices as the account space lists them, beside the browsers and PC apps. */
export function deviceSignInRows(devices: readonly DeviceRow[], currentId = ""): SignInRow[] {
  return devices.map((d) => ({
    id: `${ROW_PREFIX}${d.id}`,
    device: askerName(d),
    startedAt: new Date(d.created_at).toISOString(),
    lastUsedAt: new Date(d.last_used_at).toISOString(),
    current: d.id === currentId,
  }));
}

/** The device id in a row id the account space sent; null when the row is not a device's. */
export function deviceRowId(rowId: string): string | null {
  return rowId.startsWith(ROW_PREFIX) ? rowId.slice(ROW_PREFIX.length) : null;
}

/** Sign one device out. False when the account has no such device. */
export async function endDevice(db: D1Like, accountId: string, id: string): Promise<boolean> {
  const { meta } = await db
    .prepare("DELETE FROM device_token WHERE account_id = ? AND id = ?")
    .bind(accountId, id)
    .run();
  return meta.changes === 1;
}

/** Sign every device of an account out; answers how many there were. */
export async function endDevices(db: D1Like, accountId: string): Promise<number> {
  const { meta } = await db
    .prepare("DELETE FROM device_token WHERE account_id = ?")
    .bind(accountId)
    .run();
  return meta.changes;
}
