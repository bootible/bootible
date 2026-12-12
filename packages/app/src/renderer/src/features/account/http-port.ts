// The account space's way to the account from a page the API serves: calls to
// its own address, carrying the browser's sign-in cookie.
import { AccountError, type AccountPort, type AddPasskeyResult, type Overview } from "./port";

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
    removePasskey: (id) => done("/api/auth/passkey/delete-passkey", { id }),
    endSignIn: (id) => done("/api/account/sign-ins/end", { id }),
    endOtherSignIns: () => done("/api/account/sign-ins/end-others", {}),
    signOut: () => done("/api/auth/sign-out", {}),
  };
}
