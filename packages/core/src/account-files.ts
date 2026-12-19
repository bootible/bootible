/**
 * Files a person keeps in their bootible account (an APK they bought, say).
 *
 * A file is cut into chunks and each chunk is encrypted on the person's own
 * computer before it leaves. The key comes from the file's own contents, so the
 * same file gives the same encrypted chunks whoever sends it: the server keeps
 * one copy and links it to every account that holds the file. The server never
 * has the key. Each account keeps it wrapped with its own account key, the way
 * saved passwords are.
 *
 * Knowing a file's hash is not enough to be linked to a copy already stored: the
 * server asks for a hash over a chunk of its choosing, which only someone holding
 * the file can work out.
 *
 * Pure (WebCrypto only), so the app, the API and tests share it.
 */

/** Plain bytes in one chunk. Every chunk but the last is exactly this long. */
export const FILE_CHUNK_BYTES = 4 * 1024 * 1024;
/** The biggest file an account may keep. */
export const MAX_FILE_BYTES = 150 * 1024 * 1024;
/** The most an account may keep in all. */
export const MAX_ACCOUNT_FILE_BYTES = 500 * 1024 * 1024;
/** What AES-GCM adds to each chunk. */
export const CHUNK_TAG_BYTES = 16;

const KEY_INFO = "bootible-file-key-v1";
const REF_PREFIX = "bootible-file-v1";

/** A stored file as the server knows it: its plain size and each encrypted chunk's SHA-256. */
export interface FileManifest {
  size: number;
  chunks: string[];
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s);

function ab(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Bytes as lowercase hex. */
export function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Hex back to bytes. */
export function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** SHA-256 of some bytes, in hex. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", ab(bytes))));
}

/** How many chunks a file of this size is cut into. */
export function chunkCount(size: number): number {
  return Math.ceil(size / FILE_CHUNK_BYTES);
}

/** How long chunk `index` is once encrypted. */
export function sealedChunkBytes(size: number, index: number): number {
  const last = chunkCount(size) - 1;
  const plain = index < last ? FILE_CHUNK_BYTES : size - FILE_CHUNK_BYTES * last;
  return plain + CHUNK_TAG_BYTES;
}

/** The key for a file, from the SHA-256 of its plain contents (32 bytes). */
export async function fileKey(contentSha256: Uint8Array): Promise<Uint8Array> {
  const ikm = await crypto.subtle.importKey("raw", ab(contentSha256), "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new ArrayBuffer(0), info: ab(text(KEY_INFO)) },
    ikm,
    256,
  );
  return new Uint8Array(bits);
}

// The key belongs to one file's contents, so a counter is a safe nonce: the same
// key and counter only ever meet the same plain chunk.
function nonce(index: number): Uint8Array {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, index);
  return iv;
}

// Binds a chunk to its place, so chunks can't be reordered or a file cut short.
const place = (index: number, count: number): Uint8Array => text(`${REF_PREFIX}|${index}|${count}`);

async function aes(key: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", ab(key), "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Encrypt chunk `index` of `count`. */
export async function sealChunk(
  key: Uint8Array,
  index: number,
  count: number,
  plain: Uint8Array,
): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: ab(nonce(index)), additionalData: ab(place(index, count)) },
      await aes(key),
      ab(plain),
    ),
  );
}

/** Decrypt chunk `index` of `count`; null when it is not that chunk or was changed. */
export async function openChunk(
  key: Uint8Array,
  index: number,
  count: number,
  sealed: Uint8Array,
): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: ab(nonce(index)), additionalData: ab(place(index, count)) },
        await aes(key),
        ab(sealed),
      ),
    );
  } catch {
    return null;
  }
}

/** The name the server stores a file under: a hash over its size and its chunks' hashes. */
export function fileRef(manifest: FileManifest): Promise<string> {
  return sha256Hex(text([REF_PREFIX, manifest.size, ...manifest.chunks].join("\n")));
}

/** The answer to "prove you hold this chunk": a hash over the server's nonce and the encrypted chunk. */
export function chunkProof(challenge: string, sealed: Uint8Array): Promise<string> {
  return sha256Hex(join(text(challenge), sealed));
}

const HASH = /^[0-9a-f]{64}$/;

/** A manifest as the server will take it, or null: sizes within the limits and one hash per chunk. */
export function parseManifest(value: unknown): FileManifest | null {
  if (typeof value !== "object" || value === null) return null;
  const { size, chunks } = value as Record<string, unknown>;
  if (typeof size !== "number" || !Number.isInteger(size)) return null;
  if (size < 1 || size > MAX_FILE_BYTES) return null;
  if (!Array.isArray(chunks) || chunks.length !== chunkCount(size)) return null;
  if (!chunks.every((c): c is string => typeof c === "string" && HASH.test(c))) return null;
  return { size, chunks };
}
