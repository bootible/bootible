import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CloudApi, CloudError, type CloudFile } from "@bootible/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AccountAccess, apkAccount } from "./account-apks";

// The account's file store, as far as this module uses it. What the real server
// checks (hashes, proof, limits) is tested with its routes.
function fakeAccount() {
  const files = new Map<string, CloudFile & { chunks: Uint8Array[] }>();
  const begun = new Map<string, { size: number; chunks: string[] }>();
  const parts = new Map<string, Uint8Array[]>();
  const calls: string[] = [];
  let refuse: number | null = null;
  const api = {
    listFiles: async () => [...files.values()].map(({ chunks: _chunks, ...row }) => row),
    beginFile: async (id: string, manifest: { size: number; chunks: string[] }) => {
      if (refuse) throw new CloudError(refuse, "beginFile");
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
    getFileChunk: async (id: string, index: number) => files.get(id)?.chunks[index] as Uint8Array,
    deleteFile: async (id: string) => void files.delete(id),
  } as unknown as CloudApi;
  const refuseWith = (status: number | null): void => {
    refuse = status;
  };
  return { api, files, calls, refuseWith };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bootible-apks-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const dek = new Uint8Array(32).fill(9);

function setup(access?: AccountAccess) {
  const account = fakeAccount();
  const apks = apkAccount({
    access: () => access ?? { api: account.api, dek },
    cacheDir: () => join(dir, "cache"),
  });
  const file = (name: string, text: string) => {
    const path = join(dir, name);
    writeFileSync(path, text);
    return path;
  };
  return { account, apks, file };
}

describe("keeping a chosen APK in the account", () => {
  it("says why not when signed out or locked, and sends nothing", async () => {
    const out = setup("signed-out");
    expect(await out.apks.keep("esde", out.file("es.apk", "apk"))).toBe("signed-out");
    const locked = setup("locked");
    expect(await locked.apks.keep("esde", locked.file("es.apk", "apk"))).toBe("locked");
  });

  it("sends the file once, and not again while it is the same file", async () => {
    const t = setup();
    const path = t.file("ES-DE_3.5.0-65.apk", "the apk bytes");
    expect(await t.apks.keep("esde", path)).toBe("kept");
    expect(await t.apks.keep("esde", path)).toBe("kept");
    expect(t.account.calls).toEqual(["begin apk-esde"]);
  });

  it("sends a different file chosen for the same app", async () => {
    const t = setup();
    await t.apks.keep("esde", t.file("old.apk", "version one"));
    await t.apks.keep("esde", t.file("new.apk", "version two"));
    expect(t.account.calls).toEqual(["begin apk-esde", "begin apk-esde"]);
  });

  it("with no file on this PC, says whether the account has one", async () => {
    const t = setup();
    expect(await t.apks.keep("esde", "")).toBe("not-kept");
    await t.apks.keep("esde", t.file("es.apk", "apk"));
    expect(await t.apks.keep("esde", join(dir, "gone.apk"))).toBe("kept");
  });

  it("names the reason when the service can't keep it", async () => {
    const t = setup();
    const path = t.file("es.apk", "apk");
    t.account.refuseWith(503);
    expect(await t.apks.keep("esde", path)).toBe("unavailable");
    t.account.refuseWith(413);
    expect(await t.apks.keep("esde", path)).toBe("over-limit");
    t.account.refuseWith(500);
    expect(await t.apks.keep("esde", path)).toBe("failed");
  });

  it("forget takes it out of the account", async () => {
    const t = setup();
    await t.apks.keep("esde", t.file("es.apk", "apk"));
    await t.apks.forget("esde");
    expect(t.account.files.size).toBe(0);
  });
});

describe("a setup that names an APK this PC doesn't have", () => {
  it("leaves a file that is here alone", async () => {
    const t = setup();
    const path = t.file("es.apk", "apk");
    const config = { apps: ["esde"], apkFiles: { esde: path } };
    expect(await t.apks.resolve(config, true)).toBe(config);
  });

  it("fetches the account's copy, under its own name, and points the setup at it", async () => {
    const t = setup();
    await t.apks.keep("esde", t.file("ES-DE_3.5.0-65.apk", "the apk bytes"));
    const elsewhere = { apps: ["esde"], apkFiles: { esde: "D:\\other-pc\\ES-DE_3.5.0-65.apk" } };
    const resolved = await t.apks.resolve(elsewhere, true);
    const fetched = resolved.apkFiles.esde as string;
    expect(fetched).toContain(join(dir, "cache"));
    expect(fetched.endsWith("ES-DE_3.5.0-65.apk")).toBe(true);
    expect(readFileSync(fetched, "utf8")).toBe("the apk bytes");
  });

  it("for a plan, names where the file will be without fetching it", async () => {
    const t = setup();
    await t.apks.keep("esde", t.file("es.apk", "apk"));
    const nothingChosen: { apps: string[]; apkFiles: Record<string, string> } = {
      apps: ["esde"],
      apkFiles: {},
    };
    const resolved = await t.apks.resolve(nothingChosen, false);
    expect(resolved.apkFiles?.esde).toContain("es.apk");
    expect(() => readFileSync(resolved.apkFiles?.esde as string)).toThrow();
  });

  it("changes nothing for an app with no file anywhere, a downloaded app, or when signed out", async () => {
    const t = setup();
    const none = { apps: ["esde", "obtainium"], apkFiles: {} };
    expect((await t.apks.resolve(none, true)).apkFiles).toEqual({});
    const out = setup("signed-out");
    const config = { apps: ["esde"], apkFiles: {} };
    expect(await out.apks.resolve(config, true)).toBe(config);
  });
});
