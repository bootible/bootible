import { describe, expect, it } from "vitest";
import { emailChangeReturn, httpPort, type PortWindow, providerReturn } from "./http-port";
import { AccountError } from "./port";

type Answer = { status: number; body?: unknown } | "down";
type Prompt = { gives: unknown } | { stops: string } | "none";

function browser(answers: Answer[], prompt: Prompt = { gives: { id: "cred-1" } }) {
  const calls: { url: string; method: string; body: unknown; credentials: unknown }[] = [];
  /** The addresses the page was sent to, and what it kept for the way back. */
  const went: string[] = [];
  const kept = new Map<string, string>();
  const win: PortWindow = {
    location: {
      pathname: "/account",
      search: "",
      hash: "",
      assign: (url) => {
        went.push(url);
      },
    },
    history: {
      replaceState: (_data, _unused, url) => {
        const to = new URL(url, "http://page.test");
        Object.assign(win.location, { pathname: to.pathname, search: to.search, hash: to.hash });
      },
    },
    sessionStorage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => {
        kept.set(key, value);
      },
      removeItem: (key) => {
        kept.delete(key);
      },
    },
    fetch: (async (url: string, init: RequestInit = {}) => {
      calls.push({
        url,
        method: init.method ?? "GET",
        body: init.body ? JSON.parse(init.body as string) : undefined,
        credentials: init.credentials,
      });
      const answer = answers[calls.length - 1] ?? { status: 500 };
      if (answer === "down") throw new TypeError("network");
      return {
        status: answer.status,
        ok: answer.status >= 200 && answer.status < 300,
        json: async () => answer.body ?? {},
      };
    }) as unknown as typeof fetch,
    navigator: {},
  };
  if (prompt !== "none") {
    win.PublicKeyCredential = { parseCreationOptionsFromJSON: (o) => ({ parsed: o }) };
    win.navigator.credentials = {
      create: async () => {
        if ("stops" in prompt) throw Object.assign(new Error(prompt.stops), { name: prompt.stops });
        return { toJSON: () => prompt.gives };
      },
    };
  }
  return { port: httpPort(win), calls, win, went, kept };
}

const kind = async (work: Promise<unknown>) =>
  work.then(
    () => "no error",
    (error) => (error instanceof AccountError ? error.kind : "some other error"),
  );

describe("the account space's calls from a page", () => {
  it("reads the overview from this address, with the sign-in cookie", async () => {
    const overview = { email: "u@example.com", canAddPasskey: true, passkeys: [], signIns: [] };
    const { port, calls } = browser([{ status: 200, body: overview }]);
    expect(await port.overview()).toEqual(overview);
    expect(calls).toEqual([
      { url: "/api/account/overview", method: "GET", body: undefined, credentials: "same-origin" },
    ]);
  });

  it.each([
    [401, "signed-out"],
    [429, "busy"],
    [503, "offline"],
    [404, "refused"],
  ] as const)("turns a %i into %s", async (status, expected) => {
    const { port } = browser([{ status }]);
    expect(await kind(port.overview())).toBe(expected);
  });

  it("calls an unreachable server offline", async () => {
    const { port } = browser(["down"]);
    expect(await kind(port.endOtherSignIns())).toBe("offline");
  });

  it("sends each change to its own address", async () => {
    const ok = { status: 200 };
    const { port, calls } = browser([ok, ok, ok]);
    await port.endSignIn("s-1");
    await port.endOtherSignIns();
    await port.signOut();
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ["POST", "/api/account/sign-ins/end", { id: "s-1" }],
      ["POST", "/api/account/sign-ins/end-others", {}],
      ["POST", "/api/auth/sign-out", {}],
    ]);
  });
});

