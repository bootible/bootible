/**
 * Local profile files (the single source of truth for both the profile UI and
 * cloud sync). Files live under userData/profiles, keyed by a stable id, with
 * encrypted secrets and cloud-sync metadata (version / lastSyncedVersion /
 * updatedAt / deleted). The renderer works by display name; sync works by id.
 *
 * Passwords are locked by this computer's own secret store (os-vault.ts). On a
 * computer without one they are locked with the account's sync key while it is
 * open, and otherwise not kept at all: never written in a form anyone can read.
 *
 * One folder holds the profiles of everyone who signs in to bootible under this
 * computer login, so each copy is stamped with the account it belongs to
 * (`owner`), and a sync only ever takes the signed-in account's own. While an
 * account is signed in, another account's profiles are not listed, loaded,
 * changed or deleted: a change made to one would go to its owner's account at
 * their next sync.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import {
  CURRENT_PROFILE_VERSION,
  decryptSecrets,
  deviceFamilyOf,
  encryptSecrets,
  LOCAL_CHANGED,
  type LocalProfile,
  type LocalStore,
  migrateProfile,
  type PersistedProfile,
  type Profile,
  type ProfileSaveResult,
  type ProfileSummary,
} from "@bootible/core";
import { app, safeStorage } from "electron";
import { osVault } from "./os-vault";

// Re-export the core profile types so existing consumers (main/index.ts) keep
// importing them from here.
export type { Profile, ProfileSummary };

// The persisted shape + its migration live in core (pure, tested); this file adds
// encryption + file I/O. schemaVersion/deviceFamily are stamped by write().
type StoredProfile = PersistedProfile;
type WritableProfile = Omit<PersistedProfile, "schemaVersion" | "deviceFamily">;

function dir(): string {
  return join(app.getPath("userData"), "profiles");
}
function safeName(id: string): string {
  return id.replace(/[^a-zA-Z0-9 _-]/g, "_").trim() || "profile";
}

/** The account signed in to bootible here, once the service has said whose the
 *  session is. cloud.ts keeps it current; null when signed out or not yet known. */
let account: string | null = null;
export function setProfileAccount(id: string | null): void {
  account = id;
}

type Secrets = Record<string, string>;

/** The account's sync key while it is open, from cloud.ts. Null when locked. */
let syncKey: () => Uint8Array | null = () => null;
export function setProfileSyncKey(source: () => Uint8Array | null): void {
  syncKey = source;
}

/** Marks passwords locked with the sync key. The other form is base64, which
 *  has no colon in it. */
const SYNC_KEY_FORM = "dek:";

/**
 * Lock passwords for the profile file. Null when there is nowhere safe to keep
 * them: no secret store on this computer, and no open sync key of the account
 * the profile belongs to.
 */
async function lockSecrets(secrets: Secrets, owner: string | undefined): Promise<string | null> {
  if (Object.keys(secrets).length === 0) return "";
  if (osVault()) return safeStorage.encryptString(JSON.stringify(secrets)).toString("base64");
  const key = syncKey();
  if (key && account && owner === account) {
    return SYNC_KEY_FORM + (await encryptSecrets(key, secrets));
  }
  return null;
}

/** A profile's passwords, or null when this computer can't say what they are:
 *  they were not kept here, or what locks them is not open. */
async function openSecrets(s: StoredProfile): Promise<Secrets | null> {
  if (!s.secretsEnc) return s.secretsUnkept ? null : {};
  if (s.secretsEnc.startsWith(SYNC_KEY_FORM)) {
    const key = syncKey();
    if (!key) return null;
    const opened = await decryptSecrets(key, s.secretsEnc.slice(SYNC_KEY_FORM.length));
    return opened.ok ? (opened.value as Secrets) : null;
  }
  if (!safeStorage.isEncryptionAvailable()) return null;
  try {
    return JSON.parse(safeStorage.decryptString(Buffer.from(s.secretsEnc, "base64")));
  } catch {
    return null;
  }
}

