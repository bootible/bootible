import {
  chunkCount,
  chunkProof,
  FILE_CHUNK_BYTES,
  type FileManifest,
  fileKey,
  fileRef,
  MAX_ACCOUNT_FILE_BYTES,
  sealChunk,
  sha256Hex,
} from "@bootible/core/account-files";
import type { KVNamespace } from "@cloudflare/workers-types";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Bindings, Env } from "../env";
import { freshDb } from "../test-d1";
import { accountBytes, getBlob, listFiles } from "./db";
import { type BucketLike, deleteAccountFiles, fileRoutes, UPLOAD_TTL_SECONDS } from "./routes";

function fakeKv() {
  const held = new Map<string, { value: string; ttl?: number }>();
  const kv = {
    get: async (key: string) => held.get(key)?.value ?? null,
    put: async (key: string, value: string, options?: { expirationTtl?: number }) => {
      held.set(key, { value, ttl: options?.expirationTtl });
    },
    delete: async (key: string) => {
      held.delete(key);
    },
  };
  return { held, kv: kv as unknown as KVNamespace };
}

function fakeBucket() {
  const objects = new Map<string, ArrayBuffer>();
  const bucket: BucketLike = {
    head: async (key) => (objects.has(key) ? {} : null),
    get: async (key) => {
      const value = objects.get(key);
      if (!value) return null;
      return { body: new Blob([value]).stream(), arrayBuffer: async () => value };
    },
    put: async (key, value) => {
      objects.set(key, value);
    },
    delete: async (keys) => {
      for (const key of keys) objects.delete(key);
    },
  };
  return { objects, bucket };
}

/** A file as the app prepares it: its chunks encrypted, and the manifest that names them. */
async function prepare(plain: Uint8Array) {
  const content = new Uint8Array(await crypto.subtle.digest("SHA-256", plain.slice().buffer));
  const key = await fileKey(content);
  const count = chunkCount(plain.length);
  const sealed: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const part = plain.subarray(i * FILE_CHUNK_BYTES, (i + 1) * FILE_CHUNK_BYTES);
    sealed.push(await sealChunk(key, i, count, part));
  }
  const manifest: FileManifest = {
    size: plain.length,
    chunks: await Promise.all(sealed.map(sha256Hex)),
  };
  return { manifest, sealed, ref: await fileRef(manifest) };
}

