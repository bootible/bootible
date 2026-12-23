/**
 * The saved sync key, through the real handlers: Electron is replaced by a
 * folder on disk and a reversible "encryption", and the service by a fake that
 * knows two accounts. Each "launch" loads the module afresh over the same folder.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CHANNELS,
  type KeyMaterialDTO,
  type ProfilePayload,
  type SyncReport,
} from "@bootible/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  /** Whether this computer has a secret store of its own (a keyring). */
  vault: true,
}));

vi.mock("electron", () => ({
  app: { getPath: () => electron.dir, getVersion: () => "9.9.9" },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
      electron.handlers.set(channel, fn),
  },
  safeStorage: {
    isEncryptionAvailable: () => electron.vault,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (s: string) => Buffer.from(`enc:${s}`),
    decryptString: (b: Buffer) => b.toString().replace(/^enc:/, ""),
  },
  shell: { openExternal: vi.fn() },
}));

const BASE = "https://api.example.test";

interface KeyStatus {
  signedIn: boolean;
  hasServerKey: boolean;
  unlocked: boolean;
  checkFailed: boolean;
  keySaved?: boolean;
}

/** The fake service: who each token belongs to, and each account's key. */
const service = {
  reachable: true,
  sessions: new Map<string, string>(),
  keys: new Map<string, KeyMaterialDTO>(),
  /** Each account's profiles, by id. */
  profiles: new Map<string, Map<string, ProfilePayload>>(),
  /** The profile list answers with a server fault while this is set. */
  profilesDown: false,
  /** Set to hold the next answer to a profile listing until it is settled. */
  holdList: null as Promise<void> | null,
  /** Every profile save that arrived: whose sign-in sent it, and which profile. */
  saves: [] as { account: string; id: string }[],
  /** The token the next email sign-in hands out. */
  nextToken: "",
  /** What the app said it was on its last request. */
  userAgent: "",
};

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!service.reachable) throw new TypeError("fetch failed");
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  service.userAgent = headers.get("user-agent") ?? "";
  const bearer = (headers.get("authorization") ?? "").replace(/^Bearer /, "");
  const account = service.sessions.get(bearer);
  if (url.pathname === "/api/auth/sign-in/email") {
    return json(200, {}, { "set-auth-token": service.nextToken });
  }
  if (url.pathname === "/api/auth/get-session") {
    return account
      ? json(200, { user: { id: account, email: `${account}@example.test` } })
      : json(200, null);
  }
  if (url.pathname === "/api/keys") {
    if (!account) return json(401, {});
    if (init?.method === "PUT") {
      service.keys.set(account, JSON.parse(String(init.body)) as KeyMaterialDTO);
      return json(200, {});
    }
    const key = service.keys.get(account);
    return key ? json(200, key) : json(404, {});
  }
  if (url.pathname.startsWith("/api/profiles")) {
    if (!account) return json(401, {});
    if (service.profilesDown) return json(503, {});
    const mine = service.profiles.get(account) ?? new Map<string, ProfilePayload>();
    service.profiles.set(account, mine);
    if (url.pathname === "/api/profiles") {
      const answer = json(200, { profiles: [...mine.values()] });
      const hold = service.holdList;
      service.holdList = null;
      await hold;
      return answer;
    }
    const id = decodeURIComponent(url.pathname.slice("/api/profiles/".length));
    if (init?.method === "PUT") {
      service.saves.push({ account, id });
      mine.set(id, JSON.parse(String(init.body)) as ProfilePayload);
      return json(200, {});
    }
    const found = mine.get(id);
    return found ? json(200, found) : json(404, {});
  }
  return json(404, {});
}

const call = <T>(channel: string, ...args: unknown[]): Promise<T> =>
  Promise.resolve(electron.handlers.get(channel)?.({}, ...args) as T);
const keyStatus = () => call<KeyStatus>(CHANNELS.cloudKeyStatus);
const keyFile = () => join(electron.dir, "cloud-dek.bin");
const syncNow = () => call<SyncReport | null>(CHANNELS.cloudSyncNow);
/** The profile store of this launch: the one the handlers sync. */
const profileStore = () => import("./profiles-store");
/** Sign in, and set the account's sync passphrase, which unlocks sync. */
async function signInUnlocked(account: string): Promise<void> {
  await signIn(account);
  const r = await call<{ ok: boolean }>(CHANNELS.cloudSetupKey, `passphrase of ${account}`);
  expect(r.ok).toBe(true);
}

