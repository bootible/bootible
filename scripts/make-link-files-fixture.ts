/**
 * Write the example the phone-to-handheld hand-over of kept files is tested
 * against (android/app/src/test/fixtures/link-files.json): a handheld's private
 * key, the bundle a phone locked for it, and one encrypted chunk of a kept file.
 *
 *   npx tsx scripts/make-link-files-fixture.ts
 *
 * @bootible/core locks it here; packages/core/src/link-files-fixture.test.ts and
 * the Android app's AccountFilesTest both open the committed file. Locking picks
 * a new one-time key each time, so the file differs on every run: write it again
 * only when the format changes.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fileKey, fromHex, sealChunk, sha256Hex, toHex } from "../packages/core/src/account-files";
import { type LinkFiles, sealFilesForLink } from "../packages/core/src/link-secrets";

export const LINK_FILES_FIXTURE_PATH = "android/app/src/test/fixtures/link-files.json";

const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

async function main(): Promise<void> {
  const requestId = "0123456789abcdef0123456789abcdef";
  const pair = await crypto.subtle.generateKey(CURVE, true, ["deriveBits"]);
  const publicKey = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const privateKey = b64(new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)));

  const plain = new TextEncoder().encode("a picture, as far as this example goes");
  const sha256 = await sha256Hex(plain);
  const key = toHex(await fileKey(fromHex(sha256)));
  const files: LinkFiles = {
    [`cocoon-${sha256.slice(0, 32)}`]: { name: "red sun.png", key },
    "apk-esde": { name: "ES-DE_3.5.0-65.apk", key: "ab".repeat(32) },
  };
  const fixture = {
    requestId,
    publicKey,
    privateKey,
    bundle: await sealFilesForLink(publicKey, requestId, files),
    files,
    chunk: {
      key,
      index: 0,
      count: 1,
      plain: b64(plain),
      sealed: b64(await sealChunk(fromHex(key), 0, 1, plain)),
    },
  };
  const root = fileURLToPath(new URL("../", import.meta.url));
  writeFileSync(`${root}${LINK_FILES_FIXTURE_PATH}`, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`Wrote ${LINK_FILES_FIXTURE_PATH}`);
}

void main();
