import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CloudApi, CloudError, type CloudFile, cocoonPictureId } from "@bootible/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AccountAccess } from "./account-file-io";
import { pictureAccount } from "./account-pictures";

// The account's file store, as far as this module uses it. What the real server
// checks (hashes, proof, limits) is tested with its routes.
function fakeAccount() {
  const files = new Map<string, CloudFile & { chunks: Uint8Array[] }>();
  const begun = new Map<string, { size: number; chunks: string[] }>();
  const parts = new Map<string, Uint8Array[]>();
  const calls: string[] = [];
  let refuse: number | null = null;
  const api = {
    listFiles: async () => {
      if (refuse) throw new CloudError(refuse, "listFiles");
      return [...files.values()].map(({ chunks: _chunks, ...row }) => row);
    },
    beginFile: async (id: string, manifest: { size: number; chunks: string[] }) => {
      calls.push(`begin ${id}`);
      begun.set(id, manifest);
      parts.set(id, []);
      return { ref: `ref-${id}`, missing: manifest.chunks.map((_c, i) => i), challenge: null };
    },
    putFileChunk: async (id: string, index: number, sealed: Uint8Array) => {
      (parts.get(id) as Uint8Array[])[index] = sealed.slice();
    },
    commitFile: async (id: string, infoEnc: string) => {
      const manifest = begun.get(id) as { size: number };
      files.set(id, {
        id,
        ref: `ref-${id}`,
        size: manifest.size,
        info_enc: infoEnc,
        updated_at: 1,
        chunks: parts.get(id) as Uint8Array[],
      });
    },
    getFileChunk: async (id: string, index: number) => {
      calls.push(`fetch ${id}`);
      return files.get(id)?.chunks[index] as Uint8Array;
    },
  } as unknown as CloudApi;
  const refuseWith = (status: number | null): void => {
    refuse = status;
  };
  return { api, files, calls, refuseWith };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bootible-pictures-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const dek = new Uint8Array(32).fill(9);
const idOf = (text: string): string =>
  cocoonPictureId(createHash("sha256").update(text).digest("hex"));

function setup(access?: AccountAccess) {
  const account = fakeAccount();
  const pictures = pictureAccount({
    access: () => access ?? { api: account.api, dek },
    cacheDir: () => join(dir, "cache"),
  });
  const file = (name: string, text: string) => {
    const path = join(dir, name);
    writeFileSync(path, text);
    return path;
  };
  return { account, pictures, file };
}

describe("keeping a chosen picture in the account", () => {
  it("says why not when signed out or locked, and sends nothing", async () => {
    const out = setup("signed-out");
    expect(await out.pictures.keep(out.file("top.png", "sun"))).toEqual({
      state: "signed-out",
      id: "",
    });
    const locked = setup("locked");
    expect(await locked.pictures.keep(locked.file("top.png", "sun"))).toEqual({
      state: "locked",
      id: "",
    });
  });

  it("keeps it under an id made from its contents, and sends it once", async () => {
    const t = setup();
    const path = t.file("red sun.png", "sun");
    expect(await t.pictures.keep(path)).toEqual({ state: "kept", id: idOf("sun") });
    expect(await t.pictures.keep(path)).toEqual({ state: "kept", id: idOf("sun") });
    // The same picture under another name is the same picture.
    expect((await t.pictures.keep(t.file("copy.png", "sun"))).id).toBe(idOf("sun"));
    expect(t.account.calls).toEqual([`begin ${idOf("sun")}`]);
  });

  it("keeps two different pictures apart, so two profiles never share one by mistake", async () => {
    const t = setup();
    const top = await t.pictures.keep(t.file("top.png", "sun"));
    const bottom = await t.pictures.keep(t.file("bottom.png", "floor"));
    expect(top.id).not.toBe(bottom.id);
    expect([...t.account.files.keys()].sort()).toEqual([top.id, bottom.id].sort());
  });

  it("with no such file on this PC, says whether the account holds the one a profile names", async () => {
    const t = setup();
    const gone = join(dir, "gone.png");
    expect(await t.pictures.keep(gone)).toEqual({ state: "not-kept", id: "" });
    const { id } = await t.pictures.keep(t.file("top.png", "sun"));
    expect(await t.pictures.keep(gone, id)).toEqual({ state: "kept", id });
    expect(await t.pictures.keep(gone, idOf("another"))).toEqual({ state: "not-kept", id: "" });
  });

  it("names the reason when the account can't be reached or can't keep files", async () => {
    const t = setup();
    const path = t.file("top.png", "sun");
    t.account.refuseWith(503);
    expect(await t.pictures.keep(path)).toEqual({ state: "unavailable", id: "" });
    t.account.refuseWith(500);
    expect(await t.pictures.keep(path)).toEqual({ state: "failed", id: "" });
  });
});

describe("a setup that names a picture this PC doesn't have", () => {
  const none = { top: "", bottom: "" };

  it("leaves a picture that is here alone", async () => {
    const t = setup();
    const path = t.file("top.png", "sun");
    const { id } = await t.pictures.keep(path);
    const config = {
      cocoonBackgrounds: { ...none, top: path },
      cocoonBackgroundFiles: { ...none, top: id },
    };
    expect(await t.pictures.resolve(config)).toBe(config);
    expect(t.account.calls.filter((c) => c.startsWith("fetch"))).toEqual([]);
  });

  it("fetches the account's copy, under its own name, and points the setup at it", async () => {
    const t = setup();
    const { id } = await t.pictures.keep(t.file("red sun.png", "sun"));
    const elsewhere = {
      cocoonBackgrounds: { top: "", bottom: "D:\\other-pc\\red sun.png" },
      cocoonBackgroundFiles: { top: "", bottom: id },
    };
    const resolved = await t.pictures.resolve(elsewhere);
    const fetched = resolved.cocoonBackgrounds.bottom;
    expect(fetched).toContain(join(dir, "cache"));
    expect(fetched.endsWith("red sun.png")).toBe(true);
    expect(readFileSync(fetched, "utf8")).toBe("sun");
    expect(resolved.cocoonBackgrounds.top).toBe("");
    // Fetched once: the copy on this PC is used the next time.
    await t.pictures.resolve(elsewhere);
    expect(t.account.calls.filter((c) => c.startsWith("fetch"))).toHaveLength(1);
  });

  it("changes nothing for a picture kept nowhere, or when signed out", async () => {
    const t = setup();
    const lost = {
      cocoonBackgrounds: { ...none, top: "D:\\other-pc\\top.png" },
      cocoonBackgroundFiles: { ...none, top: idOf("never sent") },
    };
    expect((await t.pictures.resolve(lost)).cocoonBackgrounds).toEqual(lost.cocoonBackgrounds);
    const unnamed = { cocoonBackgrounds: lost.cocoonBackgrounds, cocoonBackgroundFiles: none };
    expect(await t.pictures.resolve(unnamed)).toBe(unnamed);
    expect(await setup("signed-out").pictures.resolve(lost)).toBe(lost);
  });
});
