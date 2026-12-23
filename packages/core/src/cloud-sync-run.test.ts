import { beforeAll, describe, expect, it } from "vitest";
import { CloudError, type ProfilePayload } from "./cloud-api";
import { createKeyMaterial, encryptSecrets, type KdfParams } from "./cloud-crypto";
import {
  CHANGED_ELSEWHERE,
  conflictId,
  LOCAL_CHANGED,
  type LocalProfile,
  type LocalStore,
  runSync,
  SECRETS_UNREADABLE,
  type SyncApi,
  syncNotRun,
} from "./cloud-sync-run";

/** The account the syncs below run as, and another one on the same computer. */
const ME = "account-b";
const THEM = "account-a";

const FAST: KdfParams = { memorySize: 1024, iterations: 1, parallelism: 1 };
let dek: Uint8Array;
beforeAll(async () => {
  dek = (await createKeyMaterial("pw", FAST)).dek;
});

function fakeApi(seed: ProfilePayload[] = []) {
  const store = new Map(seed.map((p) => [p.id, p]));
  /** Set `put` to do something as a save arrives, before the service looks at it. */
  const before: { put?: () => void } = {};
  const api: SyncApi = {
    async listProfiles() {
      return [...store.values()].map((p) => ({
        id: p.id,
        name: p.name,
        version: p.version,
        updated_at: p.updated_at,
        deleted: p.deleted,
      }));
    },
    async getProfile(id) {
      return store.get(id) ?? null;
    },
    async putProfile(p, expectVersion) {
      before.put?.();
      // As the service does: only a save from the copy that is there lands.
      const held = store.get(p.id)?.version ?? null;
      if (
        expectVersion !== undefined &&
        (held !== expectVersion || (held !== null && p.version <= held))
      ) {
        throw new CloudError(409, "putProfile");
      }
      store.set(p.id, { ...p });
    },
    async deleteProfile(id) {
      const e = store.get(id);
      if (e) store.set(id, { ...e, deleted: 1, version: e.version + 1 });
    },
  };
  return { api, store, before };
}

function fakeStore(initial: LocalProfile[] = []) {
  const m = new Map(initial.map((p) => [p.id, p]));
  /** Set `put` to do something on this computer as a copy from the account arrives. */
  const before: { put?: () => void } = {};
  const store: LocalStore = {
    async list() {
      return [...m.values()];
    },
    async put(p, basedOn) {
      before.put?.();
      // As the app's store does: never over a copy saved since the sync read it.
      if ((m.get(p.id)?.version ?? null) !== basedOn) throw new Error(LOCAL_CHANGED);
      m.set(p.id, p);
    },
    async markSynced(id, v, basedOn) {
      const e = m.get(id);
      if (!e) return;
      e.version = e.version === basedOn ? v : Math.max(e.version, v + 1);
      e.lastSyncedVersion = v;
      e.owner = ME;
    },
  };
  return { store, m, before };
}

const localProfile = (o: Partial<LocalProfile> & { id: string }): LocalProfile => ({
  name: "N",
  deviceModel: null,
  baseId: null,
  ui: {},
  secrets: null,
  version: 1,
  updatedAt: 100,
  deleted: false,
  lastSyncedVersion: null,
  // Unless a test says otherwise, a copy that has been synced is this account's.
  owner: o.lastSyncedVersion == null ? null : ME,
  ...o,
});

const payload = (o: Partial<ProfilePayload> & { id: string }): ProfilePayload => ({
  name: "N",
  device_id: null,
  base_id: null,
  ui_json: "{}",
  secrets_enc: null,
  version: 1,
  updated_at: 100,
  deleted: 0,
  ...o,
});

