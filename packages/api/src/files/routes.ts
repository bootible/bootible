/**
 * The files an account keeps: an APK a person bought, kept so that any PC they
 * sign in on can install it.
 *
 * The app encrypts a file in chunks before sending it, with a key made from the
 * file's own contents (see `@bootible/core/account-files`). The server only sees
 * encrypted chunks and their hashes, and checks each chunk against its hash as it
 * arrives. The same file from a second account is not sent again: that account is
 * linked to the stored copy once it proves it holds the file, by hashing a chunk
 * the server picks together with a nonce the server made.
 *
 * Sending a file is three steps: begin (say what the file is; learn what is
 * missing), put each missing chunk, commit (link it to the account).
 *
 * Only a signed-in account reaches these routes. The bootible app on a handheld,
 * with its device token, reaches the two that read: the list and a chunk. It
 * cannot send, replace or remove a file. Nothing here logs a body.
 */
import {
  chunkProof,
  type FileManifest,
  fileRef,
  MAX_ACCOUNT_FILE_BYTES,
  parseManifest,
  sealedChunkBytes,
  sha256Hex,
} from "@bootible/core/account-files";
import { type Context, Hono } from "hono";
import type { D1Like } from "../db";
import type { Env } from "../env";
import {
  accountBytes,
  blobInUse,
  deleteBlob,
  getBlob,
  getFile,
  linkFile,
  listFiles,
  putBlob,
  unlinkAccount,
  unlinkFile,
} from "./db";

type Ctx = Context<Env>;

/** The slice of an R2 bucket used here; the real `R2Bucket` satisfies it. */
export interface BucketLike {
  head(key: string): Promise<unknown | null>;
  get(key: string): Promise<{ body: ReadableStream; arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: ArrayBuffer): Promise<unknown>;
  delete(keys: string[]): Promise<void>;
}

/** How long a begun upload may take before it has to be begun again. */
export const UPLOAD_TTL_SECONDS = 60 * 60;
/** The longest `info_enc` (a wrapped key and a file name) the server keeps. */
export const MAX_INFO_CHARS = 4096;

const FILE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const chunkKey = (hash: string): string => `chunk/${hash}`;
const uploadKey = (account: string, id: string): string => `file-upload:${account}:${id}`;

