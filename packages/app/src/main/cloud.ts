/**
 * Cloud client (Electron main). Holds the better-auth session token in the OS
 * keychain (safeStorage) and authenticates the API via Authorization: Bearer.
 * Email/password signs in fully in-process (reads the set-auth-token header);
 * social sign-in runs the provider OAuth in an in-app window and reads the
 * resulting session cookie (which is the bearer token).
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import {
  CHANNELS,
  CloudApi,
  createKeyMaterial,
  type KeyMaterial,
  type KeyMaterialDTO,
  rewrapWithPassphrase,
  runSync,
  type SyncReport,
  unlockWithPassphrase,
  unlockWithRecovery,
} from "@bootible/core";
import { app, ipcMain, safeStorage, shell } from "electron";
import { accountCall } from "./account";
import {
  cloudFailure,
  httpFailure,
  OFFLINE,
  REQUEST_TIMEOUT_MS,
  STATUS_TIMEOUT_MS,
} from "./cloud-errors";
import { makeLocalStore } from "./profiles-store";
import {
  decodeSavedKey,
  encodeSavedKey,
  type SavedKey,
  savedKeyFits,
  serverKeyId,
} from "./sync-key-store";

const API_BASE = process.env.BOOTIBLE_API_BASE ?? "https://api.bootible.dev";
// better-auth rejects state-changing requests without an Origin; a native client
// sends a same-origin header (Node fetch permits it, unlike a browser).
const ORIGIN = new URL(API_BASE).origin;
const PROVIDERS = new Set(["google", "github", "discord", "twitch"]);

// Node's fetch says only "node"; this lets the account space name the sign-in
// "The bootible app on Windows" and tell a handheld's sign-in from a PC's.
const SYSTEM: Partial<Record<NodeJS.Platform, string>> = {
  win32: "Windows",
  linux: "Linux",
  darwin: "Mac OS X",
};

/** fetch, saying which app and system is asking. */
function apiFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const system = SYSTEM[process.platform] ?? process.platform;
  headers.set("User-Agent", `bootible/${app.getVersion()} (${system})`);
  return fetch(input, { ...init, headers });
}

const tokenFile = () => join(app.getPath("userData"), "cloud-session.bin");

function saveToken(token: string): void {
  // Fail closed: never write the bearer token in plaintext. Without OS encryption
  // it stays in-memory for this session only; scrub any stale file a prior build left.
  if (!safeStorage.isEncryptionAvailable()) {
    clearToken();
    return;
  }
  writeFileSync(tokenFile(), safeStorage.encryptString(token));
}

function loadToken(): string | null {
  const f = tokenFile();
  if (!existsSync(f) || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(readFileSync(f));
  } catch {
    return null;
  }
}

function clearToken(): void {
  const f = tokenFile();
  if (existsSync(f)) rmSync(f);
}

let token: string | null = null;
// When sign-in needs a second factor, better-auth sets a short-lived cookie and
// withholds the session token until verify-totp. A native client has no cookie
// jar, so we capture it here and replay it on the verify call.
let pendingCookie: string | null = null;

function api(): CloudApi {
  return new CloudApi({
    baseUrl: API_BASE,
    origin: ORIGIN,
    authHeader: () => (token ? `Bearer ${token}` : undefined),
  });
}

// ── E2E data key (DEK) — unwrapped key cached in the OS keychain, never sent ──
const dekFile = () => join(app.getPath("userData"), "cloud-dek.bin");
/** The key in use: set only once it is known to be the signed-in account's key. */
let dek: Uint8Array | null = null;
/** The key kept on this PC with whose it is. Not used until {@link useSavedKey}
 *  has checked it against the account signed in and the key the server holds. */
let savedKey: SavedKey | null = null;
/** The account the current token belongs to, once the service has said. */
let accountId: string | null = null;

/** Hold a key that was just unlocked, and keep it for the next run when it can be
 *  kept safely: encrypted by the OS, and with the account it belongs to known. */
