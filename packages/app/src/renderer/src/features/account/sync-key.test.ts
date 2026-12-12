import {
  createKeyMaterial,
  decryptSecrets,
  encryptSecrets,
  type KdfParams,
  type KeyMaterial,
  unlockWithPassphrase,
  unlockWithRecovery,
} from "@bootible/core/cloud-crypto";
import { describe, expect, it } from "vitest";
import { AccountError } from "./port";
import { type SyncKeyDeps, syncKeyWork } from "./sync-key";

// Light KDF so the suite is fast; the scheme is the same, only the cost differs.
const FAST: KdfParams = { memorySize: 1024, iterations: 1, parallelism: 1 };
const SECRETS = { sunshinePass: "hunter2" };
const OLD = "old passphrase";
const NEW = "new passphrase";

interface Row {
  kdf: string;
  params_json: string;
  passphrase_salt: string;
  recovery_salt: string;
  wrapped_by_passphrase: string;
  wrapped_by_recovery: string;
  updated_at: number;
}

const toRow = (m: KeyMaterial, at: number): Row => ({
  kdf: m.kdf,
  params_json: JSON.stringify(m.params),
  passphrase_salt: m.passphraseSalt,
  recovery_salt: m.recoverySalt,
  wrapped_by_passphrase: m.wrappedByPassphrase,
  wrapped_by_recovery: m.wrappedByRecovery,
  updated_at: at,
});
const fromRow = (r: Row): KeyMaterial => ({
  kdf: "argon2id",
  params: JSON.parse(r.params_json),
  passphraseSalt: r.passphrase_salt,
  recoverySalt: r.recovery_salt,
  wrappedByPassphrase: r.wrapped_by_passphrase,
  wrappedByRecovery: r.wrapped_by_recovery,
});

/** A server that keeps one account's wrapped key the way the API does. */
async function server(opts: { load?: SyncKeyDeps["load"]; noKey?: boolean } = {}) {
  const made = await createKeyMaterial(OLD, FAST);
  const locked = await encryptSecrets(made.dek, SECRETS);
  const first = toRow(made.material, 1000);
  const state = {
    row: opts.noKey ? null : (first as Row | null),
    /** Every body sent, as the text that went over the wire. */
    sent: [] as string[],
    puts: 0,
    /** Set to answer the next call of that kind with this status. */
    getStatus: 0,
    putStatus: 0,
    /** Runs between the read and the write: another device getting in first. */
    between: null as null | (() => void),
  };
  const answer = (status: number, body: unknown = {}) =>
    ({ status, ok: status >= 200 && status < 300, json: async () => body }) as Response;
  const work = syncKeyWork({
    load: opts.load,
    failure: (status) => new AccountError(status === 401 ? "signed-out" : "offline"),
    async call(path, body, method = "GET") {
      expect(path).toBe("/api/keys");
      if (method === "GET") {
        if (state.getStatus) return answer(state.getStatus);
        const res = state.row ? answer(200, { ...state.row }) : answer(404);
        state.between?.();
        return res;
      }
      expect(method).toBe("PUT");
      state.puts++;
      state.sent.push(JSON.stringify(body));
      if (state.putStatus) return answer(state.putStatus);
      const b = body as Row & { expect_updated_at: number };
      if (!state.row || state.row.updated_at !== b.expect_updated_at) return answer(409);
      const { expect_updated_at: _, ...row } = b;
      state.row = { ...row, updated_at: b.expect_updated_at + 1 };
      return answer(200, { ok: true });
    },
  });
  /** The saved passwords, opened with whatever the stored key now gives. */
  const opensWith = async (by: { passphrase: string } | { recoveryCode: string }) => {
    if (!state.row) return "no key";
    const m = fromRow(state.row);
    const dek =
      "passphrase" in by
        ? await unlockWithPassphrase(m, by.passphrase)
        : await unlockWithRecovery(m, by.recoveryCode);
    if (!dek.ok) return "locked";
    const opened = await decryptSecrets(dek.value, locked);
    return opened.ok ? opened.value : "wrong key";
  };
  return { work, state, first, opensWith, recoveryCode: made.recoveryCode };
}

const kind = (work: Promise<unknown>) =>
  work.then(
    () => "no error",
    (error) => (error instanceof AccountError ? error.kind : `other: ${String(error)}`),
  );

