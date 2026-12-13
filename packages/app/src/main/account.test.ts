import type { KeyMaterialDTO } from "@bootible/core";
import { describe, expect, it } from "vitest";
import { ACCOUNT_CALLS, type AccountCallDeps, accountCall, allowedAccountCall } from "./account";

const BASE = "https://api.example.test";

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  redirect: unknown;
}

/** The service, answering one way, with a record of what reached it. */
function service(answer: () => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const sent: Sent[] = [];
  const state = { token: "tok-1" as string | null, ended: 0, keys: [] as KeyMaterialDTO[] };
  const deps: AccountCallDeps = {
    apiBase: BASE,
    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      sent.push({
        url: String(input),
        method: init.method ?? "GET",
        headers: Object.fromEntries(new Headers(init.headers)),
        body: init.body as string | undefined,
        redirect: init.redirect,
      });
      return answer();
    }) as typeof fetch,
    token: () => state.token,
    keepToken: (token) => {
      state.token = token;
    },
    endSession: () => {
      state.ended++;
      state.token = null;
    },
    keysReplaced: (dto) => {
      state.keys.push(dto);
    },
    timeout: () => AbortSignal.timeout(1000),
  };
  return { deps, sent, state };
}

describe("what the Account screen may ask for", () => {
  it.each([
    ["a path that is not listed", "GET", "/api/profiles"],
    ["the stored key by another method", "POST", "/api/keys"],
    ["removing the stored key", "DELETE", "/api/keys"],
    ["signing in", "POST", "/api/auth/sign-in/email"],
    ["a listed path with another method", "POST", "/api/account/overview"],
    ["deleting by another path", "DELETE", "/api/account/overview"],
    ["a listed method on a path it is not listed for", "PUT", "/api/account"],
    ["a method that is not GET, POST, PUT or DELETE", "PATCH", "/api/keys"],
    ["a method in other letters", "get", "/api/account/overview"],
    ["a dot segment", "GET", "/api/account/../account/overview"],
    ["a dot segment out to another path", "GET", "/api/account/overview/../../profiles"],
    ["an encoded slash", "GET", "/api/account%2Foverview"],
    ["an encoded dot segment", "GET", "/api/account/%2e%2e/account/overview"],
    ["a query", "GET", "/api/account/overview?x=1"],
    ["a fragment", "GET", "/api/account/overview#x"],
    ["a trailing slash", "GET", "/api/account/overview/"],
    ["another host", "GET", "https://evil.example/api/account/overview"],
    ["another host, without a scheme", "GET", "//evil.example/api/account/overview"],
    ["a backslash host", "GET", "\\\\evil.example/api/account/overview"],
    ["a path with no leading slash", "GET", "api/account/overview"],
    ["a space around it", "GET", " /api/account/overview"],
    ["nothing", "GET", ""],
  ])("refuses %s without calling the service", async (_name, method, path) => {
    const s = service();
    expect(allowedAccountCall(method, path)).toBe(false);
    expect(await accountCall(s.deps, method, path, {})).toEqual({
      status: 400,
      body: { error: "not_allowed" },
    });
    expect(s.sent).toEqual([]);
  });

  it.each([
    [undefined, "/api/account/overview"],
    ["GET", undefined],
    ["GET", ["/api/account/overview"]],
    [{ toString: (): string => "GET" }, "/api/account/overview"],
    ["GET", { toString: (): string => "/api/account/overview" }],
  ])("refuses a method or path that is not text (%o, %o)", async (method, path) => {
    const s = service();
    expect((await accountCall(s.deps, method, path, {})).status).toBe(400);
    expect(s.sent).toEqual([]);
  });

  it("lists only GET, POST, PUT and DELETE calls under /api/account, /api/auth and /api/keys", () => {
    for (const call of ACCOUNT_CALLS) {
      expect(call).toMatch(/^(GET|POST|PUT|DELETE) \/api\/(account|auth|keys)(\/[a-z-]+)*$/);
    }
  });

  it("refuses a body too large to be a real one", async () => {
    const s = service();
    const res = await accountCall(s.deps, "POST", "/api/account/email/change", {
      newEmail: "x".repeat(300_000),
    });
    expect(res.status).toBe(400);
    expect(s.sent).toEqual([]);
  });
});

