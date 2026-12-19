/**
 * Sending a file to the account and reading it back, on top of the chunk
 * encryption in `account-files` and the routes in `cloud-api`. Where the bytes
 * come from and go to is the caller's business, so this runs the same in the
 * app and in tests.
 */
import {
  chunkCount,
  chunkProof,
  FILE_CHUNK_BYTES,
  fileKey,
  fromHex,
  openChunk,
  sealChunk,
  sha256Hex,
  toHex,
} from "./account-files";
import type { CloudApi, CloudFile } from "./cloud-api";
import { decryptSecrets, encryptSecrets } from "./cloud-crypto";

/** A file on this computer, read a piece at a time. */
export interface LocalFile {
  name: string;
  size: number;
  /** SHA-256 of the whole file, in hex. */
  sha256: string;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** What only the account can read about a kept file. */
export interface FileInfo {
  name: string;
  /** SHA-256 of the plain file, in hex. */
  sha256: string;
  /** The file's key, in hex. */
  key: string;
}

type FileApi = Pick<CloudApi, "beginFile" | "putFileChunk" | "commitFile" | "getFileChunk">;

/** A kept file's name, hash and key, or null when this account key can't open them. */
export async function readFileInfo(dek: Uint8Array, file: CloudFile): Promise<FileInfo | null> {
  const opened = await decryptSecrets(dek, file.info_enc);
  if (!opened.ok || typeof opened.value !== "object" || opened.value === null) return null;
  const { name, sha256, key } = opened.value as Record<string, unknown>;
  if (typeof name !== "string" || typeof sha256 !== "string" || typeof key !== "string") {
    return null;
  }
  return { name, sha256, key };
}

/**
 * Keep a file in the account under `id`. Only the chunks the server does not
 * already hold are sent; when another account has stored the same file, none
 * are, and the server is shown that this account holds it too.
 */
export async function sendFile(
  api: FileApi,
  dek: Uint8Array,
  id: string,
  local: LocalFile,
): Promise<void> {
  const key = await fileKey(fromHex(local.sha256));
  const count = chunkCount(local.size);
  const sealed = async (index: number): Promise<Uint8Array> =>
    sealChunk(key, index, count, await local.read(index * FILE_CHUNK_BYTES, FILE_CHUNK_BYTES));

  // The chunks are encrypted once to name them and again to send them, so the
  // whole file is never held in memory.
  const chunks: string[] = [];
  for (let index = 0; index < count; index++) chunks.push(await sha256Hex(await sealed(index)));

  const begun = await api.beginFile(id, { size: local.size, chunks });
  for (const index of begun.missing) await api.putFileChunk(id, index, await sealed(index));
  const proof = begun.challenge
    ? await chunkProof(begun.challenge.nonce, await sealed(begun.challenge.index))
    : undefined;
  const info: FileInfo = { name: local.name, sha256: local.sha256, key: toHex(key) };
  await api.commitFile(id, await encryptSecrets(dek, info), proof);
}

/**
 * Read a kept file back, handing each plain chunk to `write` in order. Throws
 * when a chunk is not the one the key expects in that place.
 */
export async function receiveFile(
  api: FileApi,
  file: CloudFile,
  info: FileInfo,
  write: (chunk: Uint8Array) => Promise<void>,
): Promise<void> {
  const key = fromHex(info.key);
  const count = chunkCount(file.size);
  for (let index = 0; index < count; index++) {
    const plain = await openChunk(key, index, count, await api.getFileChunk(file.id, index));
    if (!plain) throw new Error("file-chunk-unreadable");
    await write(plain);
  }
}
