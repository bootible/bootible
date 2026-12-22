/**
 * Saved passwords on their way from a phone to a handheld (design-web-signin.md,
 * "Saved passwords", choice B), and the keys of the files an account keeps on
 * their way to the bootible app on a handheld (design-android-app-account.md,
 * "Files kept in the account").
 *
 * The handheld makes a one-time key pair and shows the public half in its QR
 * code. The phone, which has opened the passwords with the sync passphrase, locks
 * them for that key and leaves the bundle with bootible's server. The server
 * holds neither private half, so it cannot open what it keeps.
 *
 * ECDH P-256, HKDF-SHA-256 and AES-256-GCM, all WebCrypto: this runs in a
 * browser, in Node and in a Worker.
 */

/** A handheld's one-time pair. The private half cannot be read out of the page. */
export interface LinkKeyPair {
  /** The raw point, base64url without padding: what goes in the QR code. */
  publicKey: string;
  privateKey: CryptoKey;
}

/** What the server keeps: the phone's one-time public half and the locked passwords. */
export interface LinkBundle {
  v: 1;
  epk: string;
  sealed: string;
}

/** The passwords the setup page can act on, by profile id. */
export type LinkPasswords = Record<string, { sunshinePass: string }>;

/** What the app on a handheld needs to read a kept file, by the file's id: its
 *  name, and its key in hex. */
export type LinkFiles = Record<string, { name: string; key: string }>;

/** The most a bundle's JSON may be. */
export const MAX_BUNDLE_CHARS = 16_384;

const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;
const INFO = new TextEncoder().encode("bootible-link-secrets-v1");
const POINT_BYTES = 65;
const POINT_CHARS = 87;
const IV_BYTES = 12;

function toB64Url(bytes: Uint8Array): string {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
    return bytes;
  } catch {
    return null;
  }
}

/** A request id is 32 hex characters; its 16 bytes tie a bundle to its request. */
function requestSalt(requestId: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[a-f0-9]{32}$/.test(requestId)) return null;
  const bytes = new Uint8Array(16);
  for (let at = 0; at < 16; at += 1) bytes[at] = Number.parseInt(requestId.substr(at * 2, 2), 16);
  return bytes;
}

/** True for a public half as the QR code carries it. */
export function isLinkPublicKey(text: unknown): text is string {
  if (typeof text !== "string" || text.length !== POINT_CHARS) return false;
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return false;
  const bytes = fromB64(text);
  return bytes !== null && bytes.length === POINT_BYTES && bytes[0] === 0x04;
}

export async function newLinkKeyPair(): Promise<LinkKeyPair> {
  // Made extractable only to read the public half out; the private half is then
  // brought back in as a key that cannot be exported.
  const made = await crypto.subtle.generateKey(CURVE, true, ["deriveBits"]);
  const publicKey = toB64Url(new Uint8Array(await crypto.subtle.exportKey("raw", made.publicKey)));
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", made.privateKey);
  const privateKey = await crypto.subtle.importKey("pkcs8", pkcs8, CURVE, false, ["deriveBits"]);
  return { publicKey, privateKey };
}

async function sharedKey(
  mine: CryptoKey,
  theirs: string,
  requestId: string,
  use: "encrypt" | "decrypt",
): Promise<CryptoKey | null> {
  const salt = requestSalt(requestId);
  const point = isLinkPublicKey(theirs) ? fromB64(theirs) : null;
  if (!salt || !point) return null;
  try {
    const other = await crypto.subtle.importKey("raw", point, CURVE, false, []);
    const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: other }, mine, 256);
    const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info: INFO },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      [use],
    );
  } catch {
    return null;
  }
}

async function seal(
  publicKey: string,
  requestId: string,
  payload: { passwords: LinkPasswords } | { files: LinkFiles },
): Promise<LinkBundle> {
  const pair = await crypto.subtle.generateKey(CURVE, true, ["deriveBits"]);
  const key = await sharedKey(pair.privateKey, publicKey, requestId, "encrypt");
  if (!key) throw new Error("not a handheld's key or request");
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const text = new TextEncoder().encode(JSON.stringify({ v: 1, ...payload }));
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, text));
  const sealed = new Uint8Array(iv.length + locked.length);
  sealed.set(iv);
  sealed.set(locked, iv.length);
  let binary = "";
  for (const b of sealed) binary += String.fromCharCode(b);
  return {
    v: 1,
    epk: toB64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
    sealed: btoa(binary),
  };
}

