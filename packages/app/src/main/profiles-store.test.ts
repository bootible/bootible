/**
 * The profile files, through the real store: Electron is replaced by a folder on
 * disk and a reversible "encryption".
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Profile } from "@bootible/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
  dir: "",
  /** Whether this computer has a secret store of its own (a keyring). */
  vault: true,
}));

vi.mock("electron", () => ({
  app: { getPath: () => electron.dir },
  safeStorage: {
    isEncryptionAvailable: () => electron.vault,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (s: string) => Buffer.from(`enc:${s}`),
    decryptString: (b: Buffer) => b.toString().replace(/^enc:/, ""),
  },
}));

type Store = typeof import("./profiles-store");
let store: Store;

const profilesDir = () => join(electron.dir, "profiles");
const files = () =>
  readdirSync(profilesDir())
    .filter((f) => f.endsWith(".json"))
    .sort();
const onDisk = (file: string) =>
  JSON.parse(readFileSync(join(profilesDir(), file), "utf8")) as Record<string, unknown>;

const profile = (name: string, pick: string): Profile => ({
  name,
  deviceModel: "steam-deck-oled",
  ui: { pick },
  secrets: { wifiPass: `${pick}-password` },
});

beforeEach(async () => {
  electron.dir = mkdtempSync(join(tmpdir(), "bootible-profiles-"));
  electron.vault = true;
  vi.resetModules();
  store = await import("./profiles-store");
});

afterEach(() => {
  rmSync(electron.dir, { recursive: true, force: true });
});

describe("two profiles whose names make one file name", () => {
  it("keeps both, each with its own choices and passwords", async () => {
    expect(await store.saveProfile(profile("Deck.1", "first"))).toEqual({
      ok: true,
      name: "Deck.1",
      id: "Deck.1",
    });
    expect(await store.saveProfile(profile("Deck_1", "second"))).toEqual({
      ok: true,
      name: "Deck_1",
      id: "Deck_1",
    });

    expect(
      store
        .listProfiles()
        .map((p) => p.name)
        .sort(),
    ).toEqual(["Deck.1", "Deck_1"]);
    expect(await store.loadProfile("Deck.1")).toMatchObject({
      ui: { pick: "first" },
      secrets: { wifiPass: "first-password" },
    });
    expect(await store.loadProfile("Deck_1")).toMatchObject({
      ui: { pick: "second" },
      secrets: { wifiPass: "second-password" },
    });
    expect(files()).toEqual(["Deck_1-2.json", "Deck_1.json"]);
  });

  it("keeps two names that differ only in case, which Windows reads as one file", async () => {
    await store.saveProfile(profile("Deck", "upper"));
    await store.saveProfile(profile("deck", "lower"));
    expect((await store.loadProfile("Deck"))?.ui).toEqual({ pick: "upper" });
    expect((await store.loadProfile("deck"))?.ui).toEqual({ pick: "lower" });
    expect(files()).toHaveLength(2);
  });

  it("writes a profile to the file it already has when it is saved again", async () => {
    await store.saveProfile(profile("Deck.1", "first"));
    await store.saveProfile(profile("Deck_1", "second"));
    await store.saveProfile(profile("Deck_1", "second, changed"));
    await store.saveProfile(profile("Deck.1", "first, changed"));
    expect(files()).toEqual(["Deck_1-2.json", "Deck_1.json"]);
    expect((await store.loadProfile("Deck.1"))?.ui).toEqual({ pick: "first, changed" });
    expect((await store.loadProfile("Deck_1"))?.ui).toEqual({ pick: "second, changed" });
  });

  it("does not write over a file it cannot read", async () => {
    mkdirSync(profilesDir(), { recursive: true });
    writeFileSync(join(profilesDir(), "Deck.json"), "not a profile");
    await store.saveProfile(profile("Deck", "mine"));
    expect(readFileSync(join(profilesDir(), "Deck.json"), "utf8")).toBe("not a profile");
    expect((await store.loadProfile("Deck"))?.ui).toEqual({ pick: "mine" });
  });

  it("takes the copy from the account into its own file too", async () => {
    await store.saveProfile(profile("Deck_1", "here"));
    const sync = store.makeLocalStore("account-a");
    await sync.put(
      {
        id: "Deck.1",
        name: "Deck.1",
        deviceModel: null,
        baseId: null,
        ui: { pick: "from the account" },
        secrets: {},
        version: 4,
        updatedAt: 1,
        deleted: false,
        lastSyncedVersion: 4,
        owner: "account-a",
      },
      null,
    );
    expect((await store.loadProfile("Deck_1"))?.ui).toEqual({ pick: "here" });
    expect((await store.loadProfile("Deck.1"))?.ui).toEqual({ pick: "from the account" });
  });
});

