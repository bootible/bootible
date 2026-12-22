/**
 * The APKs a person brings (EmuDeck, ES-DE: sold by their makers), kept in their
 * bootible account so any PC they sign in on can install them.
 *
 * A chosen file is encrypted here and sent once; the server keeps one copy of a
 * given file however many accounts hold it. When a setup names an app whose file
 * is not on this PC, it is fetched from the account into the app's own folder.
 */
import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { type AndroidConfig, type ApkAccountState, androidCatalog } from "@bootible/core";
import { readFileInfo, sendFile } from "@bootible/core/account-file-transfer";
import { MAX_FILE_BYTES } from "@bootible/core/account-files";
import { type AccountAccess, failure, fetchTo, localFile } from "./account-file-io";

export type { AccountAccess };

export interface ApkAccountDeps {
  access(): AccountAccess;
  /** Where fetched files are kept on this PC. */
  cacheDir(): string;
}

const fileId = (appId: string): string => `apk-${appId}`;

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
