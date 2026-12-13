import { createKeyMaterial, type KdfParams } from "@bootible/core/cloud-crypto";
import { describe, expect, it } from "vitest";
import { ACCOUNT_CALLS, allowedAccountCall } from "../../../../main/account";
import { type AccountBridge, appPort } from "./app-port";
import { AccountError, type AccountPort } from "./port";

type Answer = { status: number; body?: unknown } | "throws";

// Light KDF so the suite is fast; the scheme is the same, only the cost differs.
const FAST: KdfParams = { memorySize: 1024, iterations: 1, parallelism: 1 };

/** The stored key as GET /api/keys gives it, locked by `passphrase`. */
async function storedKey(passphrase: string) {
  const { material } = await createKeyMaterial(passphrase, FAST);
  return {
    kdf: material.kdf,
    params_json: JSON.stringify(material.params),
    passphrase_salt: material.passphraseSalt,
    recovery_salt: material.recoverySalt,
    wrapped_by_passphrase: material.wrappedByPassphrase,
    wrapped_by_recovery: material.wrappedByRecovery,
    updated_at: 1000,
  };
}

/** The app's bridge, answering in turn, with a record of what was asked. */
function app(answers: Answer[] = []) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  let signedOut = 0;
  const bridge: AccountBridge = {
    async accountCall(method, path, body) {
      calls.push({ method, path, body });
      const answer = answers[calls.length - 1] ?? { status: 200, body: {} };
      if (answer === "throws") throw new Error("ipc");
      return { status: answer.status, body: answer.body ?? {} };
    },
    async signOut() {
      signedOut++;
      return { ok: true };
    },
    async openAccountPage() {
      return true;
    },
  };
  return { port: appPort(bridge), calls, signedOut: () => signedOut };
}

const kind = (work: Promise<unknown>) =>
  work.then(
    () => "no error",
    (error) => (error instanceof AccountError ? error.kind : `other: ${String(error)}`),
  );

describe("the account space's calls from the app", () => {
  it("reads the overview through the main process", async () => {
    const overview = { email: "u@example.com" };
    const a = app([{ status: 200, body: overview }]);
    expect(await a.port.overview()).toEqual(overview);
    expect(a.calls).toEqual([{ method: "GET", path: "/api/account/overview", body: undefined }]);
  });

  it("sends a change's body as it is, and reads the server's reason", async () => {
    const a = app([{ status: 403, body: { error: "wrong_password" } }]);
    expect(await a.port.removePasskey("pk-1", "nope")).toBe("wrong");
    expect(a.calls).toEqual([
      {
        method: "POST",
        path: "/api/account/passkeys/remove",
        body: { id: "pk-1", password: "nope" },
      },
    ]);
  });

  it("deletes the account with DELETE", async () => {
    const a = app([{ status: 200, body: { ok: true } }]);
    expect(await a.port.deleteAccount("pw")).toBe("deleted");
    expect(a.calls).toEqual([{ method: "DELETE", path: "/api/account", body: { password: "pw" } }]);
  });

  it.each([
    [{ status: 0 }, "offline"],
    ["throws", "offline"],
    [{ status: 401 }, "signed-out"],
    [{ status: 429 }, "busy"],
    [{ status: 400, body: { error: "not_allowed" } }, "refused"],
  ] as const)("turns %o into %s", async (answer, expected) => {
    expect(await kind(app([answer]).port.overview())).toBe(expected);
  });

  it("takes a wrong authenticator code, answered 401, as a wrong code and not the sign-in ending", async () => {
    const a = app([{ status: 401, body: { code: "INVALID_CODE" } }]);
    expect(await a.port.confirmTwoFactor("000000")).toBe("wrong");
  });

  it("signs out through the app, which holds the sign-in", async () => {
    const a = app();
    await a.port.signOut();
    expect(a.signedOut()).toBe(1);
    expect(a.calls).toEqual([]);
  });

  it("offers no passkey, and refuses what needs a browser, without a call", async () => {
    const a = app();
    expect(a.port.canMakePasskeys()).toBe(false);
    expect(await kind(a.port.addPasskey())).toBe("refused");
    expect(await kind(a.port.linkProvider("github", "pw"))).toBe("refused");
    expect(a.calls).toEqual([]);
  });

  it("makes a new recovery code through the main process, sending only the wrapped key", async () => {
    const key = await storedKey("old passphrase");
    const a = app([
      { status: 200, body: key },
      { status: 200, body: {} },
    ]);
    const made = await a.port.newRecoveryCode("old passphrase");
    if (typeof made !== "object") throw new Error(`no code: ${made}`);
    expect(a.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /api/keys", "PUT /api/keys"]);
    const sent = a.calls[1]?.body as Record<string, unknown>;
    expect(sent).toMatchObject({
      passphrase_salt: key.passphrase_salt,
      wrapped_by_passphrase: key.wrapped_by_passphrase,
      expect_updated_at: 1000,
    });
    expect(sent.wrapped_by_recovery).not.toBe(key.wrapped_by_recovery);
    const wire = JSON.stringify(a.calls);
    expect(wire).not.toContain("old passphrase");
    expect(wire).not.toContain(made.code);
  });

  it("asks only for calls the main process allows", async () => {
    // The first call reads the stored key, so the new code can be saved.
    const a = app([{ status: 200, body: await storedKey("pw") }]);
    const each: ((port: AccountPort) => Promise<unknown>)[] = [
      (p) => p.newRecoveryCode("pw"),
      (p) => p.overview(),
      (p) => p.removePasskey("id", "pw"),
      (p) => p.changeEmail("n@example.com", "pw"),
      (p) => p.changePassword("a", "b"),
      (p) => p.setPassword("b"),
      (p) => p.startTwoFactor("pw"),
      (p) => p.confirmTwoFactor("123456"),
      (p) => p.stopTwoFactor("pw"),
      (p) => p.newBackupCodes("pw"),
      (p) => p.unlinkProvider("github", "pw"),
      (p) => p.deleteAccount("pw"),
      (p) => p.endSignIn("s-1"),
      (p) => p.endOtherSignIns(),
    ];
    for (const use of each) await use(a.port).catch(() => {});
    // The new recovery code reads the key and saves it: two calls.
    expect(a.calls).toHaveLength(each.length + 1);
    for (const call of a.calls) {
      expect(allowedAccountCall(call.method, call.path), `${call.method} ${call.path}`).toBe(true);
    }
    // And the list allows nothing the screen does not use.
    expect(new Set(a.calls.map((c) => `${c.method} ${c.path}`))).toEqual(new Set(ACCOUNT_CALLS));
  });
});
