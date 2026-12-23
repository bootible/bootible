import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type D1Like,
  deleteAccountData,
  getKeys,
  getProfile,
  type KeyRow,
  listProfiles,
  type ProfileRow,
  putKeys,
  saveProfileIfUnchanged,
  tombstoneProfile,
  upsertProfile,
} from "./db";
import { d1 } from "./test-d1";

const schema = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../migrations/0001_app.sql"),
  "utf8",
);

const profile = (over: Partial<ProfileRow> = {}): ProfileRow => ({
  id: "p1",
  name: "My ROG",
  device_id: "rog-ally",
  base_id: "full-rog",
  ui_json: '{"selectedApps":["vlc"]}',
  secrets_enc: "ZW5j",
  version: 1,
  updated_at: 1000,
  deleted: 0,
  ...over,
});

const keys = (): KeyRow => ({
  kdf: "argon2id",
  params_json: '{"memorySize":65536,"iterations":3,"parallelism":1}',
  passphrase_salt: "c2FsdA==",
  recovery_salt: "cnNhbHQ=",
  wrapped_by_passphrase: "d3A=",
  wrapped_by_recovery: "d3I=",
  updated_at: 2000,
});

let db: D1Like;
beforeEach(() => {
  const s = new DatabaseSync(":memory:");
  s.exec(schema);
  db = d1(s);
});

describe("profiles data-access", () => {
  it("upserts then reads back the full profile", async () => {
    await upsertProfile(db, "acct", profile());
    expect(await getProfile(db, "acct", "p1")).toEqual(profile());
  });

  it("upsert on the same id updates in place (no duplicate, new version)", async () => {
    await upsertProfile(db, "acct", profile());
    await upsertProfile(db, "acct", profile({ name: "Renamed", version: 2, updated_at: 1500 }));
    const list = await listProfiles(db, "acct");
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: "p1",
      name: "Renamed",
      version: 2,
      updated_at: 1500,
      deleted: 0,
    });
  });

  it("scopes by account — one account never sees another's rows", async () => {
    await upsertProfile(db, "alice", profile({ id: "a" }));
    await upsertProfile(db, "bob", profile({ id: "b" }));
    expect((await listProfiles(db, "alice")).map((p) => p.id)).toEqual(["a"]);
    expect(await getProfile(db, "alice", "b")).toBeNull();
  });

  it("tombstones a profile (deleted=1, version bumped)", async () => {
    await upsertProfile(db, "acct", profile({ version: 3 }));
    await tombstoneProfile(db, "acct", "p1", 9999);
    const row = await getProfile(db, "acct", "p1");
    expect(row).toMatchObject({ deleted: 1, version: 4, updated_at: 9999 });
  });

  it("returns null for a missing profile", async () => {
    expect(await getProfile(db, "acct", "nope")).toBeNull();
  });
});

describe("a save that names the copy it started from", () => {
  it("lands when the account's copy is still that one", async () => {
    await upsertProfile(db, "acct", profile({ version: 1 }));
    const next = profile({ name: "Renamed", version: 2, updated_at: 1500 });
    expect(await saveProfileIfUnchanged(db, "acct", next, 1)).toBe(true);
    expect(await getProfile(db, "acct", "p1")).toEqual(next);
  });

  it("lets only one of two saves from the same copy land", async () => {
    await upsertProfile(db, "acct", profile({ version: 1 }));
    const fromPc = profile({ name: "From the PC", version: 2 });
    const fromLaptop = profile({ name: "From the laptop", version: 2 });
    expect(await saveProfileIfUnchanged(db, "acct", fromPc, 1)).toBe(true);
    expect(await saveProfileIfUnchanged(db, "acct", fromLaptop, 1)).toBe(false);
    expect(await getProfile(db, "acct", "p1")).toEqual(fromPc);
  });

  it("does not replace a copy with one of the same version, or an older one", async () => {
    await upsertProfile(db, "acct", profile({ name: "Theirs", version: 2 }));
    expect(await saveProfileIfUnchanged(db, "acct", profile({ name: "Mine", version: 2 }), 2)).toBe(
      false,
    );
    expect(await saveProfileIfUnchanged(db, "acct", profile({ name: "Mine", version: 1 }), 2)).toBe(
      false,
    );
    expect((await getProfile(db, "acct", "p1"))?.name).toBe("Theirs");
    expect(await saveProfileIfUnchanged(db, "acct", profile({ name: "Mine", version: 3 }), 2)).toBe(
      true,
    );
  });

  it("adds a profile the account does not have, and only once", async () => {
    expect(await saveProfileIfUnchanged(db, "acct", profile({ name: "First" }), null)).toBe(true);
    expect(await saveProfileIfUnchanged(db, "acct", profile({ name: "Second" }), null)).toBe(false);
    expect((await getProfile(db, "acct", "p1"))?.name).toBe("First");
  });

  it("does not add a profile it expected to find", async () => {
    expect(await saveProfileIfUnchanged(db, "acct", profile(), 3)).toBe(false);
    expect(await getProfile(db, "acct", "p1")).toBeNull();
  });

  it("is judged against this account's copy, never another's", async () => {
    await upsertProfile(db, "alice", profile({ version: 1 }));
    expect(await saveProfileIfUnchanged(db, "bob", profile({ name: "Bob's" }), 1)).toBe(false);
    expect(await saveProfileIfUnchanged(db, "bob", profile({ name: "Bob's" }), null)).toBe(true);
    expect((await getProfile(db, "alice", "p1"))?.name).toBe("My ROG");
  });
});

describe("account keys data-access", () => {
  it("puts then gets the wrapped key material", async () => {
    await putKeys(db, "acct", keys());
    expect(await getKeys(db, "acct")).toEqual(keys());
  });

  it("put replaces existing material (upsert)", async () => {
    await putKeys(db, "acct", keys());
    await putKeys(db, "acct", { ...keys(), wrapped_by_passphrase: "TEW=", updated_at: 3000 });
    const k = await getKeys(db, "acct");
    expect(k?.wrapped_by_passphrase).toBe("TEW=");
    expect(k?.updated_at).toBe(3000);
  });

  it("returns null when no keys set", async () => {
    expect(await getKeys(db, "acct")).toBeNull();
  });
});

describe("account deletion", () => {
  it("wipes only that account's profiles and keys", async () => {
    await upsertProfile(db, "alice", profile());
    await putKeys(db, "alice", keys());
    await upsertProfile(db, "bob", profile());
    await putKeys(db, "bob", keys());

    await deleteAccountData(db, "alice");

    expect(await listProfiles(db, "alice")).toHaveLength(0);
    expect(await getKeys(db, "alice")).toBeNull();
    expect(await listProfiles(db, "bob")).toHaveLength(1);
    expect(await getKeys(db, "bob")).not.toBeNull();
  });
});