/**
 * What to write for a profile's passwords. When they can't be locked, what is
 * already on disk stays, so passwords that are only locked right now are never
 * replaced by none.
 */
async function secretsToStore(
  secrets: Secrets,
  owner: string | undefined,
  prev: StoredProfile | null,
): Promise<{ secretsEnc: string; secretsUnkept: boolean; kept: boolean }> {
  const typed = Object.keys(secrets).length > 0;
  // The screen had no passwords to show for this profile, so "none" from it is
  // not a choice the person made.
  if (!typed && prev && (await openSecrets(prev)) === null) {
    return { secretsEnc: prev.secretsEnc, secretsUnkept: prev.secretsUnkept === true, kept: true };
  }
  const locked = await lockSecrets(secrets, owner);
  if (locked !== null) return { secretsEnc: locked, secretsUnkept: false, kept: true };
  const secretsEnc = prev?.secretsEnc ?? "";
  return {
    secretsEnc,
    secretsUnkept: secretsEnc === "" || prev?.secretsUnkept === true,
    kept: false,
  };
}

interface Entry {
  file: string;
  profile: StoredProfile;
}

function readEntries(): Entry[] {
  if (!existsSync(dir())) return [];
  return readdirSync(dir())
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => {
      const file = join(dir(), f);
      try {
        // Migrate/validate via core; unrecoverable entries drop out (null).
        const profile = migrateProfile(JSON.parse(readFileSync(file, "utf8")), Date.now());
        return profile ? [{ file, profile }] : [];
      } catch {
        return [];
      }
    });
}
const readAll = (): StoredProfile[] => readEntries().map((e) => e.profile);

/**
 * The file a profile is kept in. One already on disk keeps its file. A new one
 * takes the plain form of its id, unless a file of that name is there already:
 * "Deck.1" and "Deck_1" both come out as Deck_1, and Windows reads "deck" and
 * "Deck" as one name. It then takes the next free name, so one profile is never
 * written over another.
 */
function fileFor(id: string): string {
  const entries = readEntries();
  const own = entries.find((e) => e.profile.id === id);
  if (own) return own.file;
  const taken = new Set(entries.map((e) => basename(e.file).toLowerCase()));
  for (let n = 1; ; n++) {
    const name = `${safeName(id)}${n === 1 ? "" : `-${n}`}.json`;
    const file = join(dir(), name);
    if (!taken.has(name.toLowerCase()) && !existsSync(file)) return file;
  }
}

/** How many earlier copies of one profile are kept beside it. */
const PREVIOUS_COPIES = 5;

/**
 * Before a profile's choices are replaced, by a save here or by a copy from the
 * account, put the file as it stands in profiles/previous. A profile saved over
 * by mistake is then still on this computer. Never stops the save itself.
 */
function keepPrevious(next: StoredProfile, current: string): void {
  try {
    if (!existsSync(current)) return;
    const text = readFileSync(current, "utf8");
    const before = JSON.parse(text) as Partial<StoredProfile>;
    const same =
      JSON.stringify(before.ui) === JSON.stringify(next.ui) &&
      before.secretsEnc === next.secretsEnc &&
      before.deleted === next.deleted;
    if (same) return;
    const previous = join(dir(), "previous");
    mkdirSync(previous, { recursive: true });
    const prefix = `${basename(current, ".json")}.v`;
    writeFileSync(
      join(previous, `${prefix}${before.version ?? 0}.${Date.now()}.json`),
      text,
      "utf8",
    );
    const copies = readdirSync(previous)
      .filter((f) => f.startsWith(prefix))
      .map((f) => ({ f, at: statSync(join(previous, f)).mtimeMs }))
      .sort((a, b) => b.at - a.at);
    for (const old of copies.slice(PREVIOUS_COPIES)) unlinkSync(join(previous, old.f));
  } catch {
    // A copy that can't be kept is not a reason to refuse the save.
  }
}

