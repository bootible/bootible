/**
 * The sync key as it is kept on this PC between runs: the unwrapped data key
 * together with whose it is. A saved key is only used again when the account
 * signed in, the service address and the key on the server are all the ones it
 * was unlocked against, so a key can never be applied to another account's data.
 *
 * Pure: the caller does the encryption, the file and the network.
 */
import { createHash } from "node:crypto";
import type { KeyMaterialDTO } from "@bootible/core";

export interface SavedKey {
  /** The account the key was unlocked for. */
  accountId: string;
  /** The service address it was unlocked against. */
  apiBase: string;
  /** Which key on the server it is: see {@link serverKeyId}. */
  keyId: string;
  /** The data key, base64. */
  dek: string;
}

/** What a saved key is checked against: who is signed in, where, and their key. */
export interface KeyOwner {
  accountId: string;
  apiBase: string;
  /** The id of the key the server holds for the account; null when it has none. */
  keyId: string | null;
}

/**
 * Names the key the server holds, without the passphrase. The recovery wrapping
 * is made once with the key and never changes (a new passphrase re-wraps only the
 * passphrase side), so it stays the same for as long as the key is the same key.
 */
export function serverKeyId(
  dto: Pick<KeyMaterialDTO, "recovery_salt" | "wrapped_by_recovery">,
): string {
  return createHash("sha256")
    .update(`${dto.recovery_salt}:${dto.wrapped_by_recovery}`)
    .digest("hex");
}

export function encodeSavedKey(key: SavedKey): string {
  return JSON.stringify(key);
}

/** Reads a saved key. Null for anything else, including the bare key an earlier
 *  build saved: it does not say whose it is, so it cannot be used. */
export function decodeSavedKey(text: string): SavedKey | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const { accountId, apiBase, keyId, dek } = v as Record<string, unknown>;
  if (
    typeof accountId !== "string" ||
    typeof apiBase !== "string" ||
    typeof keyId !== "string" ||
    typeof dek !== "string" ||
    !accountId ||
    !apiBase ||
    !keyId ||
    !dek
  ) {
    return null;
  }
  return { accountId, apiBase, keyId, dek };
}

/** True when the saved key is this account's key on this service. */
export function savedKeyFits(saved: SavedKey, owner: KeyOwner): boolean {
  return (
    saved.accountId === owner.accountId &&
    saved.apiBase === owner.apiBase &&
    owner.keyId !== null &&
    saved.keyId === owner.keyId
  );
}