/** Start the app's cloud client over the same folder, as a new launch would. */
async function launch(): Promise<void> {
  vi.resetModules();
  electron.handlers.clear();
  const { registerCloudIpc } = await import("./cloud");
  registerCloudIpc();
}

async function signIn(account: string): Promise<void> {
  service.nextToken = `token-${account}-${service.sessions.size}`;
  service.sessions.set(service.nextToken, account);
  const r = await call<{ ok: boolean }>(CHANNELS.cloudSignInEmail, {
    email: `${account}@example.test`,
    password: "x",
  });
  expect(r.ok).toBe(true);
}

/** Sam signs in and sets a sync passphrase, which saves the key on this PC. */
async function samWithSavedKey(): Promise<void> {
  await launch();
  await signIn("sam");
  const r = await call<{ ok: boolean }>(CHANNELS.cloudSetupKey, "correct horse battery");
  expect(r.ok).toBe(true);
  expect(existsSync(keyFile())).toBe(true);
}

beforeEach(() => {
  electron.dir = mkdtempSync(join(tmpdir(), "bootible-cloud-"));
  process.env.BOOTIBLE_API_BASE = BASE;
  service.reachable = true;
  service.sessions.clear();
  service.keys.clear();
  service.profiles.clear();
  service.profilesDown = false;
  service.holdList = null;
  service.saves = [];
  electron.vault = true;
  vi.stubGlobal("fetch", fakeFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.BOOTIBLE_API_BASE;
  rmSync(electron.dir, { recursive: true, force: true });
});

describe("what the app says it is", () => {
  it("names itself and its system, so its sign-in is not an unknown device", async () => {
    await launch();
    await signIn("sam");
    expect(service.userAgent).toMatch(/^bootible\/9\.9\.9 \((Windows|Linux|Mac OS X|\w+)\)$/);
  });
});

describe("the sync key saved on this PC", () => {
  it("unlocks sync again on the next launch for the same account", async () => {
    await samWithSavedKey();
    await launch();
    expect(await keyStatus()).toMatchObject({ signedIn: true, unlocked: true, checkFailed: false });
  });

  it("is dropped, not used, when a different account signs in", async () => {
    await samWithSavedKey();
    await launch();
    await signIn("alex");
    expect(await keyStatus()).toMatchObject({
      signedIn: true,
      hasServerKey: false,
      unlocked: false,
      keySaved: false,
    });
    expect(existsSync(keyFile())).toBe(false);
  });

  it("is dropped when the session ended by itself and a different account signs in", async () => {
    await samWithSavedKey();
    service.sessions.clear();
    await launch();
    expect(await call<{ signedIn: boolean }>(CHANNELS.cloudStatus)).toEqual({ signedIn: false });
    await signIn("alex");
    expect(await keyStatus()).toMatchObject({ unlocked: false });
    expect(existsSync(keyFile())).toBe(false);
  });

  it("is used again when the session ended by itself and the same account signs back in", async () => {
    await samWithSavedKey();
    service.sessions.clear();
    await launch();
    expect(await call<{ signedIn: boolean }>(CHANNELS.cloudStatus)).toEqual({ signedIn: false });
    await signIn("sam");
    expect(await keyStatus()).toMatchObject({ unlocked: true });
  });

  it("does not count as unlocked until the service has been asked", async () => {
    await samWithSavedKey();
    service.reachable = false;
    await launch();
    expect(await keyStatus()).toMatchObject({
      signedIn: true,
      unlocked: false,
      checkFailed: true,
      keySaved: true,
    });
    expect(existsSync(keyFile())).toBe(true);

    service.reachable = true;
    expect(await keyStatus()).toMatchObject({ unlocked: true, checkFailed: false });
  });

  it("says signed out, not unreachable, when the sign-in was ended somewhere else", async () => {
    await samWithSavedKey();
    service.sessions.clear();
    expect(await keyStatus()).toMatchObject({ signedIn: false, checkFailed: false });
    // The key stays for the next time Sam signs in on this PC.
    expect(existsSync(keyFile())).toBe(true);
  });

  it("is dropped when the account's key on the server is a different key", async () => {
    await samWithSavedKey();
    const held = service.keys.get("sam");
    if (!held) throw new Error("no key was uploaded");
    service.keys.set("sam", { ...held, wrapped_by_recovery: "another-key" });
    await launch();
    expect(await keyStatus()).toMatchObject({ hasServerKey: true, unlocked: false });
    expect(existsSync(keyFile())).toBe(false);
  });

  it("still opens on the next launch after the Account screen gives it a new recovery code", async () => {
    await samWithSavedKey();
    const held = service.keys.get("sam");
    if (!held) throw new Error("no key was uploaded");
    const rewrapped = { ...held, recovery_salt: "new-salt", wrapped_by_recovery: "new-wrap" };
    const saved = await call<{ status: number }>(
      CHANNELS.cloudAccountCall,
      "PUT",
      "/api/keys",
      rewrapped,
    );
    expect(saved.status).toBe(200);
    await launch();
    expect(await keyStatus()).toMatchObject({ hasServerKey: true, unlocked: true });
    expect(existsSync(keyFile())).toBe(true);
  });

  it("is removed at sign-out", async () => {
    await samWithSavedKey();
    await call(CHANNELS.cloudSignOut);
    expect(existsSync(keyFile())).toBe(false);
    expect(await keyStatus()).toMatchObject({ signedIn: false, unlocked: false });
  });

  it("is not read from the file an earlier build saved, which does not say whose it is", async () => {
    await samWithSavedKey();
    writeFileSync(keyFile(), Buffer.from("enc:3q2+7w=="));
    await launch();
    expect(existsSync(keyFile())).toBe(false);
    expect(await keyStatus()).toMatchObject({ hasServerKey: true, unlocked: false });
  });

  it("tells a wrong passphrase apart from a service that did not answer", async () => {
    await samWithSavedKey();
    await call(CHANNELS.cloudSignOut);
    await signIn("sam");
    const wrong = await call<{ ok: boolean; mismatch?: boolean }>(CHANNELS.cloudUnlock, "not it");
    expect(wrong).toMatchObject({ ok: false, mismatch: true });

    service.reachable = false;
    const down = await call<{ ok: boolean; mismatch?: boolean }>(
      CHANNELS.cloudUnlock,
      "correct horse battery",
    );
    expect(down.ok).toBe(false);
    expect(down.mismatch).toBeUndefined();

    service.reachable = true;
    const right = await call<{ ok: boolean }>(CHANNELS.cloudUnlock, "correct horse battery");
    expect(right.ok).toBe(true);
    expect(await keyStatus()).toMatchObject({ unlocked: true });
  });

  it("is not used on a build that talks to a different service address", async () => {
    await samWithSavedKey();
    process.env.BOOTIBLE_API_BASE = "https://api.staging.example.test";
    await launch();
    expect(existsSync(keyFile())).toBe(false);
  });
});

describe("profiles on a computer two people sign in on", () => {
  const deck = (pick: string) => ({
    name: "Deck",
    deviceModel: "steam-deck-oled",
    ui: { pick },
    secrets: { wifiPass: `${pick}'s wifi password` },
  });

  it("never sends one account's profiles and passwords to the other", async () => {
    await launch();
    await signInUnlocked("sam");
    await (await profileStore()).saveProfile(deck("sam"));
    expect((await syncNow())?.pushed).toEqual(["Deck"]);
    expect(service.profiles.get("sam")?.has("Deck")).toBe(true);

    // Sam signs out. Alex signs in to an empty account and unlocks sync.
    await call(CHANNELS.cloudSignOut);
    await signInUnlocked("alex");
    const report = await syncNow();
    expect(report).toMatchObject({ pushed: [], pulled: [], failed: [], skipped: ["Deck"] });
    expect([...(service.profiles.get("alex")?.keys() ?? [])]).toEqual([]);
    // Sam's profile is still here, as Sam left it.
    // Alex is not shown Sam's profile. It is still here, as Sam left it.
    expect((await profileStore()).listProfiles()).toEqual([]);
    await call(CHANNELS.cloudSignOut);
    expect(await (await profileStore()).loadProfile("Deck")).toMatchObject(deck("sam"));
  });

  it("keeps a profile with the account that saved it, synced or not", async () => {
    await launch();
    await signIn("sam");
    // The app asks who is signed in as it opens; sync is still locked.
    await call(CHANNELS.cloudStatus);
    await (await profileStore()).saveProfile(deck("sam"));
    expect(await syncNow()).toBeNull();

    await call(CHANNELS.cloudSignOut);
    await signInUnlocked("alex");
    expect(await syncNow()).toMatchObject({ pushed: [], skipped: ["Deck"] });
    expect(service.profiles.get("alex")?.size ?? 0).toBe(0);
  });

  it("does not copy the other account's profile of the same name over this one", async () => {
    await launch();
    await signInUnlocked("sam");
    await (await profileStore()).saveProfile(deck("sam"));
    await syncNow();
    await call(CHANNELS.cloudSignOut);

    await signInUnlocked("alex");
    // Alex has a profile called Deck too, saved on another computer.
    service.profiles.set(
      "alex",
      new Map([
        [
          "Deck",
          {
            id: "Deck",
            name: "Deck",
            device_id: null,
            base_id: null,
            ui_json: JSON.stringify({ pick: "alex" }),
            secrets_enc: null,
            version: 9,
            updated_at: 1,
            deleted: 0,
          },
        ],
      ]),
    );
    expect(await syncNow()).toMatchObject({ pulled: [], skipped: ["Deck"] });
    await call(CHANNELS.cloudSignOut);
    expect((await (await profileStore()).loadProfile("Deck"))?.ui).toEqual({ pick: "sam" });
  });

  it("syncs a profile saved signed out with the first account to sync it", async () => {
    await launch();
    await (await profileStore()).saveProfile(deck("nobody"));
    await signInUnlocked("sam");
    await syncNow();
    expect(service.profiles.get("sam")?.has("Deck")).toBe(true);
    await call(CHANNELS.cloudSignOut);
    await signInUnlocked("alex");
    expect(await syncNow()).toMatchObject({ pushed: [], skipped: ["Deck"] });
  });
});

describe("a computer with no keyring", () => {
  const deck = {
    name: "Deck",
    ui: { pick: "a" },
    secrets: { wifiPass: "the wifi password" },
  };
  const profileFile = () => readFileSync(join(electron.dir, "profiles", "Deck.json"), "utf8");

  it("keeps a profile's passwords once sync is unlocked, and sends them to the account", async () => {
    electron.vault = false;
    await launch();
    await signInUnlocked("sam");
    // The sync key itself is never written here: there is nothing safe to lock it with.
    expect(existsSync(keyFile())).toBe(false);

    expect(await (await profileStore()).saveProfile(deck)).toEqual({
      ok: true,
      name: "Deck",
      id: "Deck",
    });
    expect(profileFile()).not.toContain("the wifi password");
    expect((await (await profileStore()).loadProfile("Deck"))?.secrets).toEqual(deck.secrets);
    expect((await syncNow())?.pushed).toEqual(["Deck"]);
    expect(service.profiles.get("sam")?.get("Deck")?.secrets_enc).toBeTruthy();
  });

  it("does not keep them while sync is locked, and does not empty the account's", async () => {
    await launch();
    await signInUnlocked("sam");
    await (await profileStore()).saveProfile(deck);
    await syncNow();
    const inAccount = service.profiles.get("sam")?.get("Deck")?.secrets_enc;
    expect(inAccount).toBeTruthy();

    // The same profile on a computer with no keyring: saved with sync locked,
    // then synced after unlocking.
    electron.vault = false;
    rmSync(join(electron.dir, "profiles"), { recursive: true, force: true });
    await launch();
    // Without a keyring the sign-in is not remembered either, so it is done again.
    await signIn("sam");
    await call(CHANNELS.cloudStatus);
    const saved = await (await profileStore()).saveProfile({ ...deck, ui: { pick: "changed" } });
    expect(saved).toEqual({ ok: true, name: "Deck", id: "Deck", passwordsNotKept: true });
    expect(profileFile()).not.toContain("the wifi password");

    const unlocked = await call<{ ok: boolean }>(CHANNELS.cloudUnlock, "passphrase of sam");
    expect(unlocked.ok).toBe(true);
    await syncNow();
    expect(service.profiles.get("sam")?.get("Deck")?.secrets_enc).toBe(inAccount);
    // A second sync brings the passwords down, now that they can be kept.
    await syncNow();
    expect((await (await profileStore()).loadProfile("Deck"))?.secrets).toEqual(deck.secrets);
  });
});

describe("a sign-in that changes while a sync is running", () => {
  it("sends nothing of the first account's under the second sign-in", async () => {
    await launch();
    await signInUnlocked("sam");
    await (await profileStore()).saveProfile({
      name: "Deck",
      ui: { pick: "sam" },
      secrets: { wifiPass: "sam's wifi password" },
    });

    // Sam's sync has asked for the account's list and is waiting on the answer.
    let release = (): void => {};
    service.holdList = new Promise<void>((done) => {
      release = done;
    });
    const samsSync = syncNow();
    await vi.waitFor(() => expect(service.holdList).toBeNull());

    // Sam signs out and Alex signs in before it comes back.
    await call(CHANNELS.cloudSignOut);
    await signInUnlocked("alex");
    release();
    const report = await samsSync;
    await syncNow();

    expect(service.saves.filter((s) => s.account === "alex")).toEqual([]);
    expect(service.profiles.get("alex")?.size ?? 0).toBe(0);
    expect(report?.pushed ?? []).toEqual([]);
  });
});

describe("a sync that could not be done", () => {
  it("is reported as not finished, not as nothing to sync", async () => {
    await launch();
    await signInUnlocked("sam");
    await (await profileStore()).saveProfile({ name: "Deck", ui: {}, secrets: {} });
    service.profilesDown = true;
    const report = await syncNow();
    // Sync is still unlocked, which on its own reads as "Synced" on screen.
    expect(await keyStatus()).toMatchObject({ signedIn: true, unlocked: true });
    expect(report?.failed).toHaveLength(1);
    expect(report?.pushed).toEqual([]);
    expect(service.profiles.get("sam")?.size ?? 0).toBe(0);
  });

  it("is nothing to sync when signed out or locked", async () => {
    await launch();
    expect(await syncNow()).toBeNull();
    await signIn("sam");
    expect(await syncNow()).toBeNull();
  });
});

describe("a saved key that can't be removed", () => {
  it("does not stop the app from opening", async () => {
    // A folder where the key file goes: it can't be read as a key, and removing
    // it as a file is refused, as a locked or protected file is.
    mkdirSync(keyFile());
    await launch();
    expect(await call<{ signedIn: boolean }>(CHANNELS.cloudStatus)).toEqual({ signedIn: false });
    await signIn("sam");
    expect(await keyStatus()).toMatchObject({ signedIn: true, unlocked: false });
  });
});

describe("the sign-in saved on this PC", () => {
  const STAGING = "https://api.staging.example.test";
  const signedIn = async () => (await call<{ signedIn: boolean }>(CHANNELS.cloudStatus)).signedIn;
  const sessionFile = () => join(electron.dir, "cloud-session.bin");

  it("is still there after the app is opened against another service", async () => {
    process.env.BOOTIBLE_API_BASE = STAGING;
    await launch();
    await signIn("sam");
    const staging = new Map(service.sessions);

    // Production has never heard of the staging sign-in.
    process.env.BOOTIBLE_API_BASE = BASE;
    service.sessions.clear();
    await launch();
    expect(await signedIn()).toBe(false);
    await signIn("alex");
    await call(CHANNELS.cloudSignOut);

    process.env.BOOTIBLE_API_BASE = STAGING;
    service.sessions = staging;
    await launch();
    expect(await signedIn()).toBe(true);
  });

  it("is forgotten once its own service says it has ended", async () => {
    await launch();
    await signIn("sam");
    service.sessions.clear();
    await launch();
    expect(await signedIn()).toBe(false);
    expect(existsSync(sessionFile())).toBe(false);
  });

  it("is read from the file an earlier build saved", async () => {
    service.sessions.set("old.token", "sam");
    writeFileSync(sessionFile(), Buffer.from("enc:old.token"));
    await launch();
    expect(await signedIn()).toBe(true);
  });
});

describe("the account page in the browser", () => {
  it("opens the app's own account page in the system browser, and nothing else", async () => {
    const { shell } = await import("electron");
    const open = vi.mocked(shell.openExternal);
    open.mockReset();
    open.mockResolvedValue(undefined);
    await launch();
    expect(await call<boolean>(CHANNELS.cloudOpenAccountPage, "https://evil.example")).toBe(true);
    expect(open.mock.calls).toEqual([[`${BASE}/account`]]);
  });

  it("says so when the browser could not be opened", async () => {
    const { shell } = await import("electron");
    vi.mocked(shell.openExternal).mockRejectedValueOnce(new Error("no browser"));
    await launch();
    expect(await call<boolean>(CHANNELS.cloudOpenAccountPage)).toBe(false);
  });
});