describe("whose a profile is", () => {
  it("belongs to nobody when it is saved signed out", async () => {
    await store.saveProfile(profile("Deck", "a"));
    expect(onDisk("Deck.json").owner).toBeUndefined();
  });

  it("belongs to the account signed in when it is first saved", async () => {
    store.setProfileAccount("account-a");
    expect(await store.saveProfile(profile("Deck", "a"))).toEqual({
      ok: true,
      name: "Deck",
      id: "Deck",
    });
    expect(onDisk("Deck.json").owner).toBe("account-a");
  });

  it("is not shown to, changed by or deleted by another account", async () => {
    store.setProfileAccount("account-a");
    await store.saveProfile(profile("Deck", "a"));
    const theirs = readFileSync(join(profilesDir(), "Deck.json"), "utf8");

    // Someone else signs in on the same computer.
    store.setProfileAccount("account-b");
    expect(store.listProfiles()).toEqual([]);
    expect(await store.loadProfile("Deck")).toBeNull();
    expect(store.deleteProfile("Deck")).toEqual({ ok: false });

    // Saving a profile of the same name makes their own, beside A's: nothing
    // B typed can reach A's account at A's next sync.
    expect(await store.saveProfile(profile("Deck", "b"))).toEqual({
      ok: true,
      name: "Deck",
      id: "Deck-2",
    });
    expect(readFileSync(join(profilesDir(), "Deck.json"), "utf8")).toBe(theirs);
    expect(await store.loadProfile("Deck")).toMatchObject({
      ui: { pick: "b" },
      secrets: { wifiPass: "b-password" },
    });
    await store.saveProfile(profile("Deck", "b again"));
    expect(store.deleteProfile("Deck")).toEqual({ ok: true });
    expect(readFileSync(join(profilesDir(), "Deck.json"), "utf8")).toBe(theirs);

    // A signs back in and finds their profile as they left it.
    store.setProfileAccount("account-a");
    expect(store.listProfiles().map((p) => p.name)).toEqual(["Deck"]);
    expect(await store.loadProfile("Deck")).toMatchObject({
      ui: { pick: "a" },
      secrets: { wifiPass: "a-password" },
    });
  });

  it("shows every profile while nobody is signed in", async () => {
    store.setProfileAccount("account-a");
    await store.saveProfile(profile("Theirs", "a"));
    store.setProfileAccount(null);
    await store.saveProfile(profile("Nobody's", "n"));
    expect(
      store
        .listProfiles()
        .map((p) => p.name)
        .sort(),
    ).toEqual(["Nobody's", "Theirs"]);
  });

  it("counts a profile an older app synced as never synced once an account takes it", async () => {
    // Written before copies were stamped: synced, and with nobody's name on it.
    mkdirSync(profilesDir(), { recursive: true });
    writeFileSync(
      join(profilesDir(), "Deck.json"),
      JSON.stringify({
        id: "Deck",
        name: "Deck",
        ui: { pick: "old" },
        version: 3,
        lastSyncedVersion: 3,
      }),
    );
    store.setProfileAccount("account-b");
    await store.saveProfile(profile("Deck", "changed"));
    expect(onDisk("Deck.json")).toMatchObject({
      owner: "account-b",
      version: 4,
      lastSyncedVersion: null,
    });
  });

  it("tells a sync whose each copy is, and stamps what the sync touches", async () => {
    store.setProfileAccount("account-a");
    await store.saveProfile(profile("Theirs", "a"));
    store.setProfileAccount(null);
    await store.saveProfile(profile("Nobody's", "n"));

    const sync = store.makeLocalStore("account-b");
    const listed = await sync.list();
    expect(listed.map((p) => [p.name, p.owner]).sort()).toEqual([
      ["Nobody's", null],
      ["Theirs", "account-a"],
    ]);

    await sync.markSynced("Nobody's", 1, 1);
    expect((await sync.list()).find((p) => p.name === "Nobody's")).toMatchObject({
      owner: "account-b",
      lastSyncedVersion: 1,
    });
  });
});