describe("adding a passkey from a page", () => {
  it("can't where the browser has no way to make one", () => {
    expect(browser([], "none").port.canMakePasskeys()).toBe(false);
    expect(browser([]).port.canMakePasskeys()).toBe(true);
  });

  it("asks the server, then the device, then saves what the device made", async () => {
    const { port, calls } = browser([{ status: 200, body: { challenge: "c1" } }, { status: 200 }]);
    expect(await port.addPasskey()).toBe("added");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /api/auth/passkey/generate-register-options?authenticatorAttachment=platform",
      "POST /api/auth/passkey/verify-registration",
    ]);
    expect(calls[1]?.body).toEqual({ response: { id: "cred-1" } });
  });

  it("says the device already has one when the device says so", async () => {
    const { port } = browser([{ status: 200 }], { stops: "InvalidStateError" });
    expect(await port.addPasskey()).toBe("have");
  });

  it("says it stopped when the device's prompt is closed", async () => {
    const { port, calls } = browser([{ status: 200 }], { stops: "NotAllowedError" });
    expect(await port.addPasskey()).toBe("stopped");
    expect(calls).toHaveLength(1);
  });

  it("calls a sign-in too old for the server stale, at either step", async () => {
    expect(await browser([{ status: 403 }]).port.addPasskey()).toBe("stale");
    expect(await browser([{ status: 200 }, { status: 403 }]).port.addPasskey()).toBe("stale");
  });

  it("passes on any other refusal as a failure", async () => {
    expect(await kind(browser([{ status: 401 }]).port.addPasskey())).toBe("signed-out");
    expect(await kind(browser([{ status: 200 }, { status: 400 }]).port.addPasskey())).toBe(
      "refused",
    );
  });
});

describe("changes the server can turn down for a reason", () => {
  const no = (status: number, body: unknown) => ({ status, body });

  it.each([
    [no(200, { ok: true }), "removed"],
    [no(403, { error: "wrong_password" }), "wrong"],
    [no(403, { error: "stale" }), "stale"],
    [no(409, { error: "last_way_in" }), "last"],
  ] as const)("removing a passkey: %o is %s", async (answer, expected) => {
    const { port, calls } = browser([answer]);
    expect(await port.removePasskey("pk-1", "pw")).toBe(expected);
    expect(calls[0]).toMatchObject({
      url: "/api/account/passkeys/remove",
      body: { id: "pk-1", password: "pw" },
    });
  });

  it("removing a passkey: any other refusal is a failure", async () => {
    expect(await kind(browser([no(404, { error: "not_found" })]).port.removePasskey("x", ""))).toBe(
      "refused",
    );
    expect(await kind(browser([no(403, { error: "forbidden" })]).port.removePasskey("x", ""))).toBe(
      "refused",
    );
  });

  it("changing the password asks for every other sign-in to end", async () => {
    const { port, calls } = browser([{ status: 200 }]);
    expect(await port.changePassword("old", "new")).toBe("changed");
    expect(calls[0]).toMatchObject({
      url: "/api/auth/change-password",
      body: { currentPassword: "old", newPassword: "new", revokeOtherSessions: true },
    });
  });

  it.each([
    ["INVALID_PASSWORD", "wrong"],
    ["PASSWORD_TOO_SHORT", "weak"],
    ["PASSWORD_TOO_LONG", "weak"],
  ] as const)("changing the password: %s is %s", async (code, expected) => {
    expect(await browser([no(400, { code })]).port.changePassword("a", "b")).toBe(expected);
  });

  it.each([
    [no(200, { ok: true }), "set"],
    [no(400, { error: "weak" }), "weak"],
    [no(403, { error: "stale" }), "stale"],
  ] as const)("setting a password: %o is %s", async (answer, expected) => {
    const { port, calls } = browser([answer]);
    expect(await port.setPassword("new")).toBe(expected);
    expect(calls[0]).toMatchObject({
      url: "/api/account/password/set",
      body: { newPassword: "new" },
    });
  });

  it("starting two-factor gives the address to scan and the backup codes", async () => {
    const { port, calls } = browser([
      { status: 200, body: { totpURI: "otpauth://totp/x?secret=ABCD", backupCodes: ["a", "b"] } },
    ]);
    expect(await port.startTwoFactor("pw")).toEqual({
      uri: "otpauth://totp/x?secret=ABCD",
      backupCodes: ["a", "b"],
    });
    expect(calls[0]).toMatchObject({
      url: "/api/auth/two-factor/enable",
      body: { password: "pw" },
    });
  });

  it("a wrong password is wrong for each two-factor change", async () => {
    const wrong = no(400, { code: "INVALID_PASSWORD" });
    expect(await browser([wrong]).port.startTwoFactor("x")).toBe("wrong");
    expect(await browser([wrong]).port.stopTwoFactor("x")).toBe("wrong");
    expect(await browser([wrong]).port.newBackupCodes("x")).toBe("wrong");
  });

  it("a wrong code is wrong, though the server answers it 401", async () => {
    const { port, calls } = browser([no(401, { code: "INVALID_CODE" })]);
    expect(await port.confirmTwoFactor("000000")).toBe("wrong");
    expect(calls[0]).toMatchObject({
      url: "/api/auth/two-factor/verify-totp",
      body: { code: "000000" },
    });
  });

  it("a 401 with no such reason is still the sign-in ending", async () => {
    expect(await kind(browser([no(401, {})]).port.confirmTwoFactor("000000"))).toBe("signed-out");
    expect(await kind(browser([no(401, {})]).port.changePassword("a", "b"))).toBe("signed-out");
  });

  it("turning two-factor off and making new codes go to their own addresses", async () => {
    const { port, calls } = browser([
      { status: 200, body: { status: true } },
      { status: 200, body: { backupCodes: ["c"] } },
    ]);
    expect(await port.stopTwoFactor("pw")).toBe("off");
    expect(await port.newBackupCodes("pw")).toEqual(["c"]);
    expect(calls.map((c) => c.url)).toEqual([
      "/api/auth/two-factor/disable",
      "/api/auth/two-factor/generate-backup-codes",
    ]);
  });
});

