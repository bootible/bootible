/**
 * What the phone does after "Yes, allow" when the person also sends their saved
 * passwords (design-web-signin.md, choice B): open them with the sync
 * passphrase, lock them again for the handheld's one-time key, and leave the
 * bundle with the API. The passphrase, the sync key and the opened passwords
 * stay in this page; only the locked bundle is sent.
 *
 * For the bootible app on a handheld it does the same with the keys of the
 * files the account keeps (design-android-app-account.md, "Files kept in the
 * account").
 *
 * No DOM here, so it is tested without one. `page.ts` puts it on the page.
 */
import {
  decryptSecrets,
  type KeyMaterial,
  unlockWithPassphrase,
} from "@bootible/core/cloud-crypto";
import {
  isLinkPublicKey,
  type LinkBundle,
  type LinkFiles,
  type LinkPasswords,
  MAX_BUNDLE_CHARS,
  sealFilesForLink,
  sealForLink,
} from "@bootible/core/link-secrets";

/** How sending ended. Only "wrong" leaves the person something to try again. */
export type Sent = "sent" | "wrong" | "none" | "cannot" | "offline" | "gone";

export interface PhoneDeps {
  /** The link request's id. */
  id: string;
  /** The handheld's public half, from the QR code. */
  key: string;
  fetch: typeof fetch;
}

/** Where the handheld's key waits while a provider's sign-in takes the page away. */
export const keyStore = (id: string): string => `bootible-link-key:${id}`;

