import type { KVNamespace } from "@cloudflare/workers-types";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Bindings, Env } from "../env";
import { setupRoutes } from "./routes";
import {
  CODE_PATTERN,
  MAX_SETUP_CHARS,
  newCode,
  parseSetup,
  SETUP_TTL_SECONDS,
  saveSetup,
} from "./store";

const PAGE = "https://bootible.dev";

/** KV as the routes use it: get, and put with a lifetime. */
function fakeKv() {
  const held = new Map<string, { value: string; ttl?: number }>();
  const kv = {
    get: async (key: string) => held.get(key)?.value ?? null,
    put: async (key: string, value: string, options?: { expirationTtl?: number }) => {
      held.set(key, { value, ttl: options?.expirationTtl });
    },
  };
  return { held, kv: kv as unknown as KVNamespace };
}

function setup(over: Partial<Bindings> = {}) {
  const app = new Hono<Env>().route("/", setupRoutes());
  const store = fakeKv();
  const env = { KV: store.kv, ALLOWED_ORIGINS: PAGE, ...over } as unknown as Bindings;
  const post = (path: string, body: unknown, origin: string | null = PAGE) =>
    app.request(
      path,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
        body: typeof body === "string" ? body : JSON.stringify(body),
      },
      env,
    );
  return {
    app,
    env,
    held: store.held,
    save: (body: unknown, origin?: string | null) => post("/api/setups", body, origin),
    read: (code: unknown, origin?: string | null) => post("/api/setups/read", { code }, origin),
  };
}

const choices = {
  deviceId: "steamdeck",
  pickerKind: "",
  profile: {
    ui: {
      hostname: "couch",
      apps: ["moonlight", "heroic"],
      sunshine: { enabled: true, user: "me", promptPass: true },
      passwordManagers: { managers: ["bitwarden"] },
    },
  },
};

describe("the short code routes", () => {
  it("saves choices and gives them back for the code", async () => {
    const s = setup();
    const saved = await s.save(choices);
    expect(saved.status).toBe(200);
    expect(saved.headers.get("Access-Control-Allow-Origin")).toBe(PAGE);
    const { code, expiresAt } = (await saved.json()) as { code: string; expiresAt: number };
    expect(code).toMatch(CODE_PATTERN);
    expect(expiresAt).toBeGreaterThan(Date.now() + (SETUP_TTL_SECONDS - 60) * 1000);

    const read = await s.read(code);
    expect(read.status).toBe(200);
    expect(read.headers.get("Cache-Control")).toBe("no-store");
    expect(await read.json()).toEqual(choices);
  });

  it("keeps them for seven days and no longer", async () => {
    const s = setup();
    await s.save(choices);
    expect([...s.held.values()].map((v) => v.ttl)).toEqual([7 * 24 * 60 * 60]);
  });

  it("reads a code typed in small letters", async () => {
    const s = setup();
    const { code } = (await (await s.save(choices)).json()) as { code: string };
    expect((await s.read(code.toLowerCase())).status).toBe(200);
  });

  it("says gone for a code nobody holds, and for one of the wrong shape", async () => {
    const s = setup();
    expect((await s.read("ABCDEF")).status).toBe(404);
    expect((await s.read("AB")).status).toBe(404);
    expect((await s.read("0O1ILL")).status).toBe(404);
    expect((await s.read(42)).status).toBe(400);
  });

  it("answers only the setup page's own origins", async () => {
    const s = setup();
    for (const origin of ["https://evil.example", null]) {
      const saved = await s.save(choices, origin);
      expect(saved.status).toBe(403);
      expect(saved.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect((await s.read("ABCDEF", origin)).status).toBe(403);
    }
    expect(s.held.size).toBe(0);
  });

  it("answers the preflight for both routes", async () => {
    const s = setup();
    for (const path of ["/api/setups", "/api/setups/read"]) {
      const res = await s.app.request(
        path,
        { method: "OPTIONS", headers: { Origin: PAGE } },
        s.env,
      );
      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Methods")).toBe("POST");
    }
  });

  it("holds saving and reading to the limit, counted apart per address", async () => {
    const keys: string[] = [];
    const s = setup({
      LINK_LIMIT: {
        limit: async ({ key }) => {
          keys.push(key);
          return { success: !key.startsWith("setup-read:") };
        },
      },
    });
    expect((await s.save(choices)).status).toBe(200);
    expect((await s.read("ABCDEF")).status).toBe(429);
    expect(keys).toEqual(["setup-save:unknown", "setup-read:unknown"]);
  });

  it.each([
    ["a password", { ...choices, profile: { ui: { sunshinePass: "hunter2" } } }],
    ["a password deep inside", { ...choices, profile: { ui: { a: { b: [{ pass: "x" }] } } } }],
    ["a token", { ...choices, profile: { ui: { apiToken: "x" } } }],
    ["a secrets block", { ...choices, profile: { ui: {}, secrets: { wifiPass: "x" } } }],
    ["a key beside the known ones", { ...choices, extra: 1 }],
    ["no device", { profile: { ui: {} } }],
    ["a device name that is not an id", { ...choices, deviceId: "Steam Deck; rm" }],
    ["choices that are a list", { ...choices, profile: { ui: [] } }],
    ["more than fits", { ...choices, profile: { ui: { note: "x".repeat(MAX_SETUP_CHARS) } } }],
    ["text that is not JSON", "{not json"],
  ])("refuses %s and stores nothing", async (_what, body) => {
    const s = setup();
    expect((await s.save(body)).status).toBe(400);
    expect(s.held.size).toBe(0);
  });
});

describe("the short code store", () => {
  it("makes six characters from the alphabet with no look-alikes", () => {
    for (let i = 0; i < 200; i += 1) expect(newCode()).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
  });

  it("never gives out a code that is already held", async () => {
    const { kv, held } = fakeKv();
    const parsed = parseSetup(choices);
    if (!parsed) throw new Error("the test's choices should parse");
    const codes = ["AAAAAA", "AAAAAA", "BBBBBB"];
    const next = () => codes.shift() ?? "CCCCCC";
    expect((await saveSetup(kv, parsed, 0, next))?.code).toBe("AAAAAA");
    expect((await saveSetup(kv, parsed, 0, next))?.code).toBe("BBBBBB");
    expect(held.size).toBe(2);
    expect(await saveSetup(kv, parsed, 0, () => "AAAAAA")).toBeNull();
  });

  it("keeps the choices that are about a password, not a password", () => {
    expect(
      parseSetup({
        deviceId: "rog-ally",
        profile: { ui: { sunshinePromptPass: true, passwordManagers: {} }, baseId: "steam-bp" },
      }),
    ).toEqual({
      deviceId: "rog-ally",
      pickerKind: "",
      profile: { ui: { sunshinePromptPass: true, passwordManagers: {} }, baseId: "steam-bp" },
    });
  });
});
