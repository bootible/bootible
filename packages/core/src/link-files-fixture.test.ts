import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fromHex, openChunk, sealChunk } from "./account-files";
import { type LinkFiles, openFilesFromLink } from "./link-secrets";

// The example the Android app's AccountFilesTest opens too: what a phone locks
// here, the app on a handheld must open the same way.
// (scripts/make-link-files-fixture.ts writes it.)
const root = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = JSON.parse(
  readFileSync(`${root}android/app/src/test/fixtures/link-files.json`, "utf8"),
) as {
  requestId: string;
  privateKey: string;
  bundle: unknown;
  files: LinkFiles;
  chunk: { key: string; index: number; count: number; plain: string; sealed: string };
};

const bytes = (base64: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(Buffer.from(base64, "base64"));

describe("the kept-files example the Android app is tested against", () => {
  it("opens with the handheld's private key to the files it names", async () => {
    const privateKey = await crypto.subtle.importKey(
      "pkcs8",
      bytes(fixture.privateKey),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    );
    expect(await openFilesFromLink(privateKey, fixture.requestId, fixture.bundle)).toEqual(
      fixture.files,
    );
    expect(Object.keys(fixture.files)).toHaveLength(2);
  });

  it("holds a chunk locked the way a kept file's chunks are", async () => {
    const { key, index, count, plain, sealed } = fixture.chunk;
    expect(await sealChunk(fromHex(key), index, count, bytes(plain))).toEqual(bytes(sealed));
    expect(await openChunk(fromHex(key), index, count, bytes(sealed))).toEqual(bytes(plain));
  });
});
