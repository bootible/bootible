/**
 * What every kind of file kept in the person's bootible account shares on this
 * PC: reading a file a piece at a time to send it, saying why a send did not
 * work, and writing a fetched file to disk.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { type ApkAccountState, type CloudApi, CloudError, type CloudFile } from "@bootible/core";
import { type LocalFile, readFileInfo, receiveFile } from "@bootible/core/account-file-transfer";

/** The account as these modules need it: its API and its key, or why not. */
export type AccountAccess =
  | { api: CloudApi; dek: Uint8Array }
  | Extract<ApkAccountState, "signed-out" | "locked">;

/** The account once it is signed in and unlocked. */
export type OpenAccount = Exclude<AccountAccess, string>;

/** The file at `path`, hashed, and readable a piece at a time; null when there is none. */
export async function localFile(path: string): Promise<LocalFile | null> {
  if (!path || !existsSync(path)) return null;
  const hash = createHash("sha256");
  for await (const piece of createReadStream(path)) hash.update(piece as Buffer);
  return {
    name: basename(path),
    size: statSync(path).size,
    sha256: hash.digest("hex"),
    read: async (offset, length) => {
      const handle = await open(path, "r");
      try {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        return new Uint8Array(buffer.subarray(0, bytesRead));
      } finally {
        await handle.close();
      }
    },
  };
}

/** Why the account did not take a file. */
export function failure(e: unknown): ApkAccountState {
  if (e instanceof CloudError && e.status === 503) return "unavailable";
  if (e instanceof CloudError && e.status === 413) return "over-limit";
  return "failed";
}

/** Fetch a kept file to `target`, which only appears once the whole file is there. */
export async function fetchTo(
  account: OpenAccount,
  file: CloudFile,
  target: string,
): Promise<void> {
  const info = await readFileInfo(account.dek, file);
  if (!info) throw new Error("file-info-unreadable");
  mkdirSync(dirname(target), { recursive: true });
  const partial = `${target}.part`;
  const handle = await open(partial, "w");
  try {
    await receiveFile(account.api, file, info, async (chunk) => {
      await handle.write(chunk);
    });
  } finally {
    await handle.close();
  }
  renameSync(partial, target);
}
