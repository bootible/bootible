/**
 * The profile files, through the real store: Electron is replaced by a folder on
 * disk and a reversible "encryption".
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Profile } from "@bootible/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ dir: "" }));

vi.mock("electron", () => ({
  app: { getPath: () => electron.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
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
  vi.resetModules();
  store = await import("./profiles-store");
});

afterEach(() => {
  rmSync(electron.dir, { recursive: true, force: true });
});

describe("two profiles whose names make one file name", () => {
  it("keeps both, each with its own choices and passwords", () => {
    expect(store.saveProfile(profile("Deck.1", "first"))).toEqual({ ok: true, name: "Deck.1" });
    expect(store.saveProfile(profile("Deck_1", "second"))).toEqual({ ok: true, name: "Deck_1" });

    expect(
      store
        .listProfiles()
        .map((p) => p.name)
        .sort(),
    ).toEqual(["Deck.1", "Deck_1"]);
    expect(store.loadProfile("Deck.1")).toMatchObject({
      ui: { pick: "first" },
      secrets: { wifiPass: "first-password" },
    });
    expect(store.loadProfile("Deck_1")).toMatchObject({
      ui: { pick: "second" },
      secrets: { wifiPass: "second-password" },
    });
    expect(files()).toEqual(["Deck_1-2.json", "Deck_1.json"]);
  });

  it("keeps two names that differ only in case, which Windows reads as one file", () => {
    store.saveProfile(profile("Deck", "upper"));
    store.saveProfile(profile("deck", "lower"));
    expect(store.loadProfile("Deck")?.ui).toEqual({ pick: "upper" });
    expect(store.loadProfile("deck")?.ui).toEqual({ pick: "lower" });
    expect(files()).toHaveLength(2);
  });

  it("writes a profile to the file it already has when it is saved again", () => {
    store.saveProfile(profile("Deck.1", "first"));
    store.saveProfile(profile("Deck_1", "second"));
    store.saveProfile(profile("Deck_1", "second, changed"));
    store.saveProfile(profile("Deck.1", "first, changed"));
    expect(files()).toEqual(["Deck_1-2.json", "Deck_1.json"]);
    expect(store.loadProfile("Deck.1")?.ui).toEqual({ pick: "first, changed" });
    expect(store.loadProfile("Deck_1")?.ui).toEqual({ pick: "second, changed" });
  });

  it("does not write over a file it cannot read", () => {
    mkdirSync(profilesDir(), { recursive: true });
    writeFileSync(join(profilesDir(), "Deck.json"), "not a profile");
    store.saveProfile(profile("Deck", "mine"));
    expect(readFileSync(join(profilesDir(), "Deck.json"), "utf8")).toBe("not a profile");
    expect(store.loadProfile("Deck")?.ui).toEqual({ pick: "mine" });
  });

  it("takes the copy from the account into its own file too", async () => {
    store.saveProfile(profile("Deck_1", "here"));
    const sync = store.makeLocalStore("account-a");
    await sync.put({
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
    });
    expect(store.loadProfile("Deck_1")?.ui).toEqual({ pick: "here" });
    expect(store.loadProfile("Deck.1")?.ui).toEqual({ pick: "from the account" });
  });
});

describe("whose a profile is", () => {
  it("belongs to nobody when it is saved signed out", () => {
    store.saveProfile(profile("Deck", "a"));
    expect(onDisk("Deck.json").owner).toBeUndefined();
  });

  it("belongs to the account signed in when it is first saved, and stays theirs", () => {
    store.setProfileAccount("account-a");
    store.saveProfile(profile("Deck", "a"));
    expect(onDisk("Deck.json").owner).toBe("account-a");

    // Someone else signs in on the same computer and presses Update on it.
    store.setProfileAccount("account-b");
    store.saveProfile(profile("Deck", "changed"));
    expect(onDisk("Deck.json").owner).toBe("account-a");

    store.deleteProfile("Deck");
    expect(onDisk("Deck.json")).toMatchObject({ owner: "account-a", deleted: true });
  });

  it("tells a sync whose each copy is, and stamps what the sync touches", async () => {
    store.setProfileAccount("account-a");
    store.saveProfile(profile("Theirs", "a"));
    store.setProfileAccount(null);
    store.saveProfile(profile("Nobody's", "n"));

    const sync = store.makeLocalStore("account-b");
    const listed = await sync.list();
    expect(listed.map((p) => [p.name, p.owner]).sort()).toEqual([
      ["Nobody's", null],
      ["Theirs", "account-a"],
    ]);

    await sync.markSynced("Nobody's", 1);
    expect((await sync.list()).find((p) => p.name === "Nobody's")).toMatchObject({
      owner: "account-b",
      lastSyncedVersion: 1,
    });
  });
});