/** A begun upload, kept until it is committed or runs out. */
interface Upload extends FileManifest {
  ref: string;
  /** Set when a chunk was already stored: the account must prove it holds the file. */
  challenge: { index: number; nonce: string } | null;
}

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomBelow(n: number): number {
  return (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % n;
}

/** Delete stored files no account links to any more, chunks and all. */
export async function dropUnused(db: D1Like, bucket: BucketLike, refs: string[]): Promise<void> {
  for (const ref of refs) {
    if (await blobInUse(db, ref)) continue;
    const blob = await getBlob(db, ref);
    if (!blob) continue;
    await bucket.delete(blob.chunks.map(chunkKey));
    await deleteBlob(db, ref);
  }
}

/** Account deletion: remove its links, and any stored file only it held. */
export async function deleteAccountFiles(
  db: D1Like,
  bucket: BucketLike | undefined,
  accountId: string,
): Promise<void> {
  const refs = await unlinkAccount(db, accountId);
  if (bucket) await dropUnused(db, bucket, refs);
}

type Who = (c: Ctx) => Promise<string | null>;

/**
 * `account` resolves the signed-in account for a request. `reader` resolves who
 * may read the list and a chunk: the same account, or a handheld's device token.
 */
export function fileRoutes(account: Who, reader: Who = account): Hono<Env> {
  const app = new Hono<Env>();

  /** The account and the bucket for this request, or the answer to send instead. */
  async function ready(
    c: Ctx,
    who: Who = account,
  ): Promise<{ acct: string; bucket: BucketLike } | { refuse: Response }> {
    const acct = await who(c);
    if (!acct) return { refuse: c.json({ error: "unauthorized" }, 401) };
    const bucket = c.env.FILES as BucketLike | undefined;
    if (!bucket) return { refuse: c.json({ error: "unavailable" }, 503) };
    return { acct, bucket };
  }

  async function begun(c: Ctx, acct: string, id: string): Promise<Upload | null> {
    const held = await c.env.KV.get(uploadKey(acct, id));
    return held ? (JSON.parse(held) as Upload) : null;
  }

  app.get("/api/files", async (c) => {
    const acct = await reader(c);
    if (!acct) return c.json({ error: "unauthorized" }, 401);
    return c.json({ files: await listFiles(c.env.DATABASE, acct) });
  });

  // Say what the file is. The answer lists the chunks still to send and, when
  // any of it is already stored, a chunk to prove the account holds the file.
  app.post("/api/files/:id/begin", async (c) => {
    const who = await ready(c);
    if ("refuse" in who) return who.refuse;
    const id = c.req.param("id");
    if (!FILE_ID.test(id)) return c.json({ error: "bad-id" }, 400);
    const manifest = parseManifest(await c.req.json().catch(() => null));
    if (!manifest) return c.json({ error: "bad-file" }, 400);
    const kept = await accountBytes(c.env.DATABASE, who.acct, id);
    if (kept + manifest.size > MAX_ACCOUNT_FILE_BYTES) return c.json({ error: "over-limit" }, 413);

    const ref = await fileRef(manifest);
    const stored = (await getBlob(c.env.DATABASE, ref)) !== null;
    const present: number[] = [];
    const missing: number[] = [];
    for (const [index, hash] of manifest.chunks.entries()) {
      const there = stored || (await who.bucket.head(chunkKey(hash))) !== null;
      (there ? present : missing).push(index);
    }
    const challenge =
      present.length > 0
        ? { index: present[randomBelow(present.length)] as number, nonce: randomNonce() }
        : null;
    const upload: Upload = { ...manifest, ref, challenge };
    await c.env.KV.put(uploadKey(who.acct, id), JSON.stringify(upload), {
      expirationTtl: UPLOAD_TTL_SECONDS,
    });
    return c.json({ ref, missing, challenge });
  });

  // One encrypted chunk of a begun upload. Kept only if it is the length and
  // has the hash the begin step named for this place.
  app.put("/api/files/:id/chunks/:index", async (c) => {
    const who = await ready(c);
    if ("refuse" in who) return who.refuse;
    const upload = await begun(c, who.acct, c.req.param("id"));
    if (!upload) return c.json({ error: "not-begun" }, 409);
    const index = Number(c.req.param("index"));
    const hash = Number.isInteger(index) ? upload.chunks[index] : undefined;
    if (!hash) return c.json({ error: "bad-chunk" }, 400);
    const expected = sealedChunkBytes(upload.size, index);
    if (Number(c.req.header("Content-Length") ?? expected) !== expected) {
      return c.json({ error: "bad-chunk" }, 400);
    }
    const body = await c.req.arrayBuffer();
    if (body.byteLength !== expected || (await sha256Hex(new Uint8Array(body))) !== hash) {
      return c.json({ error: "bad-chunk" }, 400);
    }
    if ((await who.bucket.head(chunkKey(hash))) === null) {
      await who.bucket.put(chunkKey(hash), body);
    }
    return c.json({ ok: true });
  });

  // Link the file to the account: every chunk is stored, and the proof (when one
  // was asked for) is right.
  app.post("/api/files/:id/commit", async (c) => {
    const who = await ready(c);
    if ("refuse" in who) return who.refuse;
    const id = c.req.param("id");
    const upload = await begun(c, who.acct, id);
    if (!upload) return c.json({ error: "not-begun" }, 409);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const info = typeof b.info_enc === "string" ? b.info_enc : "";
    if (!info || info.length > MAX_INFO_CHARS) return c.json({ error: "bad-info" }, 400);
    // Asked again here: other files may have been linked since this one was begun.
    const kept = await accountBytes(c.env.DATABASE, who.acct, id);
    if (kept + upload.size > MAX_ACCOUNT_FILE_BYTES) return c.json({ error: "over-limit" }, 413);

    if (upload.challenge) {
      const hash = upload.chunks[upload.challenge.index] as string;
      const chunk = await who.bucket.get(chunkKey(hash));
      const right = chunk
        ? await chunkProof(upload.challenge.nonce, new Uint8Array(await chunk.arrayBuffer()))
        : null;
      if (!right || b.proof !== right) {
        // One try for each nonce: a wrong answer has to begin again.
        await c.env.KV.delete(uploadKey(who.acct, id));
        return c.json({ error: "not-proved" }, 403);
      }
    }
    if ((await getBlob(c.env.DATABASE, upload.ref)) === null) {
      for (const hash of upload.chunks) {
        if ((await who.bucket.head(chunkKey(hash))) === null) {
          return c.json({ error: "incomplete" }, 409);
        }
      }
      await putBlob(c.env.DATABASE, upload.ref, upload, Date.now());
    }
    const before = await getFile(c.env.DATABASE, who.acct, id);
    await linkFile(c.env.DATABASE, who.acct, {
      id,
      ref: upload.ref,
      size: upload.size,
      info_enc: info,
      updated_at: Date.now(),
    });
    await c.env.KV.delete(uploadKey(who.acct, id));
    if (before && before.ref !== upload.ref) {
      await dropUnused(c.env.DATABASE, who.bucket, [before.ref]);
    }
    return c.json({ ok: true, ref: upload.ref });
  });

  app.get("/api/files/:id/chunks/:index", async (c) => {
    const who = await ready(c, reader);
    if ("refuse" in who) return who.refuse;
    const file = await getFile(c.env.DATABASE, who.acct, c.req.param("id"));
    const blob = file ? await getBlob(c.env.DATABASE, file.ref) : null;
    const index = Number(c.req.param("index"));
    const hash = blob && Number.isInteger(index) ? blob.chunks[index] : undefined;
    const chunk = hash ? await who.bucket.get(chunkKey(hash)) : null;
    if (!chunk) return c.json({ error: "not-found" }, 404);
    return new Response(chunk.body, {
      headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" },
    });
  });

  app.delete("/api/files/:id", async (c) => {
    const who = await ready(c);
    if ("refuse" in who) return who.refuse;
    const file = await getFile(c.env.DATABASE, who.acct, c.req.param("id"));
    if (!file) return c.json({ ok: true });
    await unlinkFile(c.env.DATABASE, who.acct, file.id);
    await dropUnused(c.env.DATABASE, who.bucket, [file.ref]);
    return c.json({ ok: true });
  });

  return app;
}