describe("asking for a new email address from a page", () => {
  it.each([
    [{ status: 200, body: { ok: true } }, "sent"],
    [{ status: 403, body: { error: "wrong_password" } }, "wrong"],
    [{ status: 403, body: { error: "stale" } }, "stale"],
    [{ status: 400, body: { error: "invalid_email" } }, "invalid"],
    [{ status: 400, body: { error: "same_email" } }, "same"],
  ] as const)("%o is %s", async (answer, expected) => {
    const { port, calls } = browser([answer]);
    expect(await port.changeEmail("new@example.com", "pw")).toBe(expected);
    expect(calls[0]).toMatchObject({
      url: "/api/account/email/change",
      body: { newEmail: "new@example.com", password: "pw" },
    });
  });
});

describe("coming back from confirming a new email address", () => {
  it("is read from the address once, and taken off it", () => {
    const { win } = browser([]);
    win.location.search = "?changed=email";
    expect(emailChangeReturn(win)).toBe(true);
    expect(win.location.search).toBe("");
    expect(win.location.pathname).toBe("/account");
    // A reload says nothing.
    expect(emailChangeReturn(win)).toBe(false);
  });

  it.each([
    ["no query", ""],
    ["another value", "?changed=password"],
    ["the account system's error after it", "?changed=email?error=invalid_token"],
  ])("is not read from %s, and leaves the address alone", (_name, search) => {
    const { win } = browser([]);
    win.location.search = search;
    expect(emailChangeReturn(win)).toBe(false);
    expect(win.location.search).toBe(search);
  });
});