describe("a computer with no keyring", () => {
  const key = new Uint8Array(32).fill(7);
  const otherKey = new Uint8Array(32).fill(9);
  const secretsOnDisk = () => String(onDisk("Deck.json").secretsEnc);

  beforeEach(() => {
    electron.vault = false;
  });

  it("locks the passwords with the sync key of the signed-in account", async () => {
    store.setProfileAccount("account-a");
    store.setProfileSyncKey(() => key);
    expect(await store.saveProfile(profile("Deck", "a"))).toEqual({
      ok: true,
      name: "Deck",
      id: "Deck",
    });
    // Not readable in the file, and not in the form the keyring would write.
    expect(readFileSync(join(profilesDir(), "Deck.json"), "utf8")).not.toContain("a-password");
    expect(secretsOnDisk()).toMatch(/^dek:/);
    expect((await store.loadProfile("Deck"))?.secrets).toEqual({ wifiPass: "a-password" });
  });

  it("does not keep the passwords when sync is locked, and says so", async () => {
    store.setProfileAccount("account-a");
    expect(await store.saveProfile(profile("Deck", "a"))).toEqual({
      ok: true,
      name: "Deck",
      id: "Deck",
      passwordsNotKept: true,
    });
    expect(readFileSync(join(profilesDir(), "Deck.json"), "utf8")).not.toContain("a-password");
    expect(onDisk("Deck.json")).toMatchObject({ secretsEnc: "", secretsUnkept: true });
    // The choices are kept, and loading says the passwords are missing.
    expect(await store.loadProfile("Deck")).toMatchObject({
      ui: { pick: "a" },
      secrets: {},
      secretsMissing: true,
    });
  });

  it("does not keep them when signed out either", async () => {
    store.setProfileSyncKey(() => key);
    expect((await store.saveProfile(profile("Deck", "a"))).passwordsNotKept).toBe(true);
    expect(onDisk("Deck.json").secretsEnc).toBe("");
  });

  it("says nothing was lost when the profile has no passwords", async () => {
    expect(await store.saveProfile({ name: "Deck", ui: { pick: "a" }, secrets: {} })).toEqual({
      ok: true,
      name: "Deck",
      id: "Deck",
    });
    expect(await store.loadProfile("Deck")).toEqual(
      expect.not.objectContaining({ secretsMissing: true }),
    );
  });

  it("keeps passwords that are only locked right now when the profile is saved again", async () => {
    store.setProfileAccount("account-a");
    store.setProfileSyncKey(() => key);
    await store.saveProfile(profile("Deck", "a"));
    const locked = secretsOnDisk();

    // Next launch: signed in, sync not unlocked yet. The screen shows no
    // passwords, and the person changes a choice and presses Update.
    store.setProfileSyncKey(() => null);
    expect(await store.loadProfile("Deck")).toMatchObject({ secrets: {}, secretsMissing: true });
    expect(await store.saveProfile({ name: "Deck", ui: { pick: "changed" }, secrets: {} })).toEqual(
      { ok: true, name: "Deck", id: "Deck" },
    );
    expect(secretsOnDisk()).toBe(locked);

    // Typing new ones while locked can't be kept, and the old ones stay.
    expect((await store.saveProfile(profile("Deck", "typed"))).passwordsNotKept).toBe(true);
    expect(secretsOnDisk()).toBe(locked);

    store.setProfileSyncKey(() => key);
    expect(await store.loadProfile("Deck")).toMatchObject({
      ui: { pick: "typed" },
      secrets: { wifiPass: "a-password" },
    });
  });

  it("does not open passwords with another sync key", async () => {
    store.setProfileAccount("account-a");
    store.setProfileSyncKey(() => key);
    await store.saveProfile(profile("Deck", "a"));
    store.setProfileSyncKey(() => otherKey);
    expect(await store.loadProfile("Deck")).toMatchObject({ secrets: {}, secretsMissing: true });
  });

  it("tells a sync it does not know the passwords, never that there are none", async () => {
    store.setProfileAccount("account-a");
    await store.saveProfile(profile("Deck", "a"));
    store.setProfileSyncKey(() => key);
    const sync = store.makeLocalStore("account-a");
    const [listed] = await sync.list();
    if (!listed) throw new Error("the profile is not listed");
    expect(listed).toMatchObject({ secrets: {}, secretsUnknown: true });

    // What the account sends is locked with the sync key and is then known.
    await sync.put({ ...listed, secrets: { wifiPass: "from the account" } }, listed.version);
    expect(secretsOnDisk()).toMatch(/^dek:/);
    const [after] = await sync.list();
    expect(after?.secrets).toEqual({ wifiPass: "from the account" });
    expect(after?.secretsUnknown).toBeUndefined();
  });

  it("still opens passwords a keyring locked, once the keyring is back", async () => {
    electron.vault = true;
    await store.saveProfile(profile("Deck", "a"));
    electron.vault = false;
    expect(await store.loadProfile("Deck")).toMatchObject({ secrets: {}, secretsMissing: true });
    electron.vault = true;
    expect((await store.loadProfile("Deck"))?.secrets).toEqual({ wifiPass: "a-password" });
  });
});

