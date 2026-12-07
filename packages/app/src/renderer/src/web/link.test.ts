// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiBase,
  createLinkClient,
  type LinkEvent,
  LinkStartError,
  POLL_MS,
  qrAddress,
  SignInEnded,
} from "./link";

const BASE = "https://api.test";
const START = { id: "abc123", code: "7KQ2", secret: "the-secret", expiresAt: 600_000 };

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

/** A scripted fetch: each call takes the next answer; an Error is thrown. */
function script(...answers: (Response | Error)[]) {
  const queue = [...answers];
  const get = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
    const next = queue.shift();
    if (!next) throw new Error("no more scripted answers");
    if (next instanceof Error) throw next;
    return next;
  });
  return get as typeof get & typeof fetch;
}

/** Gives the answers in turn, then never answers: each later request only ends when its signal aborts. */
function silentAfter(...answers: Response[]) {
  const queue = [...answers];
  const get = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    const next = queue.shift();
    if (next) return Promise.resolve(next);
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("The request was aborted.", "AbortError")),
      );
    });
  });
  return get as typeof get & typeof fetch;
}

/** The nth request the scripted fetch received; fails the test if there was none. */
function callAt(get: ReturnType<typeof script>, n: number): [RequestInfo | URL, RequestInit?] {
  const call = get.mock.calls[n];
  if (!call) throw new Error(`fetch was not called ${n + 1} times`);
  return call;
}

function collect() {
  const events: LinkEvent[] = [];
  return { events, onEvent: (e: LinkEvent) => events.push(e) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
});

const now = () => Date.now();

async function approvedClient() {
  const get = script(
    reply(200, START),
    reply(200, { state: "approved", token: "tok-1", expiresAt: 3_600_000 }),
  );
  const client = createLinkClient(BASE, get, now);
  const { onEvent } = collect();
  await client.start(onEvent);
  await vi.advanceTimersByTimeAsync(POLL_MS);
  return { client, get };
}