function keepKey(bytes: Uint8Array, dto: KeyMaterialDTO, owner: string | null): void {
  dek = bytes;
  // Fail closed: the E2E data key never touches disk in plaintext, or without
  // its owner. Otherwise it stays in memory and the passphrase is asked for next run.
  if (!owner || !safeStorage.isEncryptionAvailable()) {
    removeSavedKey();
    return;
  }
  savedKey = {
    accountId: owner,
    apiBase: API_BASE,
    keyId: serverKeyId(dto),
    dek: Buffer.from(bytes).toString("base64"),
  };
  writeFileSync(dekFile(), safeStorage.encryptString(encodeSavedKey(savedKey)));
}

function loadSavedKey(): SavedKey | null {
  const f = dekFile();
  if (!existsSync(f) || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return decodeSavedKey(safeStorage.decryptString(readFileSync(f)));
  } catch {
    return null;
  }
}

function removeSavedKey(): void {
  const f = dekFile();
  if (existsSync(f)) rmSync(f);
  savedKey = null;
}

/** Drop the key from memory and from this PC. */
function forgetKey(): void {
  removeSavedKey();
  dek = null;
}

/** A new sign-in: whose token this is, and whether the saved key is theirs, are
 *  not known yet. The saved key stays on disk until that has been checked. */
function onSignedIn(): void {
  accountId = null;
  dek = null;
}

/** The session ended (signed out by the service, or expired). The saved key stays:
 *  it is only ever used again for the account it belongs to. */
function endSession(): void {
  token = null;
  accountId = null;
  dek = null;
  clearToken();
}

/** KeyMaterial (core crypto) ⇄ the /api/keys row shape. */
function toKeyDTO(m: KeyMaterial): KeyMaterialDTO {
  return {
    kdf: m.kdf,
    params_json: JSON.stringify(m.params),
    passphrase_salt: m.passphraseSalt,
    recovery_salt: m.recoverySalt,
    wrapped_by_passphrase: m.wrappedByPassphrase,
    wrapped_by_recovery: m.wrappedByRecovery,
    updated_at: Date.now(),
  };
}
function fromKeyDTO(d: KeyMaterialDTO): KeyMaterial {
  return {
    kdf: "argon2id",
    params: JSON.parse(d.params_json),
    passphraseSalt: d.passphrase_salt,
    recoverySalt: d.recovery_salt,
    wrappedByPassphrase: d.wrapped_by_passphrase,
    wrappedByRecovery: d.wrapped_by_recovery,
  };
}

/** Every call to the service gives up after this long rather than hanging. */
const timeout = (): AbortSignal => AbortSignal.timeout(REQUEST_TIMEOUT_MS);

const NOT_SIGNED_IN = "You're not signed in. Sign in, then try again.";
const SIGN_IN_EXPIRED = "That sign-in has expired. Sign in again.";
const SOCIAL_CANCELLED = "Sign-in was cancelled.";

type Session =
  | { state: "ok"; id: string; email?: string; twoFactorEnabled: boolean }
  /** The service says the token is no longer a session. */
  | { state: "gone" }
  /** No answer, or a server fault: says nothing about the session. */
  | { state: "unknown" };

/** Ask the service whose session the token is. Records the account, and drops a
 *  saved key that belongs to a different one. */
async function readSession(timeoutMs: number): Promise<Session> {
  if (!token) return { state: "gone" };
  let res: Response;
  try {
    res = await apiFetch(`${API_BASE}/api/auth/get-session`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Origin: ORIGIN, authorization: `Bearer ${token}` },
    });
  } catch {
    return { state: "unknown" };
  }
  if (res.status >= 500) return { state: "unknown" };
  const s = res.ok
    ? ((await res.json().catch(() => null)) as {
        user?: { id?: string; email?: string; twoFactorEnabled?: boolean };
      } | null)
    : null;
  if (!s?.user?.id) {
    endSession();
    return { state: "gone" };
  }
  accountId = s.user.id;
  if (savedKey && savedKey.accountId !== accountId) forgetKey();
  return {
    state: "ok",
    id: accountId,
    email: s.user.email,
    twoFactorEnabled: !!s.user.twoFactorEnabled,
  };
}

