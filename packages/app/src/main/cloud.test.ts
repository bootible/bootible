/**
 * The saved sync key, through the real handlers: Electron is replaced by a
 * folder on disk and a reversible "encryption", and the service by a fake that
 * knows two accounts. Each "launch" loads the module afresh over the same folder.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHANNELS, type KeyMaterialDTO } from "@bootible/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}));

vi.mock("electron", () => ({
  app: { getPath: () => electron.dir, getVersion: () => "9.9.9" },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
      electron.handlers.set(channel, fn),
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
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
  return json(404, {});
}

const call = <T>(channel: string, ...args: unknown[]): Promise<T> =>
  Promise.resolve(electron.handlers.get(channel)?.({}, ...args) as T);
const keyStatus = () => call<KeyStatus>(CHANNELS.cloudKeyStatus);
const keyFile = () => join(electron.dir, "cloud-dek.bin");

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
