// The sync key's work for the account space, done where the passphrase is
// typed. The server keeps the key wrapped twice, once by the sync passphrase
// and once by the recovery code, and can open neither. A change here reads the
// wrapped key, opens it, wraps it again, and saves that. The passphrase, the
// recovery code and the open key never leave this file's caller.
//
// Getting this wrong would lock a person out of their saved passwords for good,
// so nothing is saved until the new wrap has been opened again and found to
// hold the same key, with the other wrap untouched; and the server only takes
// it if the copy it holds is still the one that was read.
import type { KeyMaterial } from "@bootible/core/cloud-crypto";
import { AccountError, type SyncKeyBy, type SyncKeyProblem } from "./port";

type KeyWork = Pick<
  typeof import("@bootible/core/cloud-crypto"),
  "unlockWithPassphrase" | "unlockWithRecovery" | "rewrapWithPassphrase" | "rewrapWithRecovery"
>;

/** The shortest passphrase taken, the same as the app's. */
export const MIN_PASSPHRASE = 8;

export interface SyncKeyDeps {
  /** A call to the account's own server: GET with no body. */
  call(path: string, body?: unknown, method?: string): Promise<Response>;
  /** The error for a call the server turned down. */
  failure(status: number): AccountError;
  /** The key work, loaded when it is first needed. A test hands in its own. */
  load?(): Promise<KeyWork>;
}

interface KeyRow {
  kdf: string;
  params_json: string;
  passphrase_salt: string;
  recovery_salt: string;
  wrapped_by_passphrase: string;
  wrapped_by_recovery: string;
  updated_at: number;
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

function fromRow(row: KeyRow): KeyMaterial {
  return {
    kdf: "argon2id",
    params: JSON.parse(row.params_json) as KeyMaterial["params"],
    passphraseSalt: row.passphrase_salt,
    recoverySalt: row.recovery_salt,
    wrappedByPassphrase: row.wrapped_by_passphrase,
    wrappedByRecovery: row.wrapped_by_recovery,
  };
}

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

export function syncKeyWork(deps: SyncKeyDeps) {
  const load = deps.load ?? (() => import("@bootible/core/cloud-crypto"));

  /** The stored key, opened. The open key is wiped once `use` is done with it. */
  async function withKey<T>(
    by: SyncKeyBy,
    use: (work: KeyWork, material: KeyMaterial, dek: Uint8Array) => Promise<KeyMaterial | T>,
    made: (saved: KeyMaterial) => T,
  ): Promise<T | SyncKeyProblem> {
    const res = await deps.call("/api/keys");
    if (res.status === 404) return "none";
    if (!res.ok) throw deps.failure(res.status);
    const row = (await res.json()) as Partial<KeyRow>;
    if (typeof row.updated_at !== "number") throw new AccountError("offline");
    let material: KeyMaterial;
    try {
      material = fromRow(row as KeyRow);
    } catch {
      throw new AccountError("offline");
    }

    let work: KeyWork;
    try {
      work = await load();
    } catch {
      // The key work is a file of its own, fetched now.
      throw new AccountError("offline");
    }

    let dek: Uint8Array;
    try {
      const opened =
        "passphrase" in by
          ? await work.unlockWithPassphrase(material, by.passphrase)
          : await work.unlockWithRecovery(material, by.recoveryCode);
      if (!opened.ok) return "wrong";
      dek = opened.value;
    } catch {
      // Argon2id needs the memory the key was made with; an old phone may not have it.
      return "cannot";
    }

    try {
      const next = await use(work, material, dek);
      if (typeof next !== "object" || next === null || !("wrappedByPassphrase" in next)) {
        return next as T;
      }
      const saved = await deps.call(
        "/api/keys",
        {
          kdf: next.kdf,
          params_json: JSON.stringify(next.params),
          passphrase_salt: next.passphraseSalt,
          recovery_salt: next.recoverySalt,
          wrapped_by_passphrase: next.wrappedByPassphrase,
          wrapped_by_recovery: next.wrappedByRecovery,
          expect_updated_at: row.updated_at,
        },
        "PUT",
      );
      if (saved.status === 409) return "moved";
      if (!saved.ok) throw deps.failure(saved.status);
      return made(next);
    } finally {
      dek.fill(0);
    }
  }

  /** Refuse to save a wrap that has not been shown to hold the same key. */
  function mustHold(opened: { ok: boolean; value?: Uint8Array }, dek: Uint8Array): void {
    if (!opened.ok || !opened.value || !same(opened.value, dek)) throw new AccountError("refused");
  }

  return {
    async changeSyncPassphrase(
      by: SyncKeyBy,
      next: string,
    ): Promise<"changed" | "weak" | SyncKeyProblem> {
      if (next.length < MIN_PASSPHRASE) return "weak";
      return withKey<"changed">(
        by,
        async (work, material, dek) => {
          const made = await work.rewrapWithPassphrase(material, dek, next, material.params);
          mustHold(await work.unlockWithPassphrase(made, next), dek);
          if (
            made.wrappedByRecovery !== material.wrappedByRecovery ||
            made.recoverySalt !== material.recoverySalt
          ) {
            throw new AccountError("refused");
          }
          return made;
        },
        () => "changed",
      );
    },

    async newRecoveryCode(passphrase: string): Promise<{ code: string } | SyncKeyProblem> {
      let code = "";
      return withKey<{ code: string }>(
        { passphrase },
        async (work, material, dek) => {
          const made = await work.rewrapWithRecovery(material, dek);
          mustHold(await work.unlockWithRecovery(made.material, made.recoveryCode), dek);
          if (
            made.material.wrappedByPassphrase !== material.wrappedByPassphrase ||
            made.material.passphraseSalt !== material.passphraseSalt ||
            !str(made.recoveryCode)
          ) {
            throw new AccountError("refused");
          }
          code = made.recoveryCode;
          return made.material;
        },
        () => ({ code }),
      );
    },
  };
}
