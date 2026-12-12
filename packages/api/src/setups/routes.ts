/**
 * The short code routes. The setup page saves a person's choices and gets a
 * code; the same page on the handheld reads them back with it. No account is
 * involved and no cookie is read.
 *
 * The code travels in the request body, never in the address, so it does not
 * appear in the worker's request log. Nothing here logs a body.
 *
 * A save may carry one picture, the Desktop Mode wallpaper, as a form upload
 * beside the choices. It is read back with the code, from its own route.
 */
import { type Context, Hono } from "hono";
import type { Env } from "../env";
import { PREFLIGHT_MAX_AGE } from "../link/reader";
import { originAllowed } from "../sightings/worker";
import {
  isWallpaper,
  MAX_SETUP_CHARS,
  MAX_WALLPAPER_BYTES,
  newCode,
  parseSetup,
  readSetup,
  readWallpaper,
  type SetupChoices,
  saveSetup,
} from "./store";

/** The most a save with a picture may be: the picture, the choices and the form around them. */
const MAX_FORM_BYTES = MAX_WALLPAPER_BYTES + MAX_SETUP_CHARS * 2 + 4096;

type Ctx = Context<Env>;

export function setupRoutes(): Hono<Env> {
  const app = new Hono<Env>();

  function pageOrigin(c: Ctx): string | null {
    const origin = c.req.header("Origin");
    if (!originAllowed(origin, c.env.ALLOWED_ORIGINS ?? "")) return null;
    c.header("Access-Control-Allow-Origin", origin);
    c.header("Vary", "Origin");
    return origin;
  }

  // Saving and reading count apart, per address, so a person who has just
  // saved can still read, and guessing codes is held to the same few a minute.
  async function overLimit(c: Ctx, what: "save" | "read"): Promise<boolean> {
    const limiter = c.env.LINK_LIMIT;
    if (!limiter) return false;
    const address = c.req.header("CF-Connecting-IP") ?? "unknown";
    const { success } = await limiter.limit({ key: `setup-${what}:${address}` });
    return !success;
  }

  /** The body as JSON, or null when it is too long or not JSON. */
  async function jsonBody(c: Ctx): Promise<unknown> {
    const text = await c.req.text();
    if (text.length > MAX_SETUP_CHARS * 2) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  /** A save sent as a form: the choices as text and the picture as a file.
   *  Null when either is missing, too big, or not what it should be. */
  async function formBody(
    c: Ctx,
  ): Promise<{ choices: SetupChoices; wallpaper: Uint8Array } | null> {
    if (Number(c.req.header("Content-Length") ?? 0) > MAX_FORM_BYTES) return null;
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      return null;
    }
    const text = form.get("choices");
    const file = form.get("wallpaper");
    if (typeof text !== "string" || text.length > MAX_SETUP_CHARS * 2) return null;
    if (!file || typeof file === "string" || file.size > MAX_WALLPAPER_BYTES) return null;
    let choices: SetupChoices | null;
    try {
      choices = parseSetup(JSON.parse(text));
    } catch {
      return null;
    }
    const wallpaper = new Uint8Array(await file.arrayBuffer());
    return choices && isWallpaper(wallpaper) ? { choices, wallpaper } : null;
  }

  for (const path of ["/api/setups", "/api/setups/read", "/api/setups/wallpaper"]) {
    app.options(path, (c) => {
      if (!pageOrigin(c)) return c.json({ error: "bad-origin" }, 403);
      c.header("Access-Control-Allow-Methods", "POST");
      c.header("Access-Control-Allow-Headers", "Content-Type");
      c.header("Access-Control-Max-Age", PREFLIGHT_MAX_AGE);
      return c.body(null, 204);
    });
  }

  app.post("/api/setups", async (c) => {
    if (!pageOrigin(c)) return c.json({ error: "bad-origin" }, 403);
    if (await overLimit(c, "save")) return c.json({ error: "rate" }, 429);
    const withPicture = (c.req.header("Content-Type") ?? "").startsWith("multipart/form-data");
    const form = withPicture ? await formBody(c) : null;
    const choices = withPicture ? form?.choices : parseSetup(await jsonBody(c));
    if (!choices) return c.json({ error: "invalid" }, 400);
    const saved = await saveSetup(c.env.KV, choices, Date.now(), newCode, form?.wallpaper);
    if (!saved) return c.json({ error: "busy" }, 503);
    c.header("Cache-Control", "no-store");
    return c.json(saved);
  });

  app.post("/api/setups/read", async (c) => {
    if (!pageOrigin(c)) return c.json({ error: "bad-origin" }, 403);
    if (await overLimit(c, "read")) return c.json({ error: "rate" }, 429);
    const body = await jsonBody(c);
    const code = (body as { code?: unknown } | null)?.code;
    c.header("Cache-Control", "no-store");
    if (typeof code !== "string") return c.json({ error: "invalid" }, 400);
    const choices = await readSetup(c.env.KV, code.toUpperCase());
    if (!choices) return c.json({ error: "gone" }, 404);
    return c.json(choices);
  });

  app.post("/api/setups/wallpaper", async (c) => {
    if (!pageOrigin(c)) return c.json({ error: "bad-origin" }, 403);
    if (await overLimit(c, "read")) return c.json({ error: "rate" }, 429);
    const body = await jsonBody(c);
    const code = (body as { code?: unknown } | null)?.code;
    c.header("Cache-Control", "no-store");
    if (typeof code !== "string") return c.json({ error: "invalid" }, 400);
    const picture = await readWallpaper(c.env.KV, code.toUpperCase());
    if (!picture) return c.json({ error: "gone" }, 404);
    c.header("Content-Type", "image/jpeg");
    c.header("X-Content-Type-Options", "nosniff");
    return c.body(picture);
  });

  return app;
}