/** The signed-in account's id, asking the service when it is not known yet.
 *  Null when it could not be found out. */
async function whoAmI(): Promise<string | null> {
  if (accountId) return accountId;
  const s = await readSession(REQUEST_TIMEOUT_MS);
  return s.state === "ok" ? s.id : null;
}

/**
 * Start using the key saved on this PC, if it is the signed-in account's key:
 * same account, same service address, and the same key the server holds (`dto`,
 * null when the account has none). A key that is someone else's is dropped.
 * Returns false when the account could not be found out, so nothing was decided.
 */
async function useSavedKey(dto: KeyMaterialDTO | null): Promise<boolean> {
  if (dek || !savedKey) return true;
  const owner = await whoAmI();
  // whoAmI drops a key that belongs to another account, and the token when the
  // session has gone: both are decisions. Only "no answer" is not.
  if (!savedKey || !token) return true;
  if (!owner) return false;
  const fits = savedKeyFits(savedKey, {
    accountId: owner,
    apiBase: API_BASE,
    keyId: dto ? serverKeyId(dto) : null,
  });
  if (fits) dek = new Uint8Array(Buffer.from(savedKey.dek, "base64"));
  else forgetKey();
  return true;
}

/** Persist a rotated bearer token from a response's set-auth-token header. */
function captureToken(res: Response): void {
  const t = res.headers.get("set-auth-token");
  if (t) {
    token = t;
    saveToken(t);
  }
}

interface AuthResult {
  ok: boolean;
  error?: string;
}

/** An unlock that failed because what was typed is wrong (`mismatch`), as
 *  opposed to the service not answering: the screen marks the field. */
type UnlockResult = AuthResult & { mismatch?: boolean };

/** Email sign-up/in: capture the bearer token, or signal a required 2FA step. */
async function emailAuth(
  path: string,
  body: unknown,
): Promise<AuthResult & { twoFactor?: boolean; needsVerification?: boolean }> {
  try {
    const res = await apiFetch(`${API_BASE}/api/auth/${path}`, {
      method: "POST",
      signal: timeout(),
      headers: { "content-type": "application/json", Origin: ORIGIN },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as {
      message?: string;
      twoFactorRedirect?: boolean;
    };
    if (!res.ok) {
      // 403 on sign-in = email not verified (better-auth resends a link).
      if (res.status === 403) return { ok: false, needsVerification: true, error: data.message };
      return {
        ok: false,
        error: httpFailure(
          res.status,
          data.message,
          "That didn't work. Check your details and try again.",
        ),
      };
    }
    if (data.twoFactorRedirect) {
      // 2FA required — stash the pending cookie for the verify-totp call.
      const sc =
        (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
      pendingCookie = sc.map((c) => c.split(";")[0]).join("; ") || null;
      return { ok: true, twoFactor: true };
    }
    const t = res.headers.get("set-auth-token");
    if (t) {
      token = t;
      saveToken(t);
      onSignedIn();
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: cloudFailure(e) };
  }
}

/**
 * Social sign-in, the RFC 8252 way: open the provider OAuth in the SYSTEM browser
 * (which already has the user's provider sessions and doesn't crash like an
 * embedded window), and receive the session token on a one-shot loopback server.
 * A random `state` nonce ties the browser round-trip to this listener.
 * Worker side: /desktop/start begins sign-in, /desktop/done posts the token here.
 */
async function runSocialSignIn(provider: string): Promise<SocialResult> {
  if (!PROVIDERS.has(provider)) {
    return { ok: false, error: "That sign-in option isn't available. Pick another." };
  }
  // One browser round-trip at a time: starting another abandons the first.
  cancelSocialSignIn?.();
  const state = randomBytes(16).toString("hex");

  return new Promise<SocialResult>((resolve) => {
    let settled = false;
    const finish = (r: SocialResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(expiry);
      if (cancelSocialSignIn === cancel) cancelSocialSignIn = null;
      server.close();
      // A browser tab left open keeps its connection alive; drop it so the
      // listener really closes.
      server.closeAllConnections();
      resolve(r);
    };
    const cancel = (): void => finish({ ok: false, cancelled: true, error: SOCIAL_CANCELLED });
    cancelSocialSignIn = cancel;
    const expiry = setTimeout(
      () =>
        finish({ ok: false, error: "Sign-in wasn't finished in your browser in time. Try again." }),
      5 * 60 * 1000,
    );

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.searchParams.get("state") !== state) {
        res.writeHead(204).end(); // favicon / stray request — ignore
        return;
      }
      const tok = url.searchParams.get("token");
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        `<!doctype html><meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#0e0f12;color:#eceae3;font-family:system-ui,sans-serif">${
          tok
            ? "You're signed in to bootible — you can close this tab."
            : "Sign-in didn't complete. Close this tab and try again."
        }</body>`,
      );
      if (tok) {
        token = decodeURIComponent(tok);
        saveToken(token);
        onSignedIn();
        finish({ ok: true });
      } else {
        // The provider's own error text stays out of the app.
        finish({
          ok: false,
          error:
            "Sign-in didn't complete in your browser. Try again, or use another way to sign in.",
        });
      }
    });

    server.on("error", () =>
      finish({
        ok: false,
        error: "Couldn't start sign-in on this PC. Close other copies of bootible and try again.",
      }),
    );
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      void shell.openExternal(
        `${API_BASE}/desktop/start?provider=${encodeURIComponent(provider)}&port=${port}&state=${state}`,
      );
    });
  });
}

