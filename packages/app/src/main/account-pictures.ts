/**
 * The pictures a person chooses for Cocoon's two screens, kept in their bootible
 * account so another PC they sign in on, and the bootible app on the handheld
 * itself, can use them. A profile holds a picture's path, which means something
 * only on the PC it was chosen on, and beside it the id the account keeps the
 * picture under (cocoonPictureId).
 *
 * A picture no profile names any more is not removed: an id is made from the
 * picture's contents, and another saved profile may name the same one.
 */
import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import {
  type AndroidConfig,
  type CocoonBackgrounds,
  cocoonPictureId,
  type PictureKept,
} from "@bootible/core";
import { readFileInfo, sendFile } from "@bootible/core/account-file-transfer";
import { MAX_FILE_BYTES } from "@bootible/core/account-files";
import { type AccountAccess, failure, fetchTo, localFile } from "./account-file-io";

export interface PictureAccountDeps {
  access(): AccountAccess;
  /** Where fetched files are kept on this PC. */
  cacheDir(): string;
}

const SIDES: readonly (keyof CocoonBackgrounds)[] = ["top", "bottom"];

export function pictureAccount(deps: PictureAccountDeps) {
  /**
   * Make sure the account holds the picture at `path`, sending it when it does
   * not. With no such file on this PC, says whether the account holds `known`,
   * the id a saved profile names for it.
   */
  async function keep(path: string, known = ""): Promise<PictureKept> {
    const account = deps.access();
    if (typeof account === "string") return { state: account, id: "" };
    try {
      const held = await account.api.listFiles();
      const local = await localFile(path);
      if (!local) {
        const there = known !== "" && held.some((f) => f.id === known);
        return there ? { state: "kept", id: known } : { state: "not-kept", id: "" };
      }
      const id = cocoonPictureId(local.sha256);
      if (held.some((f) => f.id === id)) return { state: "kept", id };
      if (local.size > MAX_FILE_BYTES) return { state: "over-limit", id: "" };
      await sendFile(account.api, account.dek, id, local);
      return { state: "kept", id };
    } catch (e) {
      return { state: failure(e), id: "" };
    }
  }

  /**
   * The config with each screen's picture pointed at a file on this PC: the
   * chosen one when it is here, else the account's copy, fetched. A picture
   * with neither is left as it was, and the plan says it is missing.
   */
  async function resolve<T extends Partial<AndroidConfig>>(config: T): Promise<T> {
    const paths = config.cocoonBackgrounds;
    const ids = config.cocoonBackgroundFiles;
    const wanted = SIDES.filter((side) => paths?.[side] && ids?.[side] && !existsSync(paths[side]));
    const account = deps.access();
    if (!paths || !ids || wanted.length === 0 || typeof account === "string") return config;
    const cocoonBackgrounds = { ...paths };
    try {
      const held = await account.api.listFiles();
      for (const side of wanted) {
        const file = held.find((f) => f.id === ids[side]);
        const info = file ? await readFileInfo(account.dek, file) : null;
        if (!file || !info) continue;
        const target = join(deps.cacheDir(), file.ref, basename(info.name));
        const here = existsSync(target) && statSync(target).size === file.size;
        if (!here) await fetchTo(account, file, target);
        cocoonBackgrounds[side] = target;
      }
    } catch {
      // Offline or refused: the plan then says which picture is missing.
      return config;
    }
    return { ...config, cocoonBackgrounds };
  }

  return { keep, resolve };
}