describe("a call the Account screen may make", () => {
  it("goes to the app's own API base with the bearer token, and gives back status and answer", async () => {
    const s = service(() => Response.json({ email: "u@example.com" }));
    expect(await accountCall(s.deps, "GET", "/api/account/overview", undefined)).toEqual({
      status: 200,
      body: { email: "u@example.com" },
    });
    expect(s.sent).toEqual([
      {
        url: `${BASE}/api/account/overview`,
        method: "GET",
        headers: { authorization: "Bearer tok-1", origin: BASE },
        body: undefined,
        redirect: "error",
      },
    ]);
  });

  it("sends a change's body as JSON", async () => {
    const s = service();
    await accountCall(s.deps, "POST", "/api/account/sign-ins/end", { id: "s-1" });
    expect(s.sent[0]?.body).toBe('{"id":"s-1"}');
    expect(s.sent[0]?.headers["content-type"]).toBe("application/json");
  });

  it("answers 401 without calling when nobody is signed in", async () => {
    const s = service();
    s.state.token = null;
    expect(await accountCall(s.deps, "GET", "/api/account/overview", undefined)).toEqual({
      status: 401,
      body: { error: "unauthorized" },
    });
    expect(s.sent).toEqual([]);
  });

  it("passes a 401 from the service through, and keeps the token it has", async () => {
    const s = service(() => Response.json({ code: "INVALID_CODE" }, { status: 401 }));
    expect(
      await accountCall(s.deps, "POST", "/api/auth/two-factor/verify-totp", { code: "000000" }),
    ).toEqual({ status: 401, body: { code: "INVALID_CODE" } });
    expect(s.state.token).toBe("tok-1");
    expect(s.state.ended).toBe(0);
  });

  it("passes a refusal through with the service's reason", async () => {
    const s = service(() => Response.json({ error: "wrong_password" }, { status: 403 }));
    expect(
      await accountCall(s.deps, "POST", "/api/account/passkeys/remove", { id: "p", password: "x" }),
    ).toEqual({ status: 403, body: { error: "wrong_password" } });
  });

  it("keeps a replaced token, uses it next, and never hands it to the screen", async () => {
    const s = service(() =>
      Response.json(
        { token: "tok-2", user: { id: "u1" } },
        { headers: { "set-auth-token": "tok-2" } },
      ),
    );
    const res = await accountCall(s.deps, "POST", "/api/auth/change-password", {
      currentPassword: "a",
      newPassword: "b",
    });
    expect(res).toEqual({ status: 200, body: { user: { id: "u1" } } });
    expect(JSON.stringify(res)).not.toContain("tok-");
    expect(s.state.token).toBe("tok-2");
    await accountCall(s.deps, "GET", "/api/account/overview", undefined);
    expect(s.sent[1]?.headers.authorization).toBe("Bearer tok-2");
  });

  it("does not take a token from a call that was turned down", async () => {
    const s = service(() =>
      Response.json({ error: "x" }, { status: 403, headers: { "set-auth-token": "tok-evil" } }),
    );
    await accountCall(s.deps, "POST", "/api/auth/two-factor/disable", { password: "x" });
    expect(s.state.token).toBe("tok-1");
  });

  it("ends the session here once the account is deleted, and not when deleting was refused", async () => {
    const refusedDelete = service(() =>
      Response.json({ error: "wrong_password" }, { status: 403 }),
    );
    await accountCall(refusedDelete.deps, "DELETE", "/api/account", { password: "x" });
    expect(refusedDelete.state.ended).toBe(0);

    const s = service();
    expect(await accountCall(s.deps, "DELETE", "/api/account", { password: "p" })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(s.sent[0]?.body).toBe('{"password":"p"}');
    expect(s.state.ended).toBe(1);
  });

  it("says the stored key was saved again, as sent, and only when the service took it", async () => {
    const key = {
      kdf: "argon2id",
      params_json: "{}",
      passphrase_salt: "ps",
      recovery_salt: "rs-new",
      wrapped_by_passphrase: "wp",
      wrapped_by_recovery: "wr-new",
      expect_updated_at: 5,
    };
    const moved = service(() => Response.json({ error: "moved" }, { status: 409 }));
    await accountCall(moved.deps, "PUT", "/api/keys", key);
    expect(moved.state.keys).toEqual([]);

    const s = service();
    expect((await accountCall(s.deps, "PUT", "/api/keys", key)).status).toBe(200);
    expect(s.sent[0]).toMatchObject({ url: `${BASE}/api/keys`, method: "PUT" });
    expect(s.state.keys).toEqual([key]);

    // Reading it says nothing.
    await accountCall(s.deps, "GET", "/api/keys", undefined);
    expect(s.state.keys).toHaveLength(1);
  });

  it("answers status 0 when the service can't be reached", async () => {
    const s = service(() => {
      throw new TypeError("fetch failed");
    });
    expect(await accountCall(s.deps, "GET", "/api/account/overview", undefined)).toEqual({
      status: 0,
      body: null,
    });
    expect(s.state.token).toBe("tok-1");
  });

  it("gives an answer that is not JSON as nothing, with its status", async () => {
    const s = service(() => new Response("<html>bad gateway</html>", { status: 502 }));
    expect(await accountCall(s.deps, "GET", "/api/account/overview", undefined)).toEqual({
      status: 502,
      body: null,
    });
  });
});