describe("changing the sync passphrase", () => {
  it("opens the saved passwords with the new one, not the old, and keeps the recovery code", async () => {
    const s = await server();
    expect(await s.work.changeSyncPassphrase({ passphrase: OLD }, NEW)).toBe("changed");
    expect(await s.opensWith({ passphrase: NEW })).toEqual(SECRETS);
    expect(await s.opensWith({ passphrase: OLD })).toBe("locked");
    expect(await s.opensWith({ recoveryCode: s.recoveryCode })).toEqual(SECRETS);
    // The recovery code's wrap went back exactly as it came.
    expect(s.state.row?.wrapped_by_recovery).toBe(s.first.wrapped_by_recovery);
    expect(s.state.row?.recovery_salt).toBe(s.first.recovery_salt);
    expect(s.state.row?.params_json).toBe(s.first.params_json);
  });

  it("sends neither passphrase, and says which copy it changed", async () => {
    const s = await server();
    await s.work.changeSyncPassphrase({ passphrase: OLD }, NEW);
    expect(s.state.sent).toHaveLength(1);
    const sent = s.state.sent[0] ?? "";
    expect(sent).not.toContain(OLD);
    expect(sent).not.toContain(NEW);
    expect(JSON.parse(sent).expect_updated_at).toBe(1000);
    expect(Object.keys(JSON.parse(sent)).sort()).toEqual(
      [
        "expect_updated_at",
        "kdf",
        "params_json",
        "passphrase_salt",
        "recovery_salt",
        "wrapped_by_passphrase",
        "wrapped_by_recovery",
      ].sort(),
    );
  });

  it("takes the recovery code in place of a forgotten passphrase, however it is typed", async () => {
    const s = await server();
    const typed = ` ${s.recoveryCode.toLowerCase().replaceAll("-", " ")} `;
    expect(await s.work.changeSyncPassphrase({ recoveryCode: typed }, NEW)).toBe("changed");
    expect(await s.opensWith({ passphrase: NEW })).toEqual(SECRETS);
    expect(await s.opensWith({ passphrase: OLD })).toBe("locked");
    expect(await s.opensWith({ recoveryCode: s.recoveryCode })).toEqual(SECRETS);
    expect(s.state.sent[0]).not.toContain(s.recoveryCode);
  });

  it.each([
    ["a wrong passphrase", { passphrase: "not it at all" }],
    ["a wrong recovery code", { recoveryCode: "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GG" }],
  ])("saves nothing with %s", async (_name, by) => {
    const s = await server();
    expect(await s.work.changeSyncPassphrase(by, NEW)).toBe("wrong");
    expect(s.state.puts).toBe(0);
    expect(s.state.row).toEqual(s.first);
  });

  it("turns down a short new passphrase before reading anything", async () => {
    const s = await server();
    s.state.getStatus = 500;
    expect(await s.work.changeSyncPassphrase({ passphrase: OLD }, "1234567")).toBe("weak");
    expect(s.state.puts).toBe(0);
  });

  it("says there is none on an account with no sync passphrase", async () => {
    const s = await server({ noKey: true });
    expect(await s.work.changeSyncPassphrase({ passphrase: OLD }, NEW)).toBe("none");
    expect(await s.work.newRecoveryCode(OLD)).toBe("none");
    expect(s.state.puts).toBe(0);
  });

  it("does not overwrite a change another device made in between", async () => {
    const s = await server();
    const other = await createKeyMaterial("theirs entirely", FAST);
    const theirs = toRow(other.material, 2000);
    s.state.between = () => {
      s.state.row = theirs;
      s.state.between = null;
    };
    expect(await s.work.changeSyncPassphrase({ passphrase: OLD }, NEW)).toBe("moved");
    expect(s.state.row).toEqual(theirs);
  });

  it("leaves the stored key alone when saving fails", async () => {
    const s = await server();
    s.state.putStatus = 500;
    expect(await kind(s.work.changeSyncPassphrase({ passphrase: OLD }, NEW))).toBe("offline");
    expect(s.state.row).toEqual(s.first);
    expect(await s.opensWith({ passphrase: OLD })).toEqual(SECRETS);
  });

  it.each([
    [401, "signed-out"],
    [500, "offline"],
  ] as const)("is %i reading the key: %s, and nothing saved", async (status, expected) => {
    const s = await server();
    s.state.getStatus = status;
    expect(await kind(s.work.changeSyncPassphrase({ passphrase: OLD }, NEW))).toBe(expected);
    expect(s.state.puts).toBe(0);
  });
});

