import { createHash } from "node:crypto";
import { readFileInfo, receiveFile, sendFile } from "@bootible/core/account-file-transfer";
import { FILE_CHUNK_BYTES, toHex } from "@bootible/core/account-files";
import { CloudApi, type FetchLike } from "@bootible/core/cloud-api";
import type { KVNamespace } from "@cloudflare/workers-types";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Bindings, Env } from "../env";
import { freshDb } from "../test-d1";
import { type BucketLike, fileRoutes } from "./routes";

// The app's own client against the real routes: what the app sends is what the
// server takes, and what comes back opens.

function world() {
  const kv = new Map<string, string>();
  const objects = new Map<string, ArrayBuffer>();
  const bucket: BucketLike = {
    head: async (key) => (objects.has(key) ? {} : null),
    get: async (key) => {
      const value = objects.get(key);
      return value ? { body: new Blob([value]).stream(), arrayBuffer: async () => value } : null;
    },
    put: async (key, value) => {
      objects.set(key, value);
    },
    delete: async (keys) => {
      for (const key of keys) objects.delete(key);
    },
  };
  const env = {
    DATABASE: freshDb("0008_account_files.sql"),
    KV: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => void kv.set(key, value),
      delete: async (key: string) => void kv.delete(key),
    } as unknown as KVNamespace,
    FILES: bucket,
  } as unknown as Bindings;
  const app = new Hono<Env>().route(
    "/",
    fileRoutes(async (c) => c.req.header("authorization") ?? null),
  );
  const sent: string[] = [];
  const client = (account: string) => {
    const fetchImpl: FetchLike = async (url, init) => {
      if (init?.method === "PUT") sent.push(`${account} ${url}`);
      return app.request(url, init, env);
    };
    return new CloudApi({ baseUrl: "", fetchImpl, authHeader: () => account });
  };
  return { client, objects, sent };
}

async function local(name: string, plain: Uint8Array) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", plain.slice().buffer));
  return {
    name,
    size: plain.length,
    sha256: toHex(hash),
    read: async (offset: number, length: number) => plain.subarray(offset, offset + length),
  };
}

async function readBack(api: CloudApi, dek: Uint8Array, id: string) {
  const file = (await api.listFiles()).find((f) => f.id === id);
  if (!file) throw new Error("not listed");
  const info = await readFileInfo(dek, file);
  if (!info) throw new Error("info did not open");
  const parts: Uint8Array[] = [];
  await receiveFile(api, file, info, async (chunk) => void parts.push(chunk));
  // Compared by hash: matching two files of this size byte by byte is slow.
  const digest = createHash("sha256");
  for (const part of parts) digest.update(part);
  const sha256 = digest.digest("hex");
  return { info, sha256, size: parts.reduce((n, p) => n + p.length, 0) };
}

const dekA = new Uint8Array(32).fill(1);
const dekB = new Uint8Array(32).fill(2);

function apk(): Uint8Array {
  const plain = new Uint8Array(FILE_CHUNK_BYTES * 2 + 12345);
  for (let i = 0; i < plain.length; i += 4096) plain[i] = (i / 4096) % 251;
  return plain;
}

describe("a file kept in the account, end to end", () => {
  it("is sent in chunks and reads back the same, with its name", async () => {
    const w = world();
    const a = w.client("a");
    const whole = await local("ES-DE_3.5.0-65.apk", apk());
    await sendFile(a, dekA, "apk-esde", whole);
    expect(w.sent).toHaveLength(3);
    const back = await readBack(a, dekA, "apk-esde");
    expect(back.info.name).toBe("ES-DE_3.5.0-65.apk");
    expect(back).toMatchObject({ sha256: whole.sha256, size: whole.size });
  });

  it("the same file from a second account is linked without a byte of it being sent again", async () => {
    const w = world();
    await sendFile(w.client("a"), dekA, "apk-esde", await local("ES-DE.apk", apk()));
    const stored = w.objects.size;
    w.sent.length = 0;
    const b = w.client("b");
    const whole = await local("my-copy.apk", apk());
    await sendFile(b, dekB, "apk-esde", whole);
    expect(w.sent).toEqual([]);
    expect(w.objects.size).toBe(stored);
    const back = await readBack(b, dekB, "apk-esde");
    expect(back.info.name).toBe("my-copy.apk");
    expect(back).toMatchObject({ sha256: whole.sha256, size: whole.size });
  });

  it("one account's key does not open another's file details", async () => {
    const w = world();
    const a = w.client("a");
    await sendFile(a, dekA, "apk-esde", await local("ES-DE.apk", apk()));
    const file = (await a.listFiles())[0];
    expect(file && (await readFileInfo(dekB, file))).toBeNull();
  });

  it("the server holds nothing readable: no chunk contains the file's plain bytes", async () => {
    const w = world();
    const plain = new TextEncoder().encode("PLAINTEXT-MARKER-".repeat(64));
    await sendFile(w.client("a"), dekA, "apk-x", await local("x.apk", plain));
    const stored = new TextDecoder("latin1").decode(
      new Uint8Array([...w.objects.values()][0] as ArrayBuffer),
    );
    expect(stored).not.toContain("PLAINTEXT-MARKER");
  });
});