type SocialResult = AuthResult & { cancelled?: boolean };

/** Stops the social sign-in that is waiting on the browser, if any. */
let cancelSocialSignIn: (() => void) | null = null;

/** Finish a sign-in second factor (an authenticator code or a backup code):
 *  replay the pending cookie and take the session token. */
async function verifySecondFactor(
  endpoint: "verify-totp" | "verify-backup-code",
  code: string,
  mismatch: string,
): Promise<AuthResult & { expired?: boolean }> {
  if (!pendingCookie) return { ok: false, expired: true, error: SIGN_IN_EXPIRED };
  try {
    const res = await apiFetch(`${API_BASE}/api/auth/two-factor/${endpoint}`, {
      method: "POST",
      signal: timeout(),
      headers: { "content-type": "application/json", Origin: ORIGIN, Cookie: pendingCookie },
      body: JSON.stringify({ code, trustDevice: false }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { message?: string };
      return { ok: false, error: httpFailure(res.status, d.message, mismatch) };
    }
    captureToken(res);
    onSignedIn();
    pendingCookie = null;
    return { ok: true };
  } catch (e) {
    return { ok: false, error: cloudFailure(e) };
  }
}

/** Run a full profile sync when signed in + unlocked. Best-effort (offline-safe). */
async function doSync(): Promise<SyncReport | null> {
  if (!token) return null;
  try {
    // A key saved on this PC that has not been checked yet (the service could not
    // be reached earlier) is checked now, before anything is encrypted with it.
    if (!dek && savedKey) await useSavedKey(await api().getKeys());
    if (!token || !dek) return null;
    return await runSync(api(), dek, makeLocalStore());
  } catch {
    return null;
  }
}

export function registerCloudIpc(): void {
  token = loadToken();
  savedKey = loadSavedKey();
  // An earlier build's key file, or one for another service address, says nothing
  // this build can use: remove it, and the passphrase is asked for once.
  if (!savedKey || savedKey.apiBase !== API_BASE) removeSavedKey();

  ipcMain.handle(CHANNELS.cloudStatus, async () => {
    if (!token) return { signedIn: false };
    const s = await readSession(STATUS_TIMEOUT_MS);
    if (s.state === "gone") return { signedIn: false };
    // Network down, too slow, or a server fault: keep the cached session rather
    // than signing out.
    if (s.state === "unknown") return { signedIn: true, offline: true };
    return {
      signedIn: true,
      accountId: s.id,
      email: s.email,
      twoFactorEnabled: s.twoFactorEnabled,
    };
  });

  ipcMain.handle(
    CHANNELS.cloudSignUpEmail,
    (_e, b: { email: string; password: string; name?: string }): Promise<AuthResult> =>
      emailAuth("sign-up/email", { email: b.email, password: b.password, name: b.name || b.email }),
  );

  ipcMain.handle(
    CHANNELS.cloudSignInEmail,
    (_e, b: { email: string; password: string }): Promise<AuthResult> =>
      emailAuth("sign-in/email", b),
  );

  ipcMain.handle(CHANNELS.cloudSignOut, async (): Promise<AuthResult> => {
    endSession();
    pendingCookie = null;
    cancelSocialSignIn?.();
    forgetKey();
    return { ok: true };
  });

  // ── Sync key (E2E) ─────────────────────────────────────────────────────────
  // Where the user is in the key lifecycle: needs setup, needs unlock, or ready.
  ipcMain.handle(CHANNELS.cloudKeyStatus, async () => {
    const signedOut = {
      signedIn: false,
      hasServerKey: false,
      unlocked: false,
      checkFailed: false,
      keySaved: false,
    };
    if (!token) return signedOut;
    // Default to the NON-destructive path (unlock): only treat a key as absent on
    // a clean "no key" — never offer Setup just because a check failed, or "Generate
    // new" could overwrite an existing key and orphan the user's encrypted secrets.
    let hasServerKey = true;
    // "Couldn't check" is its own answer: the screen offers Retry, not Unlock,
    // because a passphrase typed now would only fail the same way.
    let checkFailed = false;
    let error: string | undefined;
    try {
      const dto = await api().getKeys();
      hasServerKey = dto !== null;
      // A key saved on this PC counts as unlocked only once it is known to be
      // this account's key on this service.
      if (!(await useSavedKey(dto))) {
        checkFailed = true;
        error = OFFLINE;
      }
    } catch (e) {
      checkFailed = true;
      error = cloudFailure(e);
    }
    // The session turned out to have ended while the key was being checked.
    if (!token) return signedOut;
    return {
      signedIn: true,
      hasServerKey,
      unlocked: dek !== null,
      checkFailed,
      // A key is waiting to be checked: nothing for the person to type.
      keySaved: dek === null && savedKey !== null,
      error,
    };
  });

  // First-ever: mint the DEK, wrap it by the passphrase + a recovery code, upload wrapped.
  ipcMain.handle(
    CHANNELS.cloudSetupKey,
    async (_e, passphrase: string): Promise<AuthResult & { recoveryCode?: string }> => {
      if (!token) return { ok: false, error: NOT_SIGNED_IN };
      if (!passphrase || passphrase.length < 8)
        return { ok: false, error: "Use a passphrase of at least 8 characters." };
      try {
        // Never overwrite an existing key — that would orphan already-synced secrets.
        if (await api().getKeys()) {
          return {
            ok: false,
            error: "You already have a sync key — unlock with your passphrase or recovery code.",
          };
        }
        const setup = await createKeyMaterial(passphrase);
        const made = toKeyDTO(setup.material);
        await api().putKeys(made);
        keepKey(setup.dek, made, await whoAmI());
        void doSync();
        return { ok: true, recoveryCode: setup.recoveryCode };
      } catch (e) {
        return { ok: false, error: cloudFailure(e) };
      }
    },
  );

  // New device: unwrap the DEK with the sync passphrase.
  ipcMain.handle(CHANNELS.cloudUnlock, async (_e, passphrase: string): Promise<UnlockResult> => {
    try {
      const dto = await api().getKeys();
      if (!dto)
        return {
          ok: false,
          error: "There's no sync passphrase on this account yet. Go back and set one.",
        };
      const r = await unlockWithPassphrase(fromKeyDTO(dto), passphrase);
      if (!r.ok) return { ok: false, mismatch: true, error: "That passphrase didn't match." };
      keepKey(r.value, dto, await whoAmI());
      void doSync();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: cloudFailure(e) };
    }
  });

  // Forgot the passphrase: unwrap with the recovery code.
  ipcMain.handle(CHANNELS.cloudUnlockRecovery, async (_e, code: string): Promise<UnlockResult> => {
    try {
      const dto = await api().getKeys();
      if (!dto)
        return {
          ok: false,
          error: "There's no sync passphrase on this account yet. Go back and set one.",
        };
      const r = await unlockWithRecovery(fromKeyDTO(dto), code);
      if (!r.ok) {
        return { ok: false, mismatch: true, error: "That recovery code didn't match." };
      }
      keepKey(r.value, dto, await whoAmI());
      void doSync();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: cloudFailure(e) };
    }
  });

  // Set a NEW passphrase for the already-unlocked DEK (used after recovery).
  // Re-wraps the same DEK — secrets stay decryptable, recovery code unchanged.
  ipcMain.handle(
    CHANNELS.cloudResetPassphrase,
    async (_e, newPass: string): Promise<AuthResult> => {
      if (!token || !dek)
        return { ok: false, error: "Unlock with your passphrase or recovery code first." };
      if (!newPass || newPass.length < 8)
        return { ok: false, error: "Use a passphrase of at least 8 characters." };
      try {
        const dto = await api().getKeys();
        if (!dto)
          return { ok: false, error: "There's no sync passphrase on this account to change." };
        const updated = await rewrapWithPassphrase(fromKeyDTO(dto), dek, newPass);
        await api().putKeys(toKeyDTO(updated));
        return { ok: true };
      } catch (e) {
        return { ok: false, error: cloudFailure(e) };
      }
    },
  );

  // ── Two-factor (TOTP) ──────────────────────────────────────────────────────
  // Complete a sign-in second factor: replay the pending cookie, get the token.
  ipcMain.handle(CHANNELS.cloudVerifyTotp, (_e, code: string) =>
    verifySecondFactor(
      "verify-totp",
      code,
      "That code didn't match. Try the next one your app shows.",
    ),
  );

  // Lost the authenticator: one of the backup codes issued at setup works once.
  ipcMain.handle(CHANNELS.cloudVerifyBackupCode, (_e, code: string) =>
    verifySecondFactor(
      "verify-backup-code",
      code,
      "That backup code didn't match, or has already been used.",
    ),
  );

  // Begin enrollment: returns the TOTP URI (for a QR) + one-time backup codes.
  ipcMain.handle(
    CHANNELS.cloudEnable2FA,
    async (
      _e,
      password: string,
    ): Promise<AuthResult & { totpURI?: string; backupCodes?: string[] }> => {
      if (!token) return { ok: false, error: NOT_SIGNED_IN };
      try {
        const res = await apiFetch(`${API_BASE}/api/auth/two-factor/enable`, {
          method: "POST",
          signal: timeout(),
          headers: {
            "content-type": "application/json",
            Origin: ORIGIN,
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ password }),
        });
        const d = (await res.json().catch(() => ({}))) as {
          message?: string;
          totpURI?: string;
          backupCodes?: string[];
        };
        if (!res.ok)
          return {
            ok: false,
            error: httpFailure(
              res.status,
              d.message,
              "Couldn't start two-factor setup. Check your password and try again.",
            ),
          };
        captureToken(res);
        return { ok: true, totpURI: d.totpURI, backupCodes: d.backupCodes };
      } catch (e) {
        return { ok: false, error: cloudFailure(e) };
      }
    },
  );

  // Confirm enrollment with a code from the authenticator app.
  ipcMain.handle(CHANNELS.cloudVerify2FASetup, async (_e, code: string): Promise<AuthResult> => {
    if (!token) return { ok: false, error: NOT_SIGNED_IN };
    try {
      const res = await apiFetch(`${API_BASE}/api/auth/two-factor/verify-totp`, {
        method: "POST",
        signal: timeout(),
        headers: {
          "content-type": "application/json",
          Origin: ORIGIN,
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ code }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { message?: string };
        return {
          ok: false,
          error: httpFailure(
            res.status,
            d.message,
            "That code didn't match. Try the next one your app shows.",
          ),
        };
      }
      captureToken(res); // enabling 2FA rotates the session token
      return { ok: true };
    } catch (e) {
      return { ok: false, error: cloudFailure(e) };
    }
  });

  // Turn two-factor off (requires the password).
  ipcMain.handle(CHANNELS.cloudDisable2FA, async (_e, password: string): Promise<AuthResult> => {
    if (!token) return { ok: false, error: NOT_SIGNED_IN };
    try {
      const res = await apiFetch(`${API_BASE}/api/auth/two-factor/disable`, {
        method: "POST",
        signal: timeout(),
        headers: {
          "content-type": "application/json",
          Origin: ORIGIN,
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { message?: string };
        return {
          ok: false,
          error: httpFailure(
            res.status,
            d.message,
            "Couldn't turn off two-factor. Check your password and try again.",
          ),
        };
      }
      captureToken(res);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: cloudFailure(e) };
    }
  });

  // The Account screen's calls: an exact list, made with the token kept here.
  ipcMain.handle(CHANNELS.cloudAccountCall, (_e, method: unknown, path: unknown, body: unknown) =>
    accountCall(
      {
        apiBase: API_BASE,
        fetch: (input, init) => apiFetch(input, init),
        token: () => token,
        keepToken: (replaced) => {
          token = replaced;
          saveToken(replaced);
        },
        endSession,
        timeout,
      },
      method,
      path,
      body,
    ),
  );

  // Manual / post-save sync trigger. Returns the report, or null if not ready.
  ipcMain.handle(CHANNELS.cloudSyncNow, () => doSync());

  // Social: run the provider OAuth in an in-app window, capture the session.
  ipcMain.handle(CHANNELS.cloudSignInSocial, (_e, provider: string) => runSocialSignIn(provider));

  // Give up waiting on the browser: closes the loopback listener.
  ipcMain.handle(CHANNELS.cloudCancelSocial, (): { ok: boolean } => {
    cancelSocialSignIn?.();
    return { ok: true };
  });

  // Request a password-reset email (link lands on the Worker /reset-password page).
  ipcMain.handle(
    CHANNELS.cloudRequestPasswordReset,
    async (_e, email: string): Promise<AuthResult> => {
      try {
        const res = await apiFetch(`${API_BASE}/api/auth/request-password-reset`, {
          method: "POST",
          signal: timeout(),
          headers: { "content-type": "application/json", Origin: ORIGIN },
          body: JSON.stringify({ email, redirectTo: `${API_BASE}/reset-password` }),
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { message?: string };
          return {
            ok: false,
            error: httpFailure(
              res.status,
              d.message,
              "Couldn't send the reset email. Check the address and try again.",
            ),
          };
        }
        return { ok: true };
      } catch (e) {
        return { ok: false, error: cloudFailure(e) };
      }
    },
  );

  // Resend the email-verification link.
  ipcMain.handle(
    CHANNELS.cloudResendVerification,
    async (_e, email: string): Promise<AuthResult> => {
      try {
        const res = await apiFetch(`${API_BASE}/api/auth/send-verification-email`, {
          method: "POST",
          signal: timeout(),
          headers: { "content-type": "application/json", Origin: ORIGIN },
          body: JSON.stringify({ email, callbackURL: "/verified" }),
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { message?: string };
          return {
            ok: false,
            error: httpFailure(
              res.status,
              d.message,
              "Couldn't resend the email. Wait a minute, then try again.",
            ),
          };
        }
        return { ok: true };
      } catch (e) {
        return { ok: false, error: cloudFailure(e) };
      }
    },
  );
}
