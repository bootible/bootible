// @vitest-environment jsdom
import { isLinkPublicKey, newLinkKeyPair, sealForLink } from "@bootible/core/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLinkClient, type LinkClient, POLL_MS, qrAddress } from "./link";

// Saved passwords the phone sends after "Yes, allow" (design-web-signin.md,
// choice B). The handheld makes a one-time key, puts its public half in the QR
// code, and collects one bundle locked for it. Real keys and real sealing; only
// the network is stood in for.

const BASE = "https://api.test";
const ID = "0123456789abcdef0123456789abcdef";
const START = { id: ID, code: "7KQ2", secret: "the-secret", expiresAt: 600_000 };
const APPROVED = { state: "approved", token: "tok-1", expiresAt: 3_600_000 };
const PASSWORDS = { p1: { sunshinePass: "correct horse" }, p2: { sunshinePass: "battery" } };

type Answer = Response | Error;
const reply = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

/** The API as the handheld calls it. Answers for the bundle are given in turn
 *  and can be added as the test goes, once the client's key is known. */
function server(...bundle: Answer[]) {
  const queue = [...bundle];
  const calls: { url: string; init?: RequestInit }[] = [];
  const get = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const address = String(url);
    calls.push({ url: address, init });
    if (address === `${BASE}/api/link`) return reply(200, START);
    if (address === `${BASE}/api/link/${ID}`) return reply(200, APPROVED);
    const next = queue.shift();
    if (!next) throw new Error("no more scripted answers");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return {
    get,
    calls,
    then: (...more: Answer[]) => queue.push(...more),
    asked: () => calls.filter((c) => c.url === `${BASE}/api/link/${ID}/secrets`),
  };
}

/** Crypto answers in real time and the timers here are stood in for: wait for both. */
async function settle(check: () => void): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      check();
      return;
    } catch (error) {
      if (tries > 400) throw error;
      await new Promise((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(0);
    }
  }
}

/** Lets anything still on its way finish, so "no more requests" means it. */
async function quiet(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(0);
  }
}

async function approved(api: ReturnType<typeof server>): Promise<LinkClient> {
  const client = createLinkClient(BASE, api.get, () => Date.now());
  await client.start(() => {});
  await vi.advanceTimersByTimeAsync(POLL_MS);
  expect(client.signedIn()).toBe(true);
  return client;
}

const sealed = async (key: string, passwords: Record<string, { sunshinePass: string }>) =>
  reply(200, await sealForLink(key, ID, passwords));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(0);
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the handheld's one-time key", () => {
  it("is made with each request and rides after the # of the QR address", async () => {
    const client = createLinkClient(BASE, server().get, () => Date.now());
    expect(client.key?.()).toBeNull();
    await client.start(() => {});
    const key = client.key?.() as string;
    expect(isLinkPublicKey(key)).toBe(true);
    expect(qrAddress("https://bootible.dev", ID, key)).toBe(
      `https://bootible.dev/l/${ID}#k=${key}`,
    );
    expect(qrAddress("https://bootible.dev", ID)).toBe(`https://bootible.dev/l/${ID}`);

    await client.start(() => {});
    expect(isLinkPublicKey(client.key?.())).toBe(true);
    expect(client.key?.()).not.toBe(key);
  });

  it("is never sent to the server", async () => {
    const api = server(reply(204));
    const client = await approved(api);
    client.collectPasswords?.(() => {});
    await settle(() => expect(api.asked()).toHaveLength(1));
    expect(JSON.stringify(api.calls)).not.toContain(client.key?.() as string);
  });
});