/** The handheld's key from the address the QR code opened, else the copy kept across sign-in. */
export function handheldKey(hash: string, kept: string | null): string | null {
  const inAddress = /[#&]k=([A-Za-z0-9_-]+)(?:&|$)/.exec(hash)?.[1];
  if (isLinkPublicKey(inAddress)) return inAddress;
  return isLinkPublicKey(kept) ? kept : null;
}

const same = { credentials: "same-origin" } as const;

/** The account's key material: null when it has no sync key, "offline" when it can't be read. */
export async function readKeyMaterial(get: typeof fetch): Promise<KeyMaterial | null | "offline"> {
  try {
    const res = await get("/api/keys", same);
    if (res.status === 404) return null;
    if (!res.ok) return "offline";
    const row = (await res.json()) as Record<string, unknown>;
    const params = JSON.parse(String(row.params_json)) as KeyMaterial["params"];
    return {
      kdf: "argon2id",
      params,
      passphraseSalt: String(row.passphrase_salt),
      recoverySalt: String(row.recovery_salt),
      wrappedByPassphrase: String(row.wrapped_by_passphrase),
      wrappedByRecovery: String(row.wrapped_by_recovery),
    };
  } catch {
    return "offline";
  }
}

function leave(deps: PhoneDeps, body: unknown): Promise<Response> {
  return deps.fetch(`/api/link/${deps.id}/secrets`, {
    ...same,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Tells the handheld there is nothing coming, so it stops waiting. Best effort. */
export async function sendNone(deps: Pick<PhoneDeps, "id" | "fetch">): Promise<void> {
  try {
    await leave({ ...deps, key: "" }, { none: true });
  } catch {}
}

/** Every live profile's Sunshine password, opened with the sync key. */
async function savedPasswords(deps: PhoneDeps, dek: Uint8Array): Promise<LinkPasswords | null> {
  const list = await deps.fetch("/api/profiles", same);
  if (!list.ok) return null;
  const { profiles } = (await list.json()) as { profiles?: { id: string; deleted?: number }[] };
  const passwords: LinkPasswords = {};
  for (const profile of profiles ?? []) {
    if (profile.deleted) continue;
    const res = await deps.fetch(`/api/profiles/${encodeURIComponent(profile.id)}`, same);
    if (!res.ok) return null;
    const { secrets_enc: locked } = (await res.json()) as { secrets_enc?: string | null };
    if (!locked) continue;
    const opened = await decryptSecrets(dek, locked);
    const pass = opened.ok ? (opened.value as { sunshinePass?: unknown } | null)?.sunshinePass : "";
    if (typeof pass === "string" && pass) passwords[profile.id] = { sunshinePass: pass };
  }
  return passwords;
}

/** The account's kept files as the API lists them, newest first; null when they can't be read. */
async function keptFiles(get: typeof fetch): Promise<{ id: string; info_enc: string }[] | null> {
  const res = await get("/api/files", same);
  if (!res.ok) return null;
  const { files } = (await res.json()) as {
    files?: { id: string; info_enc: string; updated_at?: number }[];
  };
  return [...(files ?? [])].sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
}

/** Whether the account keeps any file: null when that can't be read. */
export async function hasFiles(get: typeof fetch): Promise<boolean | null> {
  try {
    const files = await keptFiles(get);
    return files ? files.length > 0 : null;
  } catch {
    return null;
  }
}

/** Every kept file's name and key, opened with the sync key. */
async function savedFiles(deps: PhoneDeps, dek: Uint8Array): Promise<LinkFiles | null> {
  const kept = await keptFiles(deps.fetch);
  if (!kept) return null;
  const files: LinkFiles = {};
  for (const file of kept) {
    const opened = await decryptSecrets(dek, file.info_enc);
    const { name, key } = (opened.ok ? opened.value : {}) as { name?: unknown; key?: unknown };
    if (typeof name === "string" && typeof key === "string") files[file.id] = { name, key };
  }
  return files;
}

/** The files' keys locked for the handheld. An account with more files than one
 *  bundle holds sends its newest: the oldest are left out until it fits. */
async function sealedFiles(deps: PhoneDeps, files: LinkFiles): Promise<LinkBundle> {
  const ids = Object.keys(files);
  for (;;) {
    const some = Object.fromEntries(ids.map((id) => [id, files[id]])) as LinkFiles;
    const bundle = await sealFilesForLink(deps.key, deps.id, some);
    if (JSON.stringify(bundle).length <= MAX_BUNDLE_CHARS || ids.length <= 1) return bundle;
    ids.pop();
  }
}

/** Open the sync key, read what is to go, lock it for the handheld and leave it. */
async function send<T extends object>(
  deps: PhoneDeps,
  material: KeyMaterial,
  passphrase: string,
  read: (dek: Uint8Array) => Promise<T | null>,
  seal: (found: T) => Promise<LinkBundle>,
): Promise<Sent> {
  let dek: Uint8Array;
  try {
    const unlocked = await unlockWithPassphrase(material, passphrase);
    if (!unlocked.ok) return "wrong";
    dek = unlocked.value;
  } catch {
    // Argon2id needs the memory the key was made with; an old phone may not have it.
    await sendNone(deps);
    return "cannot";
  }
  try {
    const found = await read(dek);
    if (!found) return "offline";
    if (Object.keys(found).length === 0) {
      await sendNone(deps);
      return "none";
    }
    const res = await leave(deps, await seal(found));
    // 409: this phone already left a bundle, on a tap that looked lost.
    if (res.ok || res.status === 409) return "sent";
    return res.status === 404 ? "gone" : "offline";
  } catch {
    return "offline";
  } finally {
    dek.fill(0);
  }
}

export function sendPasswords(
  deps: PhoneDeps,
  material: KeyMaterial,
  passphrase: string,
): Promise<Sent> {
  return send(
    deps,
    material,
    passphrase,
    (dek) => savedPasswords(deps, dek),
    (passwords) => sealForLink(deps.key, deps.id, passwords),
  );
}

/** As sendPasswords, for the keys of the files the account keeps. */
export function sendFiles(
  deps: PhoneDeps,
  material: KeyMaterial,
  passphrase: string,
): Promise<Sent> {
  return send(
    deps,
    material,
    passphrase,
    (dek) => savedFiles(deps, dek),
    (files) => sealedFiles(deps, files),
  );
}
