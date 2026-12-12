import type { KVNamespace } from "@cloudflare/workers-types";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Bindings, Env } from "../env";
import { setupRoutes } from "./routes";
import { isWallpaper, MAX_WALLPAPER_BYTES, SETUP_TTL_SECONDS } from "./store";

// "Send to my handheld" may carry one picture, the Desktop Mode wallpaper: the
// one thing the setup page uploads (Gavin, 12 Dec 2026). It is kept beside the
// choices for the same week and read back only with the code.

const PAGE = "https://bootible.dev";

/** KV as the routes use it: text and bytes, each with a lifetime. */
function fakeKv() {
  const held = new Map<string, { value: string | Uint8Array; ttl?: number }>();
  const kv = {
    get: async (key: string, type?: string) => {
      const value = held.get(key)?.value;
      if (value === undefined) return null;
      if (type === "arrayBuffer") {
        const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      }
      return typeof value === "string" ? value : new TextDecoder().decode(value);
    },
    put: async (key: string, value: string | Uint8Array, options?: { expirationTtl?: number }) => {
      held.set(key, { value, ttl: options?.expirationTtl });
    },
  };
  return { held, kv: kv as unknown as KVNamespace };
}

const choices = {
  deviceId: "steamdeck",
  pickerKind: "",
  profile: { ui: { hostname: "couch", apps: ["moonlight"] } },
};

function jpeg(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  for (let at = 4; at < size; at += 1) bytes[at] = (at * 31) % 256;
  return bytes;
}

function setup() {
  const app = new Hono<Env>().route("/", setupRoutes());
  const store = fakeKv();
  const env = { KV: store.kv, ALLOWED_ORIGINS: PAGE } as unknown as Bindings;
  const json = (path: string, body: unknown, origin = PAGE) =>
    app.request(
      path,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify(body),
      },
      env,
    );
  const saveWith = (picture: Uint8Array<ArrayBuffer> | null, text = JSON.stringify(choices)) => {
    const form = new FormData();
    form.set("choices", text);
    if (picture)
      form.set("wallpaper", new Blob([picture], { type: "image/jpeg" }), "wallpaper.jpg");
    return app.request(
      "/api/setups",
      { method: "POST", headers: { Origin: PAGE }, body: form },
      env,
    );
  };
  return {
    app,
    env,
    held: store.held,
    saveWith,
    save: (body: unknown) => json("/api/setups", body),
    read: (code: string) => json("/api/setups/read", { code }),
    picture: (code: unknown, origin?: string) => json("/api/setups/wallpaper", { code }, origin),
  };
}

async function codeFrom(res: Response): Promise<string> {
  expect(res.status).toBe(200);
  return ((await res.json()) as { code: string }).code;
}

describe("a wallpaper sent with the choices", () => {
  it("is kept beside them and read back byte for byte with the code", async () => {
    const s = setup();
    const sent = jpeg(5000);
    const code = await codeFrom(await s.saveWith(sent));

    const read = await s.read(code);
    expect(await read.json()).toEqual({ ...choices, wallpaper: true });

    const picture = await s.picture(code.toLowerCase());
    expect(picture.status).toBe(200);
    expect(picture.headers.get("Content-Type")).toBe("image/jpeg");
    expect(picture.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(picture.headers.get("Cache-Control")).toBe("no-store");
    expect(picture.headers.get("Access-Control-Allow-Origin")).toBe(PAGE);
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(sent);
  });

  it("lasts exactly as long as the code does", async () => {
    const s = setup();
    await s.saveWith(jpeg(100));
    expect(s.held.size).toBe(2);
    for (const kept of s.held.values()) expect(kept.ttl).toBe(SETUP_TTL_SECONDS);
  });

  it("takes a picture up to the limit and nothing over it", async () => {
    const s = setup();
    expect((await s.saveWith(jpeg(MAX_WALLPAPER_BYTES))).status).toBe(200);
    expect((await s.saveWith(jpeg(MAX_WALLPAPER_BYTES + 1))).status).toBe(400);
  });

  it("refuses a file that is not a JPEG, and keeps nothing", async () => {
    const s = setup();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const page = new TextEncoder().encode("<!doctype html><script>alert(1)</script>");
    for (const bad of [png, page, new Uint8Array(0)]) {
      expect((await s.saveWith(bad)).status).toBe(400);
    }
    expect(s.held.size).toBe(0);
  });

  it("refuses a form with no picture, or with choices it would refuse alone", async () => {
    const s = setup();
    expect((await s.saveWith(null)).status).toBe(400);
    expect((await s.saveWith(jpeg(100), "not json")).status).toBe(400);
    const withPassword = JSON.stringify({
      ...choices,
      profile: { ui: { sunshine: { pass: "hunter2" } } },
    });
    expect((await s.saveWith(jpeg(100), withPassword)).status).toBe(400);
    expect(s.held.size).toBe(0);
  });

  it("cannot be claimed, or smuggled in, through the choices themselves", async () => {
    const s = setup();
    expect((await s.save({ ...choices, wallpaper: true })).status).toBe(400);
    expect((await s.save({ ...choices, wallpaper: "/9j/4AAQ" })).status).toBe(400);
  });

  it("says gone when the code has no picture, is unknown, or is the wrong shape", async () => {
    const s = setup();
    const plain = await codeFrom(await s.save(choices));
    expect(await (await s.read(plain)).json()).toEqual(choices);
    expect((await s.picture(plain)).status).toBe(404);
    expect((await s.picture("ABCDEF")).status).toBe(404);
    expect((await s.picture("../setup")).status).toBe(404);
    expect((await s.picture(42)).status).toBe(400);
  });

  it("answers only the setup page's own origins", async () => {
    const s = setup();
    const code = await codeFrom(await s.saveWith(jpeg(100)));
    expect((await s.picture(code, "https://evil.example")).status).toBe(403);
    const form = new FormData();
    form.set("choices", JSON.stringify(choices));
    form.set("wallpaper", new Blob([jpeg(100)]), "wallpaper.jpg");
    const elsewhere = await s.app.request(
      "/api/setups",
      { method: "POST", headers: { Origin: "https://evil.example" }, body: form },
      s.env,
    );
    expect(elsewhere.status).toBe(403);
  });

  it("answers the preflight for the picture's route", async () => {
    const s = setup();
    const res = await s.app.request(
      "/api/setups/wallpaper",
      { method: "OPTIONS", headers: { Origin: PAGE } },
      s.env,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("POST");
  });
});

describe("what counts as a wallpaper", () => {
  it("is bytes that start as a JPEG does, within the limit", () => {
    expect(isWallpaper(jpeg(4))).toBe(true);
    expect(isWallpaper(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(false);
    expect(isWallpaper(new Uint8Array([0x47, 0x49, 0x46, 0x38]))).toBe(false);
    expect(isWallpaper(jpeg(MAX_WALLPAPER_BYTES + 1))).toBe(false);
  });
});
