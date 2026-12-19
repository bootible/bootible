import { describe, expect, it } from "vitest";
import {
  CHUNK_TAG_BYTES,
  chunkCount,
  chunkProof,
  FILE_CHUNK_BYTES,
  fileKey,
  fileRef,
  MAX_FILE_BYTES,
  openChunk,
  parseManifest,
  sealChunk,
  sealedChunkBytes,
  sha256Hex,
} from "./account-files";

const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
const sha = async (b: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", b.slice().buffer));

describe("account files: encryption", () => {
  it("the same file gives the same key and the same encrypted chunks, whoever sends it", async () => {
    const content = await sha(bytes(100, 7));
    const a = await sealChunk(await fileKey(content), 0, 1, bytes(100, 7));
    const b = await sealChunk(await fileKey(content), 0, 1, bytes(100, 7));
    expect(a).toEqual(b);
    expect(a.length).toBe(100 + CHUNK_TAG_BYTES);
  });

  it("a different file gives a different key", async () => {
    const one = await fileKey(await sha(bytes(100, 7)));
    const two = await fileKey(await sha(bytes(100, 8)));
    expect(one).not.toEqual(two);
    expect(one.length).toBe(32);
  });

  it("a chunk opens only in its own place", async () => {
    const key = await fileKey(await sha(bytes(10, 1)));
    const sealed = await sealChunk(key, 1, 3, bytes(10, 1));
    expect(await openChunk(key, 1, 3, sealed)).toEqual(bytes(10, 1));
    expect(await openChunk(key, 0, 3, sealed)).toBeNull();
    expect(await openChunk(key, 1, 2, sealed)).toBeNull();
  });

  it("a changed chunk or another file's key does not open", async () => {
    const key = await fileKey(await sha(bytes(10, 1)));
    const sealed = await sealChunk(key, 0, 1, bytes(10, 1));
    const changed = sealed.slice();
    changed[0] = (changed[0] ?? 0) ^ 1;
    expect(await openChunk(key, 0, 1, changed)).toBeNull();
    const other = await fileKey(await sha(bytes(10, 2)));
    expect(await openChunk(other, 0, 1, sealed)).toBeNull();
  });
});

describe("account files: chunks and names", () => {
  it("cuts a file into 4 MiB chunks, the last one shorter", () => {
    expect(chunkCount(1)).toBe(1);
    expect(chunkCount(FILE_CHUNK_BYTES)).toBe(1);
    expect(chunkCount(FILE_CHUNK_BYTES + 1)).toBe(2);
    expect(sealedChunkBytes(FILE_CHUNK_BYTES + 5, 0)).toBe(FILE_CHUNK_BYTES + CHUNK_TAG_BYTES);
    expect(sealedChunkBytes(FILE_CHUNK_BYTES + 5, 1)).toBe(5 + CHUNK_TAG_BYTES);
  });

  it("names a stored file by its size and chunks", async () => {
    const h = await sha256Hex(bytes(3, 1));
    const ref = await fileRef({ size: 3, chunks: [h] });
    expect(ref).toMatch(/^[0-9a-f]{64}$/);
    expect(await fileRef({ size: 3, chunks: [h] })).toBe(ref);
    expect(await fileRef({ size: 4, chunks: [h] })).not.toBe(ref);
  });

  it("the proof depends on the server's nonce and on the chunk", async () => {
    const one = await chunkProof("n1", bytes(8, 1));
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(await chunkProof("n2", bytes(8, 1))).not.toBe(one);
    expect(await chunkProof("n1", bytes(8, 2))).not.toBe(one);
  });
});

describe("account files: what the server takes", () => {
  const h = "a".repeat(64);

  it("takes a size within the limit with one hash per chunk", () => {
    expect(parseManifest({ size: 10, chunks: [h] })).toEqual({ size: 10, chunks: [h] });
    expect(parseManifest({ size: FILE_CHUNK_BYTES + 1, chunks: [h, h] })?.chunks.length).toBe(2);
  });

  it("refuses an empty or oversized file, the wrong number of chunks, and bad hashes", () => {
    expect(parseManifest({ size: 0, chunks: [] })).toBeNull();
    expect(parseManifest({ size: MAX_FILE_BYTES + 1, chunks: [h] })).toBeNull();
    expect(parseManifest({ size: 10, chunks: [h, h] })).toBeNull();
    expect(parseManifest({ size: 10, chunks: ["xyz"] })).toBeNull();
    expect(parseManifest({ size: 1.5, chunks: [h] })).toBeNull();
    expect(parseManifest(null)).toBeNull();
  });
});