function write(s: WritableProfile): void {
  mkdirSync(dir(), { recursive: true });
  const full: StoredProfile = {
    ...s,
    schemaVersion: CURRENT_PROFILE_VERSION,
    deviceFamily: deviceFamilyOf(s.deviceModel),
  };
  const file = fileFor(full.id);
  keepPrevious(full, file);
  writeFileSync(file, JSON.stringify(full, null, 2), "utf8");
}

const byId = (id: string) => readAll().find((p) => p.id === id) ?? null;

/** Whether the person at the screen may see and change a profile: one that is
 *  theirs or nobody's, and any of them while nobody is signed in. */
const visible = (p: StoredProfile): boolean => !p.owner || !account || p.owner === account;

/** The profile the screen means by a name: the signed-in account's own before
 *  one that is nobody's, and never another account's. */
function byName(name: string): StoredProfile | null {
  const named = readAll().filter((p) => p.name === name && visible(p));
  return named.find((p) => p.owner) ?? named[0] ?? null;
}

/** An id for a new profile: its name, unless a profile here already has that
 *  id (another account's, which this one must not replace). */
function newId(name: string): string {
  const taken = new Set(readAll().map((p) => p.id));
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) {
    if (!taken.has(`${name}-${n}`)) return `${name}-${n}`;
  }
}

// ── Renderer-facing API (keyed by display name) ──────────────────────────────
export function listProfiles(): ProfileSummary[] {
  return readAll()
    .filter((p) => !p.deleted && visible(p))
    .map((p) => ({
      name: p.name,
      deviceModel: p.deviceModel,
      instanceId: p.instanceId,
      baseId: p.baseId,
      savedAt: p.savedAt,
    }));
}

const SAVE_FAILED =
  "This computer wouldn't write the file. Check its disk has room, then try again.";

/** Save a profile. A failure comes back as `{ ok: false, error }` with the
 *  reason in plain words, never as a thrown error the screen can't explain. */
export async function saveProfile(p: Profile): Promise<ProfileSaveResult> {
  try {
    return await store(p);
  } catch {
    return { ok: false, name: p.name, error: SAVE_FAILED };
  }
}

async function store(p: Profile): Promise<ProfileSaveResult> {
  const prev = byName(p.name);
  // A profile stays with the account it already belongs to. One that is
  // nobody's, or new, belongs to whoever is signed in when it is saved, and to
  // nobody when signed out.
  const owner = prev?.owner ?? account ?? undefined;
  // Taking a profile that an older app synced without saying with whom: what
  // it was in step with is not known to be this account's copy, so it counts
  // as never synced, and a profile of the same id in the account is kept too.
  const taken = !!prev && !prev.owner && !!account && prev.lastSyncedVersion !== null;
  const secrets = await secretsToStore(p.secrets ?? {}, owner, prev);
  const id = prev?.id ?? newId(p.name);
  write({
    id,
    name: p.name,
    deviceModel: p.deviceModel,
    instanceId: p.instanceId ?? prev?.instanceId,
    baseId: p.baseId,
    savedAt: new Date().toISOString(),
    ui: p.ui,
    secretsEnc: secrets.secretsEnc,
    ...(secrets.secretsUnkept ? { secretsUnkept: true } : {}),
    version: (prev?.version ?? 0) + 1,
    lastSyncedVersion: taken ? null : (prev?.lastSyncedVersion ?? null),
    updatedAt: Date.now(),
    deleted: false,
    ...(owner ? { owner } : {}),
  });
  return { ok: true, name: p.name, id, ...(secrets.kept ? {} : { passwordsNotKept: true }) };
}

export async function loadProfile(name: string): Promise<Profile | null> {
  const s = byName(name);
  if (!s || s.deleted) return null;
  const secrets = await openSecrets(s);
  return {
    name: s.name,
    deviceModel: s.deviceModel,
    instanceId: s.instanceId,
    baseId: s.baseId,
    ui: s.ui,
    secrets: secrets ?? {},
    ...(secrets === null ? { secretsMissing: true } : {}),
  };
}