describe("a new recovery code", () => {
  it("opens the saved passwords; the old code no longer does; the passphrase still does", async () => {
    const s = await server();
    const made = await s.work.newRecoveryCode(OLD);
    expect(typeof made).toBe("object");
    if (typeof made !== "object") return;
    expect(made.code).not.toBe(s.recoveryCode);
    expect(await s.opensWith({ recoveryCode: made.code })).toEqual(SECRETS);
    expect(await s.opensWith({ recoveryCode: s.recoveryCode })).toBe("locked");
    expect(await s.opensWith({ passphrase: OLD })).toEqual(SECRETS);
    expect(s.state.row?.wrapped_by_passphrase).toBe(s.first.wrapped_by_passphrase);
    expect(s.state.row?.passphrase_salt).toBe(s.first.passphrase_salt);
    expect(s.state.sent[0]).not.toContain(made.code);
    expect(s.state.sent[0]).not.toContain(OLD);
  });

  it("makes none with a wrong passphrase", async () => {
    const s = await server();
    expect(await s.work.newRecoveryCode("not it at all")).toBe("wrong");
    expect(s.state.puts).toBe(0);
  });

  it("gives no code when the save did not land", async () => {
    const s = await server();
    s.state.putStatus = 409;
    expect(await s.work.newRecoveryCode(OLD)).toBe("moved");
    expect(await s.opensWith({ recoveryCode: s.recoveryCode })).toEqual(SECRETS);
  });
});

describe("key work that goes wrong on this device", () => {
  const real = () => import("@bootible/core/cloud-crypto");

  it("saves nothing when the device cannot do the key work", async () => {
    const s = await server({
      load: async () => ({
        ...(await real()),
        unlockWithPassphrase: async () => {
          throw new RangeError("out of memory");
        },
      }),
    });
    expect(await s.work.changeSyncPassphrase({ passphrase: OLD }, NEW)).toBe("cannot");
    expect(s.state.puts).toBe(0);
  });

  it("is offline, with nothing saved, when the key work can't be fetched", async () => {
    const s = await server({
      load: async () => {
        throw new TypeError("Failed to fetch dynamically imported module");
      },
    });
    expect(await kind(s.work.changeSyncPassphrase({ passphrase: OLD }, NEW))).toBe("offline");
    expect(s.state.puts).toBe(0);
  });

  it("refuses to save a new wrap that does not hold the same key", async () => {
    const other = await createKeyMaterial(NEW, FAST);
    const s = await server({
      load: async () => ({
        ...(await real()),
        // A wrap that opens with the new passphrase, but onto another key.
        rewrapWithPassphrase: async (m) => ({
          ...m,
          passphraseSalt: other.material.passphraseSalt,
          wrappedByPassphrase: other.material.wrappedByPassphrase,
        }),
      }),
    });
    expect(await kind(s.work.changeSyncPassphrase({ passphrase: OLD }, NEW))).toBe("refused");
    expect(s.state.puts).toBe(0);
    expect(await s.opensWith({ passphrase: OLD })).toEqual(SECRETS);
  });

  it("refuses to save a passphrase change that touched the recovery code's wrap", async () => {
    const s = await server({
      load: async () => {
        const work = await real();
        return {
          ...work,
          rewrapWithPassphrase: async (m, dek, next, params) => ({
            ...(await work.rewrapWithPassphrase(m, dek, next, params)),
            wrappedByRecovery: "AAAA",
          }),
        };
      },
    });
    expect(await kind(s.work.changeSyncPassphrase({ passphrase: OLD }, NEW))).toBe("refused");
    expect(s.state.puts).toBe(0);
  });

  it("refuses to save a recovery code that does not open the key", async () => {
    const s = await server({
      load: async () => {
        const work = await real();
        return {
          ...work,
          rewrapWithRecovery: async (m, dek) => ({
            ...(await work.rewrapWithRecovery(m, dek)),
            recoveryCode: "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GG",
          }),
        };
      },
    });
    expect(await kind(s.work.newRecoveryCode(OLD))).toBe("refused");
    expect(s.state.puts).toBe(0);
    expect(await s.opensWith({ recoveryCode: s.recoveryCode })).toEqual(SECRETS);
  });
});