describe("linking and unlinking a provider from a page", () => {
  it("remembers which provider, then goes to the address the server gave", async () => {
    const { port, calls, win, went, kept } = browser([
      { status: 200, body: { url: "https://github.com/login/oauth/authorize?state=s" } },
    ]);
    expect(await port.linkProvider("github", "pw")).toBe("leaving");
    expect(calls[0]).toMatchObject({
      url: "/api/account/providers/link",
      body: { provider: "github", password: "pw" },
    });
    expect(went).toEqual(["https://github.com/login/oauth/authorize?state=s"]);
    expect(kept.get("bootible.account.linking")).toBe("github");

    // Back on the page with the provider's answer in the address.
    win.location.search = "?error=email_doesn%27t_match";
    win.location.hash = "#providers";
    expect(providerReturn(win)).toEqual({ provider: "github", error: "email_doesn't_match" });
    expect(win.location.search).toBe("");
    expect(kept.size).toBe(0);
    // Read once: a reload says nothing.
    expect(providerReturn(win)).toBeNull();
  });

  it("says nothing for an address this browser did not make the trip for", () => {
    const { win } = browser([]);
    win.location.search = "?error=email_doesn%27t_match";
    expect(providerReturn(win)).toBeNull();
    expect(win.location.search).toBe("?error=email_doesn%27t_match");
  });

  it("comes back with no error when the provider gave none", async () => {
    const { port, win } = browser([{ status: 200, body: { url: "https://example.test/go" } }]);
    await port.linkProvider("google", "");
    expect(providerReturn(win)).toEqual({ provider: "google", error: null });
  });

  it.each([
    [{ status: 403, body: { error: "wrong_password" } }, "wrong"],
    [{ status: 403, body: { error: "stale" } }, "stale"],
  ] as const)("stays put when linking answers %o", async (answer, expected) => {
    const { port, went, kept } = browser([answer]);
    expect(await port.linkProvider("github", "pw")).toBe(expected);
    expect(went).toEqual([]);
    expect(kept.size).toBe(0);
  });

  it("is a failure when the server gives no address to go to", async () => {
    const { port, went } = browser([{ status: 200, body: {} }]);
    expect(await kind(port.linkProvider("github", ""))).toBe("offline");
    expect(went).toEqual([]);
  });

  it.each([
    [{ status: 200, body: { ok: true } }, "unlinked"],
    [{ status: 403, body: { error: "wrong_password" } }, "wrong"],
    [{ status: 403, body: { error: "stale" } }, "stale"],
    [{ status: 409, body: { error: "last_way_in" } }, "last"],
  ] as const)("unlinking: %o is %s", async (answer, expected) => {
    const { port, calls } = browser([answer]);
    expect(await port.unlinkProvider("google", "pw")).toBe(expected);
    expect(calls[0]).toMatchObject({
      url: "/api/account/providers/unlink",
      body: { provider: "google", password: "pw" },
    });
  });
});

describe("deleting the account from a page", () => {
  it.each([
    [{ status: 200, body: { ok: true } }, "deleted"],
    [{ status: 403, body: { error: "wrong_password" } }, "wrong"],
    [{ status: 403, body: { error: "stale" } }, "stale"],
  ] as const)("%o is %s", async (answer, expected) => {
    const { port, calls } = browser([answer]);
    expect(await port.deleteAccount("pw")).toBe(expected);
    expect(calls).toEqual([
      {
        url: "/api/account",
        method: "DELETE",
        body: { password: "pw" },
        credentials: "same-origin",
      },
    ]);
  });

  it("is a failure, not a deletion, when the server fails", async () => {
    const { port } = browser([{ status: 500 }]);
    expect(await kind(port.deleteAccount("pw"))).toBe("offline");
  });
});

describe("the sync passphrase from a page", () => {
  it("reads and writes the key at this address, with the sign-in cookie", async () => {
    const { port, calls } = browser([{ status: 404 }]);
    expect(await port.changeSyncPassphrase({ passphrase: "old one here" }, "new one here")).toBe(
      "none",
    );
    expect(calls).toEqual([
      { url: "/api/keys", method: "GET", body: undefined, credentials: "same-origin" },
    ]);
  });

  it("is signed out when the sign-in has ended", async () => {
    const { port } = browser([{ status: 401 }]);
    expect(await kind(port.newRecoveryCode("old one here"))).toBe("signed-out");
  });
});