describe("runSync", () => {
  it("pushes a local-only profile (encrypts secrets, marks synced)", async () => {
    const { api, store: remote } = fakeApi();
    // A sentinel value with non-base64 chars (!, @) so it can NEVER appear inside
    // the base64 ciphertext by chance — the old check used a base64-safe string and
    // flaked when random output happened to contain it.
    const secret = "PLAINTEXT!secret@value";
    const { store, m } = fakeStore([localProfile({ id: "a", secrets: { pw: secret } })]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pushed).toContain("a");
    expect(remote.get("a")?.secrets_enc).toBeTruthy();
    expect(remote.get("a")?.secrets_enc).not.toContain(secret); // encrypted, not plaintext
    expect(m.get("a")?.lastSyncedVersion).toBe(1);
  });

  it("pulls a cloud-only profile and decrypts its secrets", async () => {
    const enc = await encryptSecrets(dek, { token: "abc" });
    const { api } = fakeApi([payload({ id: "b", secrets_enc: enc, version: 2 })]);
    const { store, m } = fakeStore([]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pulled).toContain("b");
    expect(m.get("b")?.secrets).toEqual({ token: "abc" });
    expect(m.get("b")?.lastSyncedVersion).toBe(2);
  });

  it("keeps both on divergence: cloud copy imported as conflict, local pushed", async () => {
    const remoteEnc = await encryptSecrets(dek, { who: "remote" });
    const { api, store: remote } = fakeApi([
      payload({ id: "a", name: "A", secrets_enc: remoteEnc, version: 3 }),
    ]);
    const { store, m } = fakeStore([
      localProfile({
        id: "a",
        name: "A",
        secrets: { who: "local" },
        version: 2,
        lastSyncedVersion: 1,
      }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.conflicted).toContain("a");
    // remote edits preserved locally as a conflict copy
    const copy = m.get(conflictId("a"));
    expect(copy?.name).toBe("A (conflict)");
    expect(copy?.secrets).toEqual({ who: "remote" });
    expect(copy?.lastSyncedVersion).toBeNull(); // fresh local-only → pushes next sync
    // local edits pushed under the original id, as a version newer than the
    // one they replace, so every other computer sees that it changed
    expect(remote.get("a")?.version).toBe(4);
    expect(m.get("a")).toMatchObject({ version: 4, lastSyncedVersion: 4 });
  });

  it("propagates a local delete as a cloud tombstone", async () => {
    const { api, store: remote } = fakeApi([payload({ id: "a", version: 1 })]);
    const { store } = fakeStore([
      localProfile({ id: "a", deleted: true, version: 2, lastSyncedVersion: 1 }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pushed).toContain("a");
    expect(remote.get("a")?.deleted).toBe(1);
  });

  it("does nothing when already in sync", async () => {
    const { api } = fakeApi([payload({ id: "a", version: 5 })]);
    const { store } = fakeStore([localProfile({ id: "a", version: 5, lastSyncedVersion: 5 })]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep).toEqual({ pulled: [], pushed: [], conflicted: [], failed: [], skipped: [] });
  });
});

describe("runSync: one computer, more than one account", () => {
  it("sends nothing that was saved under another account", async () => {
    // A saved a profile with passwords and signed out. B signs in to an empty
    // account on the same computer and unlocks sync.
    const { api, store: remote } = fakeApi();
    const theirs = localProfile({
      id: "Deck",
      secrets: { wifiPass: "A's password" },
      version: 3,
      lastSyncedVersion: 3,
      owner: THEM,
    });
    const { store, m } = fakeStore([theirs]);
    const rep = await runSync(api, dek, store, ME);
    expect(remote.size).toBe(0);
    expect(rep).toEqual({ pulled: [], pushed: [], conflicted: [], failed: [], skipped: ["Deck"] });
    expect(m.get("Deck")).toEqual(theirs);
  });

  it("sends nothing of theirs that was changed and never synced since", async () => {
    const { api, store: remote } = fakeApi();
    const { store } = fakeStore([
      localProfile({ id: "Deck", version: 4, lastSyncedVersion: 3, owner: THEM }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(remote.size).toBe(0);
    expect(rep.pushed).toEqual([]);
  });

  it("does not copy this account's profile over theirs of the same id", async () => {
    const enc = await encryptSecrets(dek, { wifiPass: "B's password" });
    const { api, store: remote } = fakeApi([payload({ id: "Deck", secrets_enc: enc, version: 7 })]);
    const theirs = localProfile({ id: "Deck", secrets: { wifiPass: "A's password" }, owner: THEM });
    const { store, m } = fakeStore([theirs]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pulled).toEqual([]);
    expect(rep.skipped).toEqual(["Deck"]);
    expect(m.get("Deck")).toEqual(theirs);
    expect(remote.get("Deck")?.version).toBe(7);
  });

  it("still syncs this account's own, and marks what it pulls as this account's", async () => {
    const { api, store: remote } = fakeApi([payload({ id: "cloud", version: 2 })]);
    const { store, m } = fakeStore([
      localProfile({ id: "mine", version: 2, lastSyncedVersion: 1, owner: ME }),
      localProfile({ id: "theirs", owner: THEM }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pushed).toEqual(["mine"]);
    expect(rep.pulled).toEqual(["cloud"]);
    expect(rep.skipped).toEqual(["theirs"]);
    expect(remote.has("theirs")).toBe(false);
    expect(m.get("cloud")?.owner).toBe(ME);
  });

  it("takes a profile saved signed out that has never been synced", async () => {
    const { api, store: remote } = fakeApi();
    const { store } = fakeStore([localProfile({ id: "new", owner: null })]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pushed).toEqual(["new"]);
    expect(remote.has("new")).toBe(true);
  });

  it("leaves a copy an older app synced with some account, when this account has no such profile", async () => {
    // Before copies were stamped: synced once, so it is somebody's, and this
    // account does not have it.
    const { api, store: remote } = fakeApi();
    const { store } = fakeStore([
      localProfile({ id: "old", version: 3, lastSyncedVersion: 3, owner: null }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(remote.size).toBe(0);
    expect(rep.skipped).toEqual(["old"]);
  });

  it("keeps syncing a copy an older app synced with this account, and stamps it", async () => {
    const { api } = fakeApi([
      payload({ id: "old", name: "Deck", ui_json: '{"pick":"same"}', version: 3 }),
    ]);
    const { store, m } = fakeStore([
      localProfile({
        id: "old",
        name: "Deck",
        ui: { pick: "same" },
        version: 3,
        lastSyncedVersion: 3,
        owner: null,
      }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.skipped).toEqual([]);
    expect(m.get("old")?.owner).toBe(ME);
  });

  it("does not take an older app's copy because this account has a profile of the same id", async () => {
    // A synced "Deck" here with an app that kept no stamp. B signs in for the
    // first time, and has a "Deck" of their own from another computer.
    const mine = await encryptSecrets(dek, { wifiPass: "B's password" });
    const { api, store: remote } = fakeApi([
      payload({ id: "Deck", name: "Deck", ui_json: '{"pick":"B"}', secrets_enc: mine, version: 3 }),
    ]);
    const theirs = localProfile({
      id: "Deck",
      name: "Deck",
      ui: { pick: "A" },
      secrets: { wifiPass: "A's password" },
      version: 3,
      lastSyncedVersion: 3,
      owner: null,
    });
    const { store, m } = fakeStore([theirs]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep).toEqual({ pulled: [], pushed: [], conflicted: [], failed: [], skipped: ["Deck"] });
    expect(m.get("Deck")).toEqual(theirs);
    expect(remote.get("Deck")?.secrets_enc).toBe(mine);
  });

  it("does not take an older app's copy that has changed since it was synced", async () => {
    const { api, store: remote } = fakeApi([payload({ id: "old", version: 3 })]);
    const { store } = fakeStore([
      localProfile({ id: "old", version: 4, lastSyncedVersion: 3, owner: null }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pushed).toEqual([]);
    expect(rep.skipped).toEqual(["old"]);
    expect(remote.get("old")?.version).toBe(3);
  });
});

describe("runSync: passwords that can't be opened", () => {
  it("keeps the passwords and the synced version this computer has", async () => {
    const otherKey = (await createKeyMaterial("another passphrase", FAST)).dek;
    const enc = await encryptSecrets(otherKey, { wifiPass: "from the account" });
    const { api } = fakeApi([payload({ id: "a", secrets_enc: enc, version: 2 })]);
    const mine = localProfile({
      id: "a",
      secrets: { wifiPass: "kept here" },
      version: 1,
      lastSyncedVersion: 1,
      owner: ME,
    });
    const { store, m } = fakeStore([mine]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pulled).toEqual([]);
    expect(rep.failed).toEqual([{ id: "a", error: SECRETS_UNREADABLE }]);
    // Nothing was written, so the next sync tries the pull again.
    expect(m.get("a")).toEqual(mine);
    expect(m.get("a")?.lastSyncedVersion).toBe(1);
  });

  it("does not bring in a new profile with its passwords missing", async () => {
    const otherKey = (await createKeyMaterial("another passphrase", FAST)).dek;
    const enc = await encryptSecrets(otherKey, { wifiPass: "from the account" });
    const { api } = fakeApi([payload({ id: "b", secrets_enc: enc })]);
    const { store, m } = fakeStore([]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.failed).toEqual([{ id: "b", error: SECRETS_UNREADABLE }]);
    expect(m.has("b")).toBe(false);
  });
});

describe("runSync: two computers save the same profile at once", () => {
  it("does not count its save as synced when the other computer got there first", async () => {
    const { api, store: remote, before } = fakeApi([payload({ id: "a", name: "A", version: 1 })]);
    const mine = localProfile({ id: "a", name: "Mine", version: 2, lastSyncedVersion: 1 });
    const { store, m } = fakeStore([mine]);
    // After this sync listed the account, and before its save arrives, the
    // other computer's version 2 lands.
    before.put = () => {
      before.put = undefined;
      remote.set("a", payload({ id: "a", name: "Theirs", version: 2 }));
    };
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pushed).toEqual([]);
    expect(rep.failed).toEqual([{ id: "a", error: CHANGED_ELSEWHERE }]);
    expect(remote.get("a")?.name).toBe("Theirs");
    expect(m.get("a")?.lastSyncedVersion).toBe(1);

    // The next sync sees both sets of changes and keeps both.
    const next = await runSync(api, dek, store, ME);
    expect(next.conflicted).toEqual(["a"]);
    expect(m.get(conflictId("a"))?.name).toBe("Theirs (conflict)");
    expect(remote.get("a")).toMatchObject({ name: "Mine", version: 3 });
  });

  it("never replaces the account's copy with one of the same version", async () => {
    // Both computers made a version 2. Theirs landed; a third computer is in
    // step at 2. This one's must land as 3, or the third would never see it.
    const { api, store: remote } = fakeApi([payload({ id: "a", name: "Theirs", version: 2 })]);
    const { store, m } = fakeStore([
      localProfile({ id: "a", name: "Mine", version: 2, lastSyncedVersion: 1 }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.conflicted).toEqual(["a"]);
    expect(remote.get("a")).toMatchObject({ name: "Mine", version: 3 });
    expect(m.get("a")).toMatchObject({ version: 3, lastSyncedVersion: 3 });
  });

  it("does not add a new profile over one another computer just added", async () => {
    const { api, store: remote, before } = fakeApi();
    const { store, m } = fakeStore([localProfile({ id: "Deck", name: "Mine" })]);
    before.put = () => {
      before.put = undefined;
      remote.set("Deck", payload({ id: "Deck", name: "Theirs", version: 1 }));
    };
    const rep = await runSync(api, dek, store, ME);
    expect(rep.failed).toEqual([{ id: "Deck", error: CHANGED_ELSEWHERE }]);
    expect(remote.get("Deck")?.name).toBe("Theirs");
    expect(m.get("Deck")?.lastSyncedVersion).toBeNull();
  });
});

describe("runSync: a computer that does not hold the passwords", () => {
  it("sends its changed choices and leaves the account's passwords as they are", async () => {
    const enc = await encryptSecrets(dek, { wifiPass: "kept in the account" });
    const { api, store: remote } = fakeApi([
      payload({ id: "a", ui_json: '{"pick":"old"}', secrets_enc: enc, version: 1 }),
    ]);
    const { store } = fakeStore([
      localProfile({
        id: "a",
        ui: { pick: "new" },
        secrets: {},
        secretsUnknown: true,
        version: 2,
        lastSyncedVersion: 1,
        owner: ME,
      }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pushed).toEqual(["a"]);
    expect(remote.get("a")?.ui_json).toBe('{"pick":"new"}');
    expect(remote.get("a")?.secrets_enc).toBe(enc);
  });

  it("takes the passwords from the account once it can keep them", async () => {
    const enc = await encryptSecrets(dek, { wifiPass: "kept in the account" });
    const { api, store: remote } = fakeApi([payload({ id: "a", secrets_enc: enc, version: 2 })]);
    const { store, m } = fakeStore([
      localProfile({
        id: "a",
        secrets: {},
        secretsUnknown: true,
        version: 2,
        lastSyncedVersion: 2,
        owner: ME,
      }),
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pulled).toEqual(["a"]);
    expect(m.get("a")?.secrets).toEqual({ wifiPass: "kept in the account" });
    expect(remote.get("a")?.secrets_enc).toBe(enc);
  });

  it("sends no passwords for a new profile it could not keep them for", async () => {
    const { api, store: remote } = fakeApi();
    const { store } = fakeStore([
      localProfile({ id: "new", secrets: {}, secretsUnknown: true, owner: ME }),
    ]);
    await runSync(api, dek, store, ME);
    expect(remote.get("new")?.secrets_enc).toBeNull();
  });
});

describe("runSync: conflict copies", () => {
  it("does not write over an earlier conflict copy", async () => {
    const { api } = fakeApi([payload({ id: "a", name: "A", version: 5 })]);
    const earlier = localProfile({ id: conflictId("a"), name: "A (conflict)", ui: { kept: 1 } });
    const { store, m } = fakeStore([
      localProfile({ id: "a", name: "A", version: 4, lastSyncedVersion: 3 }),
      earlier,
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.conflicted).toEqual(["a"]);
    expect(m.get(conflictId("a"))?.ui).toEqual({ kept: 1 });
    expect(m.get(`${conflictId("a")}-2`)?.name).toBe("A (conflict)");
  });

  it("does not write over another account's profile that has the copy's id", async () => {
    const { api } = fakeApi([payload({ id: "Deck", name: "Deck", version: 5 })]);
    const theirs = localProfile({
      id: conflictId("Deck"),
      name: "Deck (conflict)",
      secrets: { wifiPass: "A's password" },
      version: 2,
      lastSyncedVersion: 2,
      owner: THEM,
    });
    const { store, m } = fakeStore([
      localProfile({ id: "Deck", name: "Deck", version: 4, lastSyncedVersion: 3 }),
      theirs,
    ]);
    const rep = await runSync(api, dek, store, ME);
    expect(rep.skipped).toEqual([conflictId("Deck")]);
    expect(m.get(conflictId("Deck"))).toEqual(theirs);
    expect(m.get(`${conflictId("Deck")}-2`)?.owner).toBe(ME);
  });
});

describe("runSync: a profile saved here while the account is answering", () => {
  it("is not replaced by the copy the sync was fetching", async () => {
    const { api } = fakeApi([payload({ id: "a", name: "From the account", version: 2 })]);
    const { store, m, before } = fakeStore([
      localProfile({ id: "a", name: "Here", version: 1, lastSyncedVersion: 1 }),
    ]);
    // The person presses Update while the account's copy is on its way.
    before.put = () => {
      before.put = undefined;
      const here = m.get("a");
      if (here) m.set("a", { ...here, name: "Saved just now", version: 2 });
    };
    const rep = await runSync(api, dek, store, ME);
    expect(rep.pulled).toEqual([]);
    expect(rep.failed).toEqual([{ id: "a", error: LOCAL_CHANGED }]);
    expect(m.get("a")).toMatchObject({ name: "Saved just now", version: 2, lastSyncedVersion: 1 });

    // The next sync sees both changed, and keeps both.
    const next = await runSync(api, dek, store, ME);
    expect(next.conflicted).toEqual(["a"]);
    expect(m.get("a")?.name).toBe("Saved just now");
    expect(m.get(conflictId("a"))?.name).toBe("From the account (conflict)");
  });

  it("stays changed when it is saved again while its earlier save is being sent", async () => {
    const { api, store: remote, before } = fakeApi([payload({ id: "a", version: 1 })]);
    const { store, m } = fakeStore([
      localProfile({ id: "a", name: "Sent", version: 2, lastSyncedVersion: 1 }),
    ]);
    before.put = () => {
      before.put = undefined;
      const here = m.get("a");
      if (here) m.set("a", { ...here, name: "Saved again", version: 3 });
    };
    await runSync(api, dek, store, ME);
    expect(remote.get("a")).toMatchObject({ name: "Sent", version: 2 });
    expect(m.get("a")).toMatchObject({ name: "Saved again", version: 3, lastSyncedVersion: 2 });
    const next = await runSync(api, dek, store, ME);
    expect(next.pushed).toEqual(["a"]);
    expect(remote.get("a")).toMatchObject({ name: "Saved again", version: 3 });
  });
});

describe("syncNotRun", () => {
  it("is a report that says the sync is not done", () => {
    const rep = syncNotRun("Couldn't reach your bootible account");
    expect(rep.failed).toHaveLength(1);
    expect(rep.pushed).toEqual([]);
  });
});
