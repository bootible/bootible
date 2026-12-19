/**
 * The APKs a person brings (EmuDeck, ES-DE: sold by their makers), kept in their
 * bootible account so any PC they sign in on can install them.
 *
 * A chosen file is encrypted here and sent once; the server keeps one copy of a
 * given file however many accounts hold it. When a setup names an app whose file
 * is not on this PC, it is fetched from the account into the app's own folder.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  type AndroidConfig,
  type ApkAccountState,
  androidCatalog,
  type CloudApi,
  CloudError,
  type CloudFile,
} from "@bootible/core";
import {
  type LocalFile,
  readFileInfo,
  receiveFile,
  sendFile,
} from "@bootible/core/account-file-transfer";
import { MAX_FILE_BYTES } from "@bootible/core/account-files";

/** The account as this module needs it: its API and its key, or why not. */
export type AccountAccess =
  | { api: CloudApi; dek: Uint8Array }
  | Extract<ApkAccountState, "signed-out" | "locked">;

export interface ApkAccountDeps {
  access(): AccountAccess;
  /** Where fetched files are kept on this PC. */
  cacheDir(): string;
}

const fileId = (appId: string): string => `apk-${appId}`;

async function localFile(path: string): Promise<LocalFile | null> {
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

function failure(e: unknown): ApkAccountState {
  if (e instanceof CloudError && e.status === 503) return "unavailable";
  if (e instanceof CloudError && e.status === 413) return "over-limit";
  return "failed";
}

const byoApps = (): Set<string> =>
  new Set(
    androidCatalog()
      .filter((a) => a.android?.source.kind === "byo")
      .map((a) => a.id),
  );

export function apkAccount(deps: ApkAccountDeps) {
  /**
   * Make sure the account holds this app's APK, sending the file at `path` when
   * it does not hold that file yet. With no file on this PC, says whether the
   * account has one.
   */
  async function keep(appId: string, path: string): Promise<ApkAccountState> {
    const account = deps.access();
    if (typeof account === "string") return account;
    try {
      const held = (await account.api.listFiles()).find((f) => f.id === fileId(appId));
      const local = await localFile(path);
      if (!local) return held ? "kept" : "not-kept";
      if (held && (await readFileInfo(account.dek, held))?.sha256 === local.sha256) return "kept";
      if (local.size > MAX_FILE_BYTES) return "over-limit";
      await sendFile(account.api, account.dek, fileId(appId), local);
      return "kept";
    } catch (e) {
      return failure(e);
    }
  }

  /** Take this app's APK out of the account. */
  async function forget(appId: string): Promise<void> {
    const account = deps.access();
    if (typeof account === "string") return;
    await account.api.deleteFile(fileId(appId)).catch(() => undefined);
  }

  async function fetchTo(
    account: Exclude<AccountAccess, string>,
    file: CloudFile,
    target: string,
  ): Promise<void> {
    const info = await readFileInfo(account.dek, file);
    if (!info) throw new Error("file-info-unreadable");
    mkdirSync(join(target, ".."), { recursive: true });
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

  /**
   * The config with each picked bring-your-own app pointed at a file that is
   * (or, with `fetch` off, will be) on this PC: the chosen one when it is here,
   * else the account's copy. An app with neither is left as it was.
   */
  async function resolve<T extends Partial<AndroidConfig>>(config: T, fetch: boolean): Promise<T> {
    const own = byoApps();
    const wanted = (config.apps ?? []).filter(
      (id) => own.has(id) && !existsSync(config.apkFiles?.[id] ?? ""),
    );
    const account = deps.access();
    if (wanted.length === 0 || typeof account === "string") return config;
    const apkFiles = { ...config.apkFiles };
    try {
      const held = await account.api.listFiles();
      for (const appId of wanted) {
        const file = held.find((f) => f.id === fileId(appId));
        const info = file ? await readFileInfo(account.dek, file) : null;
        if (!file || !info) continue;
        const target = join(deps.cacheDir(), file.ref, basename(info.name));
        const here = existsSync(target) && statSync(target).size === file.size;
        if (fetch && !here) await fetchTo(account, file, target);
        apkFiles[appId] = target;
      }
    } catch {
      // Offline or refused: the plan then says which file is missing.
      return config;
    }
    return { ...config, apkFiles };
  }

  return { keep, forget, resolve };
}