function setup(withBucket = true) {
  const db = freshDb("0008_account_files.sql");
  const store = fakeKv();
  const files = fakeBucket();
  const app = new Hono<Env>().route(
    "/",
    fileRoutes(
      async (c) => c.req.header("X-Account") ?? null,
      async (c) => c.req.header("X-Account") ?? c.req.header("X-Device-Of") ?? null,
    ),
  );
  const env = {
    DATABASE: db,
    KV: store.kv,
    ...(withBucket ? { FILES: files.bucket } : {}),
  } as unknown as Bindings;
  const call = async (
    account: string | null,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Response> => {
    const raw = body instanceof Uint8Array;
    return app.request(
      path,
      {
        method,
        headers: {
          ...(account ? { "X-Account": account } : {}),
          ...(body === undefined || raw ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : raw ? body.slice().buffer : JSON.stringify(body),
      },
      env,
    );
  };
  const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

  /** Send a whole file as an account that holds it, answering a challenge when asked. */
  async function send(account: string, id: string, plain: Uint8Array) {
    const file = await prepare(plain);
    const began = await json(await call(account, "POST", `/api/files/${id}/begin`, file.manifest));
    const missing = began.missing as number[];
    for (const index of missing) {
      const put = await call(
        account,
        "PUT",
        `/api/files/${id}/chunks/${index}`,
        file.sealed[index],
      );
      expect(put.status).toBe(200);
    }
    const challenge = began.challenge as { index: number; nonce: string } | null;
    const proof = challenge
      ? await chunkProof(challenge.nonce, file.sealed[challenge.index] as Uint8Array)
      : undefined;
    const commit = await call(account, "POST", `/api/files/${id}/commit`, {
      info_enc: `sealed-for-${account}`,
      proof,
    });
    return { file, missing, challenge, commit };
  }

  /** A call from the bootible app on a handheld signed in to `account`. */
  const asDevice = (account: string, method: string, path: string): Promise<Response> =>
    Promise.resolve(app.request(path, { method, headers: { "X-Device-Of": account } }, env));

  return { db, env, held: store.held, objects: files.objects, call, asDevice, json, send };
}

const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
const twoChunks = () => bytes(FILE_CHUNK_BYTES + 100, 3);

describe("file routes: who may use them", () => {
  it("refuse anyone not signed in", async () => {
    const t = setup();
    expect((await t.call(null, "GET", "/api/files")).status).toBe(401);
    expect((await t.call(null, "POST", "/api/files/apk-x/begin", {})).status).toBe(401);
    expect((await t.call(null, "GET", "/api/files/apk-x/chunks/0")).status).toBe(401);
    expect((await t.call(null, "DELETE", "/api/files/apk-x")).status).toBe(401);
  });

  it("say unavailable where there is no bucket, and still list nothing", async () => {
    const t = setup(false);
    const began = await t.call("a", "POST", "/api/files/apk-x/begin", { size: 1, chunks: [] });
    expect(began.status).toBe(503);
    expect(await t.json(began)).toEqual({ error: "unavailable" });
    expect(await t.json(await t.call("a", "GET", "/api/files"))).toEqual({ files: [] });
  });
});

describe("file routes: sending a file", () => {
  it("a new file is sent whole, with no proof asked, then listed and read back", async () => {
    const t = setup();
    const sent = await t.send("a", "apk-esde", twoChunks());
    expect(sent.missing).toEqual([0, 1]);
    expect(sent.challenge).toBeNull();
    expect(sent.commit.status).toBe(200);
    expect(t.objects.size).toBe(2);
    expect(t.held.size).toBe(0);

    const list = (await t.json(await t.call("a", "GET", "/api/files"))).files as unknown[];
    expect(list).toEqual([
      expect.objectContaining({
        id: "apk-esde",
        ref: sent.file.ref,
        size: FILE_CHUNK_BYTES + 100,
        info_enc: "sealed-for-a",
      }),
    ]);
    const chunk = await t.call("a", "GET", "/api/files/apk-esde/chunks/1");
    expect(chunk.status).toBe(200);
    expect(new Uint8Array(await chunk.arrayBuffer())).toEqual(sent.file.sealed[1]);
    expect((await t.call("a", "GET", "/api/files/apk-esde/chunks/2")).status).toBe(404);
  });

  it("a begun upload is kept for an hour", async () => {
    const t = setup();
    const file = await prepare(bytes(10, 1));
    await t.call("a", "POST", "/api/files/apk-x/begin", file.manifest);
    expect([...t.held.values()][0]?.ttl).toBe(UPLOAD_TTL_SECONDS);
  });

  it("refuses a chunk that is not what begin named: wrong bytes, wrong length, wrong place", async () => {
    const t = setup();
    const file = await prepare(twoChunks());
    await t.call("a", "POST", "/api/files/apk-x/begin", file.manifest);
    const wrong = (file.sealed[0] as Uint8Array).slice();
    wrong[5] = (wrong[5] ?? 0) ^ 1;
    expect((await t.call("a", "PUT", "/api/files/apk-x/chunks/0", wrong)).status).toBe(400);
    expect((await t.call("a", "PUT", "/api/files/apk-x/chunks/0", file.sealed[1])).status).toBe(
      400,
    );
    expect((await t.call("a", "PUT", "/api/files/apk-x/chunks/9", file.sealed[0])).status).toBe(
      400,
    );
    expect(t.objects.size).toBe(0);
  });

  it("refuses a chunk or a commit for a file that was never begun", async () => {
    const t = setup();
    const file = await prepare(bytes(10, 1));
    expect((await t.call("a", "PUT", "/api/files/apk-x/chunks/0", file.sealed[0])).status).toBe(
      409,
    );
    const commit = await t.call("a", "POST", "/api/files/apk-x/commit", { info_enc: "x" });
    expect(commit.status).toBe(409);
  });

  it("does not link a file with a chunk still missing", async () => {
    const t = setup();
    const file = await prepare(twoChunks());
    await t.call("a", "POST", "/api/files/apk-x/begin", file.manifest);
    await t.call("a", "PUT", "/api/files/apk-x/chunks/0", file.sealed[0]);
    const commit = await t.call("a", "POST", "/api/files/apk-x/commit", { info_enc: "x" });
    expect(commit.status).toBe(409);
    expect(await t.json(commit)).toEqual({ error: "incomplete" });
    expect(await listFiles(t.db, "a")).toEqual([]);
  });

  it("refuses a bad id, a bad manifest and a missing info", async () => {
    const t = setup();
    const file = await prepare(bytes(10, 1));
    expect((await t.call("a", "POST", "/api/files/Bad Id/begin", file.manifest)).status).toBe(400);
    expect(
      (await t.call("a", "POST", "/api/files/apk-x/begin", { size: 10, chunks: ["no"] })).status,
    ).toBe(400);
    await t.call("a", "POST", "/api/files/apk-x/begin", file.manifest);
    await t.call("a", "PUT", "/api/files/apk-x/chunks/0", file.sealed[0]);
    expect((await t.call("a", "POST", "/api/files/apk-x/commit", {})).status).toBe(400);
  });
});

describe("file routes: the same file from a second account", () => {
  it("is linked without being sent again, once that account proves it holds the file", async () => {
    const t = setup();
    await t.send("a", "apk-esde", twoChunks());
    const second = await t.send("b", "apk-esde", twoChunks());
    expect(second.missing).toEqual([]);
    expect(second.challenge).not.toBeNull();
    expect(second.commit.status).toBe(200);
    expect(t.objects.size).toBe(2);
    expect((await listFiles(t.db, "b"))[0]?.info_enc).toBe("sealed-for-b");
    expect((await t.call("b", "GET", "/api/files/apk-esde/chunks/0")).status).toBe(200);
  });

  it("is not linked for someone who knows the manifest but does not hold the file", async () => {
    const t = setup();
    const first = await t.send("a", "apk-esde", twoChunks());
    await t.call("thief", "POST", "/api/files/apk-esde/begin", first.file.manifest);
    const noProof = await t.call("thief", "POST", "/api/files/apk-esde/commit", {
      info_enc: "x",
    });
    expect(noProof.status).toBe(403);
    // A wrong answer ends that upload: the nonce is not offered again.
    const again = await t.call("thief", "POST", "/api/files/apk-esde/commit", {
      info_enc: "x",
      proof: "0".repeat(64),
    });
    expect(again.status).toBe(409);
    expect(await listFiles(t.db, "thief")).toEqual([]);
    expect((await t.call("thief", "GET", "/api/files/apk-esde/chunks/0")).status).toBe(404);
  });

  it("an account never reads a file it has no link to", async () => {
    const t = setup();
    await t.send("a", "apk-esde", bytes(10, 1));
    expect((await t.call("b", "GET", "/api/files/apk-esde/chunks/0")).status).toBe(404);
    expect(await t.json(await t.call("b", "GET", "/api/files"))).toEqual({ files: [] });
  });
});

describe("file routes: limits and removal", () => {
  it("refuses a file that would take the account over its limit, counting a replaced file once", async () => {
    const t = setup();
    const h = "a".repeat(64);
    const big = (size: number) => ({ size, chunks: Array(chunkCount(size)).fill(h) });
    await t.db
      .prepare(
        "INSERT INTO account_file (account_id, id, ref, size, info_enc, updated_at) VALUES ('a', 'apk-one', 'r', ?, 'x', 1)",
      )
      .bind(MAX_ACCOUNT_FILE_BYTES - 1000)
      .run();
    expect(await accountBytes(t.db, "a", "apk-two")).toBe(MAX_ACCOUNT_FILE_BYTES - 1000);
    expect((await t.call("a", "POST", "/api/files/apk-two/begin", big(1001))).status).toBe(413);
    expect((await t.call("a", "POST", "/api/files/apk-two/begin", big(1000))).status).toBe(200);
    expect((await t.call("a", "POST", "/api/files/apk-one/begin", big(5000))).status).toBe(200);
  });

  it("does not link a begun file once the account has filled up in the meantime", async () => {
    const t = setup();
    const file = await prepare(bytes(500, 4));
    await t.call("a", "POST", "/api/files/apk-two/begin", file.manifest);
    await t.call("a", "PUT", "/api/files/apk-two/chunks/0", file.sealed[0]);
    await t.db
      .prepare(
        "INSERT INTO account_file (account_id, id, ref, size, info_enc, updated_at) VALUES ('a', 'apk-one', 'r', ?, 'x', 1)",
      )
      .bind(MAX_ACCOUNT_FILE_BYTES - 100)
      .run();
    const commit = await t.call("a", "POST", "/api/files/apk-two/commit", { info_enc: "sealed" });
    expect(commit.status).toBe(413);
    const listed = (await t.json(await t.call("a", "GET", "/api/files"))).files as { id: string }[];
    expect(listed.map((f) => f.id)).toEqual(["apk-one"]);
  });

  it("removing a link keeps the stored file while another account holds it, then drops it", async () => {
    const t = setup();
    const first = await t.send("a", "apk-esde", twoChunks());
    await t.send("b", "apk-esde", twoChunks());
    expect((await t.call("a", "DELETE", "/api/files/apk-esde")).status).toBe(200);
    expect(t.objects.size).toBe(2);
    expect(await getBlob(t.db, first.file.ref)).not.toBeNull();
    expect((await t.call("b", "DELETE", "/api/files/apk-esde")).status).toBe(200);
    expect(t.objects.size).toBe(0);
    expect(await getBlob(t.db, first.file.ref)).toBeNull();
  });

  it("replacing a file under the same id drops the old one when nobody else holds it", async () => {
    const t = setup();
    const old = await t.send("a", "apk-esde", bytes(10, 1));
    const next = await t.send("a", "apk-esde", bytes(10, 2));
    expect(await getBlob(t.db, old.file.ref)).toBeNull();
    expect(await getBlob(t.db, next.file.ref)).not.toBeNull();
    expect(t.objects.size).toBe(1);
  });

  it("deleting an account removes its links and the files only it held", async () => {
    const t = setup();
    await t.send("a", "apk-esde", bytes(10, 1));
    await t.send("a", "apk-emudeck", bytes(10, 2));
    await t.send("b", "apk-emudeck", bytes(10, 2));
    await deleteAccountFiles(t.db, t.env.FILES as unknown as BucketLike, "a");
    expect(await listFiles(t.db, "a")).toEqual([]);
    expect(await listFiles(t.db, "b")).toHaveLength(1);
    expect(t.objects.size).toBe(1);
  });
});

describe("the bootible app on a handheld", () => {
  it("reads the account's list and a file's chunks, and nothing of another account's", async () => {
    const t = setup();
    const plain = twoChunks();
    const { file } = await t.send("a", "cocoon-top", plain);
    const list = await t.json(await t.asDevice("a", "GET", "/api/files"));
    expect(list.files).toMatchObject([{ id: "cocoon-top", size: plain.length, ref: file.ref }]);
    const chunk = await t.asDevice("a", "GET", "/api/files/cocoon-top/chunks/1");
    expect(chunk.status).toBe(200);
    expect(new Uint8Array(await chunk.arrayBuffer())).toEqual(file.sealed[1]);
    expect((await t.json(await t.asDevice("b", "GET", "/api/files"))).files).toEqual([]);
    expect((await t.asDevice("b", "GET", "/api/files/cocoon-top/chunks/0")).status).toBe(404);
  });

  it("can't send, replace or remove a file", async () => {
    const t = setup();
    await t.send("a", "cocoon-top", bytes(10, 1));
    expect((await t.asDevice("a", "POST", "/api/files/cocoon-top/begin")).status).toBe(401);
    expect((await t.asDevice("a", "PUT", "/api/files/cocoon-top/chunks/0")).status).toBe(401);
    expect((await t.asDevice("a", "POST", "/api/files/cocoon-top/commit")).status).toBe(401);
    expect((await t.asDevice("a", "DELETE", "/api/files/cocoon-top")).status).toBe(401);
    expect(await listFiles(t.db, "a")).toHaveLength(1);
  });
});