/** Locks passwords for a handheld's public half. Throws when the key or id is not one. */
export function sealForLink(
  publicKey: string,
  requestId: string,
  passwords: LinkPasswords,
): Promise<LinkBundle> {
  return seal(publicKey, requestId, { passwords });
}

/** Locks kept files' names and keys for a handheld's public half. Throws when the
 *  key or id is not one. */
export function sealFilesForLink(
  publicKey: string,
  requestId: string,
  files: LinkFiles,
): Promise<LinkBundle> {
  return seal(publicKey, requestId, { files });
}

/** A bundle of the right shape and size, or null. The server checks no more than this. */
export function parseLinkBundle(value: unknown): LinkBundle | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const given = value as Record<string, unknown>;
  if (Object.keys(given).some((key) => key !== "v" && key !== "epk" && key !== "sealed"))
    return null;
  const { v, epk, sealed } = given;
  if (v !== 1 || !isLinkPublicKey(epk)) return null;
  if (typeof sealed !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(sealed)) return null;
  const bundle: LinkBundle = { v: 1, epk, sealed };
  return JSON.stringify(bundle).length <= MAX_BUNDLE_CHARS ? bundle : null;
}

function asPasswords(value: unknown): LinkPasswords | null {
  if (!value || typeof value !== "object") return null;
  const { v, passwords } = value as { v?: unknown; passwords?: unknown };
  if (v !== 1 || !passwords || typeof passwords !== "object" || Array.isArray(passwords))
    return null;
  const out: LinkPasswords = {};
  for (const [id, held] of Object.entries(passwords as Record<string, unknown>)) {
    const pass = (held as { sunshinePass?: unknown } | null)?.sunshinePass;
    if (typeof pass === "string" && pass) out[id] = { sunshinePass: pass };
  }
  return out;
}

const FILE_KEY = /^[0-9a-f]{64}$/;

function asFiles(value: unknown): LinkFiles | null {
  if (!value || typeof value !== "object") return null;
  const { v, files } = value as { v?: unknown; files?: unknown };
  if (v !== 1 || !files || typeof files !== "object" || Array.isArray(files)) return null;
  const out: LinkFiles = {};
  for (const [id, held] of Object.entries(files as Record<string, unknown>)) {
    const { name, key } = (held ?? {}) as { name?: unknown; key?: unknown };
    if (typeof name === "string" && typeof key === "string" && FILE_KEY.test(key)) {
      out[id] = { name, key };
    }
  }
  return out;
}

/** What a bundle holds once opened with the handheld's private half; null for
 *  anything that will not open. */
async function open(privateKey: CryptoKey, requestId: string, bundle: unknown): Promise<unknown> {
  const parsed = parseLinkBundle(bundle);
  if (!parsed) return null;
  const key = await sharedKey(privateKey, parsed.epk, requestId, "decrypt");
  const sealed = fromB64(parsed.sealed);
  if (!key || !sealed || sealed.length <= IV_BYTES) return null;
  try {
    const text = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.slice(0, IV_BYTES) },
      key,
      sealed.slice(IV_BYTES),
    );
    return JSON.parse(new TextDecoder().decode(text)) as unknown;
  } catch {
    return null;
  }
}

/** Opens a bundle of passwords with the handheld's private half. Null for anything that will not open. */
export async function openFromLink(
  privateKey: CryptoKey,
  requestId: string,
  bundle: unknown,
): Promise<LinkPasswords | null> {
  return asPasswords(await open(privateKey, requestId, bundle));
}

/** Opens a bundle of kept files' keys with the handheld's private half. Null for
 *  anything that will not open. */
export async function openFilesFromLink(
  privateKey: CryptoKey,
  requestId: string,
  bundle: unknown,
): Promise<LinkFiles | null> {
  return asFiles(await open(privateKey, requestId, bundle));
}
