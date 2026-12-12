// The account space's way to the account from a page the API serves: calls to
// its own address, carrying the browser's sign-in cookie.
import {
  AccountError,
  type AccountPort,
  type AddPasskeyResult,
  type ChangeEmailResult,
  type Overview,
  type RemovePasskeyResult,
  type TwoFactorSetup,
} from "./port";

/** The parts of the browser this reads; a test hands in its own. */
export interface PortWindow {
  fetch: typeof fetch;
  PublicKeyCredential?: {
    parseCreationOptionsFromJSON?: (options: unknown) => unknown;
  };
  navigator: {
    credentials?: {
      create(options: { publicKey: unknown }): Promise<{ toJSON(): unknown } | null>;
    };
  };
}

function failure(status: number): AccountError {
  if (status === 401) return new AccountError("signed-out");
  if (status === 429) return new AccountError("busy");
  return new AccountError(status >= 500 ? "offline" : "refused");
}

/** The server's words for a refusal the person can put right. */
const FIXABLE = new Set([
  "wrong_password",
  "stale",
  "last_way_in",
  "weak",
  "invalid_email",
  "same_email",
  "INVALID_PASSWORD",
  "PASSWORD_TOO_SHORT",
  "PASSWORD_TOO_LONG",
  // A wrong authenticator code. The account system answers it 401, which is
  // not the sign-in ending.
  "INVALID_CODE",
]);

export function httpPort(win: PortWindow = window as unknown as PortWindow): AccountPort {
  async function call(path: string, body?: unknown): Promise<Response> {
    try {
      return await win.fetch(path, {
        method: body === undefined ? "GET" : "POST",
        credentials: "same-origin",
        ...(body === undefined
          ? {}
          : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
    } catch {
      throw new AccountError("offline");
    }
  }

  async function done(path: string, body: unknown): Promise<void> {
    const res = await call(path, body);
    if (!res.ok) throw failure(res.status);
  }

  /**
   * A change the server can turn down for a reason the person can fix. Gives
   * null when it went through and the server's word for why when it did not:
   * `error` from this API's own calls, `code` from the account system's.
   */
  async function attempt(
    path: string,
    body: unknown,
  ): Promise<{ reason: string | null; data: Record<string, unknown> }> {
    const res = await call(path, body);
    const data = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (res.ok) return { reason: null, data };
    const reason = typeof data.error === "string" ? data.error : data.code;
    if (typeof reason === "string" && FIXABLE.has(reason)) return { reason, data };
    throw failure(res.status);
  }

  /** The password-guarded two-factor calls: wrong password, or what came back. */
  async function guarded(
    path: string,
    password: string,
  ): Promise<Record<string, unknown> | "wrong"> {
    const { reason, data } = await attempt(path, { password });
    return reason ? "wrong" : data;
  }

  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

  const canMakePasskeys = (): boolean =>
    !!(win.PublicKeyCredential?.parseCreationOptionsFromJSON && win.navigator.credentials);

  async function addPasskey(): Promise<AddPasskeyResult> {
    const parse = win.PublicKeyCredential?.parseCreationOptionsFromJSON;
    const credentials = win.navigator.credentials;
    if (!parse || !credentials) throw new AccountError("refused");
    // 403 is the server's word for a sign-in too old to add a passkey from.
    const refusedBy = (status: number): AddPasskeyResult => {
      if (status === 403) return "stale";
      throw failure(status);
    };
    const options = await call(
      "/api/auth/passkey/generate-register-options?authenticatorAttachment=platform",
    );
    if (!options.ok) return refusedBy(options.status);
    let made: { toJSON(): unknown } | null;
    try {
      made = await credentials.create({
        publicKey: parse.call(win.PublicKeyCredential, await options.json()),
      });
    } catch (error) {
      return (error as { name?: string } | null)?.name === "InvalidStateError" ? "have" : "stopped";
    }
    if (!made) return "stopped";
    const saved = await call("/api/auth/passkey/verify-registration", { response: made.toJSON() });
    return saved.ok ? "added" : refusedBy(saved.status);
  }

  return {
    async overview(): Promise<Overview> {
      const res = await call("/api/account/overview");
      if (!res.ok) throw failure(res.status);
      return (await res.json()) as Overview;
    },
    canMakePasskeys,
    addPasskey,
    async removePasskey(id, password): Promise<RemovePasskeyResult> {
      const { reason } = await attempt("/api/account/passkeys/remove", { id, password });
      if (reason === "wrong_password") return "wrong";
      if (reason === "stale") return "stale";
      return reason === "last_way_in" ? "last" : "removed";
    },
    async changeEmail(next, password): Promise<ChangeEmailResult> {
      const { reason } = await attempt("/api/account/email/change", { newEmail: next, password });
      if (reason === "wrong_password") return "wrong";
      if (reason === "stale") return "stale";
      if (reason === "same_email") return "same";
      return reason ? "invalid" : "sent";
    },
    async changePassword(current, next) {
      const { reason } = await attempt("/api/auth/change-password", {
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: true,
      });
      if (reason === "INVALID_PASSWORD") return "wrong";
      return reason ? "weak" : "changed";
    },
    async setPassword(next) {
      const { reason } = await attempt("/api/account/password/set", { newPassword: next });
      if (reason === "stale") return "stale";
      return reason ? "weak" : "set";
    },
    async startTwoFactor(password): Promise<TwoFactorSetup | "wrong"> {
      const data = await guarded("/api/auth/two-factor/enable", password);
      if (data === "wrong") return "wrong";
      if (typeof data.totpURI !== "string") throw new AccountError("offline");
      return { uri: data.totpURI, backupCodes: strings(data.backupCodes) };
    },
    async confirmTwoFactor(code) {
      const { reason } = await attempt("/api/auth/two-factor/verify-totp", { code });
      return reason ? "wrong" : "on";
    },
    async stopTwoFactor(password) {
      return (await guarded("/api/auth/two-factor/disable", password)) === "wrong"
        ? "wrong"
        : "off";
    },
    async newBackupCodes(password) {
      const data = await guarded("/api/auth/two-factor/generate-backup-codes", password);
      return data === "wrong" ? "wrong" : strings(data.backupCodes);
    },
    endSignIn: (id) => done("/api/account/sign-ins/end", { id }),
    endOtherSignIns: () => done("/api/account/sign-ins/end-others", {}),
    signOut: () => done("/api/auth/sign-out", {}),
  };
}