describe("what a sync may write", () => {
  const fromAccount = (over: Record<string, unknown> = {}) => ({
    id: "Deck",
    name: "Deck",
    deviceModel: null,
    baseId: null,
    ui: { pick: "from the account" },
    secrets: {},
    version: 9,
    updatedAt: 1,
    deleted: false,
    lastSyncedVersion: 9,
    owner: "account-b",
    ...over,
  });

  it("never writes over another account's profile", async () => {
    store.setProfileAccount("account-a");
    await store.saveProfile(profile("Deck", "a"));
    const theirs = readFileSync(join(profilesDir(), "Deck.json"), "utf8");
    const sync = store.makeLocalStore("account-b");
    await expect(sync.put(fromAccount(), 1)).rejects.toThrow(/another bootible account/);
    await expect(sync.markSynced("Deck", 1, 1)).rejects.toThrow(/another bootible account/);
    expect(readFileSync(join(profilesDir(), "Deck.json"), "utf8")).toBe(theirs);
  });

  it("does not replace a profile that was saved while the account was answering", async () => {
    store.setProfileAccount("account-b");
    await store.saveProfile(profile("Deck", "first"));
    const sync = store.makeLocalStore("account-b");
    // The sync read version 1; the person saved again before its copy arrived.
    await store.saveProfile(profile("Deck", "saved just now"));
    await expect(sync.put(fromAccount(), 1)).rejects.toThrow(/saved on this computer/);
    expect((await store.loadProfile("Deck"))?.ui).toEqual({ pick: "saved just now" });
    // And a copy the sync expected not to be here does not replace one that is.
    await expect(sync.put(fromAccount(), null)).rejects.toThrow(/saved on this computer/);
  });

  it("leaves a profile changed when it was saved again while being sent", async () => {
    store.setProfileAccount("account-b");
    await store.saveProfile(profile("Deck", "sent"));
    const sync = store.makeLocalStore("account-b");
    await store.saveProfile(profile("Deck", "saved again"));
    await sync.markSynced("Deck", 1, 1);
    expect(onDisk("Deck.json")).toMatchObject({ version: 2, lastSyncedVersion: 1 });
  });

  it("takes the version the account accepted when that is newer", async () => {
    store.setProfileAccount("account-b");
    await store.saveProfile(profile("Deck", "mine"));
    await store.makeLocalStore("account-b").markSynced("Deck", 3, 1);
    expect(onDisk("Deck.json")).toMatchObject({ version: 3, lastSyncedVersion: 3 });
  });

  it("writes nothing once the sign-in it started with has gone", async () => {
    store.setProfileAccount("account-b");
    await store.saveProfile(profile("Deck", "mine"));
    const before = readFileSync(join(profilesDir(), "Deck.json"), "utf8");
    const sync = store.makeLocalStore("account-b", () => false);
    await expect(sync.put(fromAccount(), 1)).rejects.toThrow(/sign-in changed/);
    await expect(sync.markSynced("Deck", 1, 1)).rejects.toThrow(/sign-in changed/);
    expect(readFileSync(join(profilesDir(), "Deck.json"), "utf8")).toBe(before);
  });
});
