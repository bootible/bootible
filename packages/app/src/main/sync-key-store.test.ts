import { createKeyMaterial, rewrapWithPassphrase } from "@bootible/core";
import { describe, expect, it } from "vitest";
import {
  decodeSavedKey,
  encodeSavedKey,
  type SavedKey,
  savedKeyFits,
  serverKeyId,
} from "./sync-key-store";

const saved: SavedKey = {
  accountId: "acct-1",
  apiBase: "https://api.example.test",
  keyId: "key-a",
  dek: "AAAA",
};
const owner = { accountId: "acct-1", apiBase: "https://api.example.test", keyId: "key-a" };

describe("a saved sync key", () => {
  it("survives being written and read back", () => {
    expect(decodeSavedKey(encodeSavedKey(saved))).toEqual(saved);
  });

  it("is not read from the bare key an earlier build saved", () => {
    expect(decodeSavedKey("3q2+7w==")).toBeNull();
  });

  it("is not read when a part is missing or empty", () => {
    expect(decodeSavedKey(JSON.stringify({ ...saved, accountId: "" }))).toBeNull();
    expect(decodeSavedKey(JSON.stringify({ accountId: "a", apiBase: "b", dek: "c" }))).toBeNull();
    expect(decodeSavedKey("null")).toBeNull();
    expect(decodeSavedKey("[]")).toBeNull();
  });

  it("fits the account, service and server key it was unlocked against", () => {
    expect(savedKeyFits(saved, owner)).toBe(true);
  });

  it("does not fit a different account", () => {
    expect(savedKeyFits(saved, { ...owner, accountId: "acct-2" })).toBe(false);
  });

  it("does not fit a different service address", () => {
    expect(savedKeyFits(saved, { ...owner, apiBase: "https://api.staging.example.test" })).toBe(
      false,
    );
  });

  it("does not fit a different key on the server, or an account with none", () => {
    expect(savedKeyFits(saved, { ...owner, keyId: "key-b" })).toBe(false);
    expect(savedKeyFits(saved, { ...owner, keyId: null })).toBe(false);
  });
});

describe("the server key's id", () => {
  const dto = (m: { recoverySalt: string; wrappedByRecovery: string }) => ({
    recovery_salt: m.recoverySalt,
    wrapped_by_recovery: m.wrappedByRecovery,
  });
  const fast = { memorySize: 1024, iterations: 1, parallelism: 1 };

  it("stays the same when the passphrase is changed", async () => {
    const setup = await createKeyMaterial("first passphrase", fast);
    const changed = await rewrapWithPassphrase(setup.material, setup.dek, "second one", fast);
    expect(changed.wrappedByPassphrase).not.toBe(setup.material.wrappedByPassphrase);
    expect(serverKeyId(dto(changed))).toBe(serverKeyId(dto(setup.material)));
  });

  it("differs between two keys", async () => {
    const a = await createKeyMaterial("same passphrase", fast);
    const b = await createKeyMaterial("same passphrase", fast);
    expect(serverKeyId(dto(a.material))).not.toBe(serverKeyId(dto(b.material)));
  });
});