describe("link client", () => {
  it("uses production on bootible.dev and staging elsewhere", () => {
    expect(apiBase("bootible.dev")).toBe("https://api.bootible.dev");
    expect(apiBase("setup.bootible-a2h.pages.dev")).toBe("https://api.staging.bootible.dev");
    expect(apiBase("localhost")).toBe("https://api.staging.bootible.dev");
    expect(qrAddress("https://bootible.dev", "abc123")).toBe("https://bootible.dev/l/abc123");
  });

  it("sends the secret as X-Link-Secret and never in the address", async () => {
    const get = script(reply(200, START), reply(200, { state: "waiting" }));
    const client = createLinkClient(BASE, get, now);
    const session = await client.start(collect().onEvent);
    expect(session).toEqual({ id: "abc123", code: "7KQ2", expiresAt: 600_000 });
    expect(JSON.stringify(session)).not.toContain("the-secret");
    await vi.advanceTimersByTimeAsync(POLL_MS);
    client.stop();

    const [startUrl, startInit] = callAt(get, 0);
    expect(startUrl).toBe(`${BASE}/api/link`);
    expect(startInit?.method).toBe("POST");
    expect(startInit?.credentials).toBe("omit");
    const [pollUrl, pollInit] = callAt(get, 1);
    expect(pollUrl).toBe(`${BASE}/api/link/abc123`);
    expect(String(pollUrl)).not.toContain("the-secret");
    expect((pollInit?.headers as Record<string, string>)["X-Link-Secret"]).toBe("the-secret");
    expect(pollInit?.credentials).toBe("omit");
  });

  it("asks every 3 seconds and stops once approved", async () => {
    const get = script(
      reply(200, START),
      reply(200, { state: "waiting" }),
      reply(200, { state: "waiting" }),
      reply(200, { state: "approved", token: "tok-1", expiresAt: 3_600_000 }),
    );
    const client = createLinkClient(BASE, get, now);
    const { events, onEvent } = collect();
    await client.start(onEvent);
    expect(get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_MS - 1);
    expect(get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(get).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(get).toHaveBeenCalledTimes(4);
    expect(events).toEqual([{ kind: "approved" }]);
    expect(client.signedIn()).toBe(true);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(get).toHaveBeenCalledTimes(4);
  });

  it("keeps the token out of storage", async () => {
    await approvedClient();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it.each(["refused", "expired"] as const)("reports %s and stops", async (state) => {
    const get = script(reply(200, START), reply(200, { state }));
    const client = createLinkClient(BASE, get, now);
    const { events, onEvent } = collect();
    await client.start(onEvent);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(events).toEqual([{ kind: state }]);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(get).toHaveBeenCalledTimes(2);
    expect(client.signedIn()).toBe(false);
  });

  it("reports unreachable after three failures and keeps asking", async () => {
    const get = script(
      reply(200, START),
      new TypeError("offline"),
      reply(500, {}),
      new TypeError("offline"),
      new TypeError("offline"),
      reply(200, { state: "waiting" }),
    );
    const client = createLinkClient(BASE, get, now);
    const { events, onEvent } = collect();
    await client.start(onEvent);
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(events).toEqual([]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(events).toEqual([{ kind: "unreachable" }]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(events).toEqual([{ kind: "unreachable" }]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(events).toEqual([{ kind: "unreachable" }, { kind: "reachable" }]);
    client.stop();
  });

  it("stops asking at expiresAt without a server answer", async () => {
    const get = script(
      reply(200, { ...START, expiresAt: 7_000 }),
      reply(200, { state: "waiting" }),
      reply(200, { state: "waiting" }),
    );
    const client = createLinkClient(BASE, get, now);
    const { events, onEvent } = collect();
    await client.start(onEvent);
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(events).toEqual([]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(events).toEqual([{ kind: "expired" }]);
    expect(get).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it("stop() ends the asking and a new start replaces the old one", async () => {
    const get = script(
      reply(200, START),
      reply(200, { ...START, id: "second" }),
      reply(200, { state: "waiting" }),
    );
    const client = createLinkClient(BASE, get, now);
    await client.start(collect().onEvent);
    await client.start(collect().onEvent);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(get).toHaveBeenCalledTimes(3);
    expect(callAt(get, 2)[0]).toBe(`${BASE}/api/link/second`);
    client.stop();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it("throws LinkStartError with the status when the start request fails", async () => {
    const limited = createLinkClient(BASE, script(reply(429, { error: "rate" })), now);
    await expect(limited.start(collect().onEvent)).rejects.toMatchObject({
      name: "LinkStartError",
      status: 429,
    });
    const wrongOrigin = createLinkClient(BASE, script(reply(403, { error: "bad-origin" })), now);
    await expect(wrongOrigin.start(collect().onEvent)).rejects.toMatchObject({ status: 403 });
    const offline = createLinkClient(BASE, script(new TypeError("offline")), now);
    const error = await offline.start(collect().onEvent).catch((e) => e);
    expect(error).toBeInstanceOf(LinkStartError);
    expect(error.status).toBe(0);
  });

  it("counts a poll that never answers as a failure and asks again", async () => {
    const get = silentAfter(reply(200, START));
    const client = createLinkClient(BASE, get, now);
    const { events, onEvent } = collect();
    await client.start(onEvent);
    // Each poll waits 3 seconds to start and gives up 10 seconds after it was sent.
    await vi.advanceTimersByTimeAsync((POLL_MS + 10_000) * 2);
    expect(events).toEqual([]);
    expect(get).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(POLL_MS + 10_000);
    expect(events).toEqual([{ kind: "unreachable" }]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(get).toHaveBeenCalledTimes(5);
    client.stop();
  });

  it("gives up on a start that never answers", async () => {
    const client = createLinkClient(BASE, silentAfter(), now);
    const started = client.start(collect().onEvent).catch((e) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    const error = await started;
    expect(error).toBeInstanceOf(LinkStartError);
    expect(error.status).toBe(0);
  });

  it("sends Authorization: Link <token> for profile reads", async () => {
    const { client, get } = await approvedClient();
    get.mockImplementationOnce(async () => reply(200, { profiles: [{ id: "p1" }] }));
    get.mockImplementationOnce(async () => reply(200, { id: "p1", name: "Deck" }));
    expect(await client.profiles()).toEqual([{ id: "p1" }]);
    expect(await client.profile("p1")).toEqual({ id: "p1", name: "Deck" });
    const [listUrl, listInit] = callAt(get, 2);
    expect(listUrl).toBe(`${BASE}/api/profiles`);
    expect((listInit?.headers as Record<string, string>).Authorization).toBe("Link tok-1");
    expect(listInit?.credentials).toBe("omit");
    const [oneUrl, oneInit] = callAt(get, 3);
    expect(oneUrl).toBe(`${BASE}/api/profiles/p1`);
    expect((oneInit?.headers as Record<string, string>).Authorization).toBe("Link tok-1");
  });

  it("throws SignInEnded and drops the token on 401", async () => {
    const { client, get } = await approvedClient();
    get.mockImplementationOnce(async () => reply(401, { error: "unauthorized" }));
    await expect(client.profiles()).rejects.toBeInstanceOf(SignInEnded);
    expect(client.signedIn()).toBe(false);
  });

  it("is signed out once the hour has passed", async () => {
    const { client } = await approvedClient();
    expect(client.signedIn()).toBe(true);
    vi.setSystemTime(3_600_000);
    expect(client.signedIn()).toBe(false);
  });

  it("keeps the account's email beside the token", async () => {
    const get = script(
      reply(200, START),
      reply(200, {
        state: "approved",
        token: "tok-1",
        expiresAt: 3_600_000,
        email: "u@example.com",
      }),
    );
    const client = createLinkClient(BASE, get, now);
    expect(client.account()).toBeNull();
    await client.start(collect().onEvent);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(client.account()).toBe("u@example.com");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("names no account when the answer has no email", async () => {
    const { client } = await approvedClient();
    expect(client.signedIn()).toBe(true);
    expect(client.account()).toBeNull();
  });

  it("forgets the email when the sign-in ends", async () => {
    const approved = () =>
      reply(200, {
        state: "approved",
        token: "tok-1",
        expiresAt: 3_600_000,
        email: "u@example.com",
      });
    const signIn = async (...after: Response[]) => {
      const client = createLinkClient(BASE, script(reply(200, START), approved(), ...after), now);
      await client.start(collect().onEvent);
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(client.account()).toBe("u@example.com");
      return client;
    };

    const refused = await signIn(reply(401, { error: "unauthorized" }));
    await expect(refused.profiles()).rejects.toBeInstanceOf(SignInEnded);
    expect(refused.account()).toBeNull();

    const forgotten = await signIn();
    forgotten.forget();
    expect(forgotten.account()).toBeNull();

    const lapsed = await signIn();
    vi.setSystemTime(3_600_000);
    expect(lapsed.account()).toBeNull();
  });

  it("forget() drops the token", async () => {
    const third = await approvedClient();
    expect(third.client.signedIn()).toBe(true);
    third.client.forget();
    expect(third.client.signedIn()).toBe(false);
    await expect(third.client.profiles()).rejects.toBeInstanceOf(SignInEnded);
  });
});