describe("collecting saved passwords", () => {
  it("asks for nothing until it is told to", async () => {
    const api = server();
    await approved(api);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(api.asked()).toHaveLength(0);
  });

  it("asks every 3 seconds until they come, opens them, and stops", async () => {
    const api = server(reply(204), reply(204));
    const client = await approved(api);
    const arrive = vi.fn();
    client.collectPasswords?.(arrive);
    await settle(() => expect(api.asked()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(POLL_MS - 1);
    expect(api.asked()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle(() => expect(api.asked()).toHaveLength(2));
    expect(arrive).not.toHaveBeenCalled();
    expect(client.hasPasswords?.()).toBe(false);
    expect(client.password?.("p1")).toBeNull();

    api.then(await sealed(client.key?.() as string, PASSWORDS));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settle(() => expect(arrive).toHaveBeenCalledTimes(1));
    expect(client.hasPasswords?.()).toBe(true);
    expect(client.password?.("p1")).toBe("correct horse");
    expect(client.password?.("p2")).toBe("battery");
    expect(client.password?.("another")).toBeNull();

    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    await quiet();
    expect(api.asked()).toHaveLength(3);
  });

  it("shows the request's secret, and sends no cookies", async () => {
    const api = server(reply(204));
    const client = await approved(api);
    client.collectPasswords?.(() => {});
    await settle(() => expect(api.asked()).toHaveLength(1));
    const init = api.asked()[0]?.init;
    expect(new Headers(init?.headers).get("X-Link-Secret")).toBe("the-secret");
    expect(init?.credentials).toBe("omit");
    expect(api.asked()[0]?.url).not.toContain("the-secret");
  });

  it("stops when the phone says none are coming", async () => {
    const api = server(reply(404, { error: "gone" }));
    const client = await approved(api);
    const arrive = vi.fn();
    client.collectPasswords?.(arrive);
    await settle(() => expect(api.asked()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    await quiet();
    expect(api.asked()).toHaveLength(1);
    expect(arrive).not.toHaveBeenCalled();
    expect(client.hasPasswords?.()).toBe(false);
  });

  it("treats a bundle locked for another handheld as no bundle", async () => {
    const other = await newLinkKeyPair();
    const api = server(await sealed(other.publicKey, PASSWORDS));
    const client = await approved(api);
    const arrive = vi.fn();
    client.collectPasswords?.(arrive);
    await settle(() => expect(api.asked()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    await quiet();
    expect(arrive).not.toHaveBeenCalled();
    expect(client.hasPasswords?.()).toBe(false);
    expect(client.password?.("p1")).toBeNull();
    expect(api.asked()).toHaveLength(1);
  });

  it("treats an answer that is not a bundle as no bundle", async () => {
    const api = server(reply(200, { passwords: PASSWORDS }));
    const client = await approved(api);
    const arrive = vi.fn();
    client.collectPasswords?.(arrive);
    await settle(() => expect(api.asked()).toHaveLength(1));
    await quiet();
    expect(arrive).not.toHaveBeenCalled();
    expect(client.password?.("p1")).toBeNull();
  });

  it("asks again after a fault, a busy server, or no answer", async () => {
    const api = server(reply(500), reply(429), new Error("offline"));
    const client = await approved(api);
    const arrive = vi.fn();
    client.collectPasswords?.(arrive);
    await settle(() => expect(api.asked()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settle(() => expect(api.asked()).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settle(() => expect(api.asked()).toHaveLength(3));
    api.then(await sealed(client.key?.() as string, PASSWORDS));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settle(() => expect(arrive).toHaveBeenCalledTimes(1));
  });

  it("stops on a refusal it cannot wait out", async () => {
    const api = server(reply(403, { error: "bad-origin" }));
    const client = await approved(api);
    client.collectPasswords?.(() => {});
    await settle(() => expect(api.asked()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    await quiet();
    expect(api.asked()).toHaveLength(1);
  });

  it("goes on after the view is left: the phone is slower than a press", async () => {
    const api = server(reply(204));
    const client = await approved(api);
    const arrive = vi.fn();
    client.collectPasswords?.(arrive);
    await settle(() => expect(api.asked()).toHaveLength(1));
    client.stop();
    api.then(await sealed(client.key?.() as string, PASSWORDS));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settle(() => expect(arrive).toHaveBeenCalledTimes(1));
    expect(client.password?.("p1")).toBe("correct horse");
  });

  it("runs one round of asking however often it is told to", async () => {
    const api = server(reply(204), reply(204));
    const client = await approved(api);
    const first = vi.fn();
    const second = vi.fn();
    client.collectPasswords?.(first);
    client.collectPasswords?.(second);
    await settle(() => expect(api.asked()).toHaveLength(1));
    await quiet();
    expect(api.asked()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settle(() => expect(api.asked()).toHaveLength(2));
    // The newest listener is the one told.
    api.then(await sealed(client.key?.() as string, PASSWORDS));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settle(() => expect(second).toHaveBeenCalledTimes(1));
    expect(first).not.toHaveBeenCalled();
  });

  it("does nothing before the phone has said yes", async () => {
    const api = server();
    const client = createLinkClient(BASE, api.get, () => Date.now());
    await client.start(() => {});
    client.collectPasswords?.(() => {});
    await quiet();
    expect(api.asked()).toHaveLength(0);
  });
});

describe("saved passwords the handheld holds", () => {
  async function holding() {
    const api = server();
    const client = await approved(api);
    api.then(await sealed(client.key?.() as string, PASSWORDS));
    const arrive = vi.fn();
    client.collectPasswords?.(arrive);
    await settle(() => expect(arrive).toHaveBeenCalledTimes(1));
    return { api, client };
  }

  it("are never put in storage", async () => {
    await holding();
    const kept = JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage });
    expect(kept).not.toContain("correct horse");
    expect(sessionStorage.length + localStorage.length).toBe(0);
  });

  it("go when the sign-in is forgotten", async () => {
    const { client } = await holding();
    client.forget();
    expect(client.hasPasswords?.()).toBe(false);
    expect(client.password?.("p1")).toBeNull();
  });

  it("go when the sign-in's hour is over", async () => {
    const { client } = await holding();
    vi.setSystemTime(APPROVED.expiresAt);
    expect(client.hasPasswords?.()).toBe(false);
    expect(client.password?.("p1")).toBeNull();
  });

  it("go when a new code is asked for", async () => {
    const { client } = await holding();
    await client.start(() => {});
    expect(client.password?.("p1")).toBeNull();
  });

  it("stop being asked for once the sign-in is forgotten", async () => {
    const api = server(reply(204), reply(204));
    const client = await approved(api);
    client.collectPasswords?.(() => {});
    await settle(() => expect(api.asked()).toHaveLength(1));
    client.forget();
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    await quiet();
    expect(api.asked()).toHaveLength(1);
  });

  it("stop being asked for once the sign-in's hour is over", async () => {
    const api = server(reply(204), reply(204));
    const client = await approved(api);
    client.collectPasswords?.(() => {});
    await settle(() => expect(api.asked()).toHaveLength(1));
    vi.setSystemTime(APPROVED.expiresAt);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    await quiet();
    expect(api.asked()).toHaveLength(1);
  });
});