export function deleteProfile(name: string): { ok: boolean } {
  const s = byName(name);
  if (!s) return { ok: false };
  // Tombstone (not hard-delete) so the deletion syncs; the UI filters these out.
  write({ ...s, deleted: true, version: s.version + 1, updatedAt: Date.now() });
  return { ok: true };
}

// ── Cloud-sync LocalStore (keyed by stable id; secrets decrypted in memory) ──
/** Thrown when a sync tries to write a copy that belongs to another account. */
const NOT_THIS_ACCOUNT = "This profile belongs to another bootible account on this computer";
/** Thrown when the sign-in a sync started with is no longer the one in use. */
const SIGN_IN_CHANGED = "The sign-in changed while syncing, so the sync stopped";

/**
 * The profiles on this computer, for a sync with `syncAccount`. Every copy the
 * sync writes or marks as synced is stamped as that account's, and none that is
 * another account's is ever written. `current` says whether the sign-in the
 * sync started with is still the one in use; once it is not, nothing more is
 * written.
 */
export function makeLocalStore(
  syncAccount: string,
  current: () => boolean = () => true,
): LocalStore {
  /** The copy a sync may write over, read at the last moment before it does. */
  const writable = (id: string): StoredProfile | null => {
    if (!current()) throw new Error(SIGN_IN_CHANGED);
    const s = byId(id);
    if (s?.owner && s.owner !== syncAccount) throw new Error(NOT_THIS_ACCOUNT);
    return s;
  };
  return {
    async list(): Promise<LocalProfile[]> {
      return Promise.all(
        readAll().map(async (s) => {
          const secrets = await openSecrets(s);
          return {
            id: s.id,
            name: s.name,
            deviceModel: s.deviceModel ?? null,
            baseId: s.baseId ?? null,
            ui: s.ui,
            secrets: secrets ?? {},
            ...(secrets === null ? { secretsUnknown: true } : {}),
            version: s.version,
            updatedAt: s.updatedAt,
            deleted: s.deleted,
            lastSyncedVersion: s.lastSyncedVersion,
            owner: s.owner ?? null,
          };
        }),
      );
    },
    async put(p: LocalProfile, basedOn: number | null): Promise<void> {
      const secrets = await secretsToStore(
        (p.secrets as Secrets) ?? {},
        syncAccount,
        // What the account sent replaces what is here, readable or not.
        null,
      );
      // Read after the last wait: a save made while the account was answering
      // is seen here, and is not replaced.
      const prev = writable(p.id);
      if ((prev?.version ?? null) !== basedOn) throw new Error(LOCAL_CHANGED);
      write({
        id: p.id,
        name: p.name,
        deviceModel: p.deviceModel ?? undefined,
        // instanceId is per-physical-unit and isn't synced — keep the local value.
        instanceId: prev?.instanceId,
        baseId: p.baseId ?? undefined,
        savedAt: prev?.savedAt ?? new Date().toISOString(),
        ui: (p.ui as Record<string, unknown>) ?? {},
        secretsEnc: secrets.secretsEnc,
        ...(secrets.secretsUnkept ? { secretsUnkept: true } : {}),
        version: p.version,
        lastSyncedVersion: p.lastSyncedVersion,
        updatedAt: p.updatedAt,
        deleted: p.deleted,
        owner: syncAccount,
      });
    },
    async markSynced(id: string, version: number, basedOn: number): Promise<void> {
      const s = writable(id);
      if (!s) return;
      // Saved again since the sync read it: it stays ahead of what was sent.
      const next = s.version === basedOn ? version : Math.max(s.version, version + 1);
      write({ ...s, version: next, lastSyncedVersion: version, owner: syncAccount });
    },
  };
}
