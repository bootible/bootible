import { describe, expect, it } from "vitest";
import { httpPort, type PortWindow } from "./http-port";
import { AccountError } from "./port";

type Answer = { status: number; body?: unknown } | "down";
type Prompt = { gives: unknown } | { stops: string } | "none";

function browser(answers: Answer[], prompt: Prompt = { gives: { id: "cred-1" } }) {
  const calls: { url: string; method: string; body: unknown; credentials: unknown }[] = [];
  const win: PortWindow = {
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
  return { port: httpPort(win), calls };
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
    const { port, calls } = browser([ok, ok, ok, ok]);
    await port.removePasskey("pk-1");
    await port.endSignIn("s-1");
    await port.endOtherSignIns();
    await port.signOut();
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ["POST", "/api/auth/passkey/delete-passkey", { id: "pk-1" }],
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
