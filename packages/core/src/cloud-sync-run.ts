/**
 * Sync orchestrator: drive reconcile's decisions over the cloud API with E2E
 * crypto, against an abstract local store. The Electron main supplies a real
 * store (over its profile files) and an unlocked DEK; everything here is testable
 * with an in-memory fake.
 */
import { type CloudApi, CloudError, type ProfilePayload } from "./cloud-api";
import { decryptSecrets, encryptSecrets } from "./cloud-crypto";
import { type LocalState, type RemoteState, reconcile } from "./cloud-sync";

/** A profile as the app holds it locally — secrets decrypted in memory. */
export interface LocalProfile {
  id: string;
  name: string;
  deviceModel: string | null;
  baseId: string | null;
  ui: unknown;
  secrets: unknown;
  version: number;
  updatedAt: number;
  deleted: boolean;
  lastSyncedVersion: number | null;
  /** The account this copy belongs to, or null when it has none yet. */
  owner: string | null;
  /** This computer can't say what the profile's passwords are (they were never
   *  kept here, or can't be opened), so `secrets` is empty without meaning the
   *  profile has none. The account's passwords are then left as they are. */
  secretsUnknown?: boolean;
}

/** The local profile store the orchestrator drives (implemented by the app). */
export interface LocalStore {
  list(): Promise<LocalProfile[]>;
  /** Insert/replace a profile (applies pulls + conflict copies). */
  put(p: LocalProfile): Promise<void>;
  /** Record the version that is now in sync with the cloud. The store stamps
   *  the profile with the account it syncs with, as put does. */
  markSynced(id: string, version: number): Promise<void>;
}

/** The subset of CloudApi the orchestrator needs (CloudApi satisfies it; fakes too). */
export type SyncApi = Pick<
  CloudApi,
  "listProfiles" | "getProfile" | "putProfile" | "deleteProfile"
>;

export interface SyncReport {
  pulled: string[];
  pushed: string[];
  conflicted: string[];
  failed: { id: string; error: string }[];
  /** Profiles on this computer that belong to another account: left as they
   *  are, and never sent to this one. */
  skipped: string[];
}

/** What a sync that could not start reports: nothing moved, and it is not done. */
export function syncNotRun(error: string): SyncReport {
  return { pulled: [], pushed: [], conflicted: [], failed: [{ id: "", error }], skipped: [] };
}

/** A save the account refused because another computer saved the profile first. */
export const CHANGED_ELSEWHERE =
  "This profile was changed on another computer a moment ago. Sync again to keep both sets of changes";

/** Thrown when a profile's passwords from the account can't be opened. */
export const SECRETS_UNREADABLE =
  "The passwords saved with this profile couldn't be opened with this sync key";

/**
 * Whether a profile on this computer is `account`'s to sync. A copy stamped with
 * an account belongs to that account alone. One with no stamp belongs to whoever
 * syncs it first when it has never been synced; when it has, it was synced by a
 * version of the app that kept no stamp, and it is this account's only if this
 * account has it.
 */
function belongsTo(p: LocalProfile, account: string, remoteIds: ReadonlySet<string>): boolean {
  if (p.owner) return p.owner === account;
  return p.lastSyncedVersion === null || remoteIds.has(p.id);
}

/** Local id for the imported copy of a remotely-diverged profile. */
export function conflictId(id: string): string {
  return `${id}__conflict`;
}

/**
 * Sync this computer's profiles with `account`, the account `api` and `dek`
 * belong to. Profiles that belong to another account take no part: they are not
 * sent, and a profile of the same id in this account is not copied over them.
 */
export async function runSync(
  api: SyncApi,
  dek: Uint8Array,
  store: LocalStore,
  account: string,
): Promise<SyncReport> {
  const report: SyncReport = { pulled: [], pushed: [], conflicted: [], failed: [], skipped: [] };

  const everyLocal = await store.list();
  const everyRemote = await api.listProfiles();
  const remoteIds = new Set(everyRemote.map((r) => r.id));
  const localList = everyLocal.filter((p) => belongsTo(p, account, remoteIds));
  const foreign = new Set(everyLocal.filter((p) => !localList.includes(p)).map((p) => p.id));
  report.skipped.push(...[...foreign].sort());
  const localById = new Map(localList.map((p) => [p.id, p]));
  const remoteList = everyRemote.filter((r) => !foreign.has(r.id));
  /** The version of each profile the account held when this sync listed them. */
  const listedVersion = new Map(remoteList.map((r) => [r.id, r.version]));

  const localStates: LocalState[] = localList.map((p) => ({
    id: p.id,
    version: p.version,
    deleted: p.deleted,
    lastSyncedVersion: p.lastSyncedVersion,
  }));
  const remoteStates: RemoteState[] = remoteList.map((r) => ({
    id: r.id,
    version: r.version,
    deleted: !!r.deleted,
  }));

  const toPayload = (p: LocalProfile, id = p.id): ProfilePayload => ({
    id,
    name: p.name,
    device_id: p.deviceModel, // the wire field stays `device_id` (DTO/protocol)
    base_id: p.baseId,
    ui_json: JSON.stringify(p.ui ?? {}),
    secrets_enc: null, // filled in by push (async encrypt)
    version: p.version,
    updated_at: p.updatedAt,
    deleted: p.deleted ? 1 : 0,
  });

  const pullInto = async (remoteId: string, localId: string, asConflict: boolean) => {
    const payload = await api.getProfile(remoteId);
    if (!payload) return;
    let secrets: unknown = null;
    if (payload.secrets_enc) {
      const dec = await decryptSecrets(dek, payload.secrets_enc);
      // Storing the profile without them would replace the passwords this
      // computer has with none, and the next push would do the same to the
      // account. Nothing is written, so the pull is tried again next time.
      if (!dec.ok) throw new Error(SECRETS_UNREADABLE);
      secrets = dec.value;
    }
    await store.put({
      id: localId,
      name: asConflict ? `${payload.name} (conflict)` : payload.name,
      deviceModel: payload.device_id,
      baseId: payload.base_id,
      ui: safeParse(payload.ui_json),
      secrets,
      version: asConflict ? 1 : payload.version,
      updatedAt: payload.updated_at,
      deleted: asConflict ? false : payload.deleted === 1,
      lastSyncedVersion: asConflict ? null : payload.version,
      owner: account,
    });
  };

  const push = async (p: LocalProfile) => {
    if (p.deleted) {
      await api.deleteProfile(p.id);
    } else {
      const payload = toPayload(p);
      // A computer that doesn't hold the passwords sends its choices and
      // leaves the account's passwords exactly as they are.
      payload.secrets_enc = p.secretsUnknown
        ? ((await api.getProfile(p.id))?.secrets_enc ?? null)
        : p.secrets == null
          ? null
          : await encryptSecrets(dek, p.secrets);
      // Lands only if the account's copy is still the one this sync listed. If
      // another computer saved in between, this one is not marked as synced:
      // the next sync sees both sets of changes and keeps both.
      try {
        await api.putProfile(payload, listedVersion.get(p.id) ?? null);
      } catch (e) {
        if (e instanceof CloudError && e.status === 409) throw new Error(CHANGED_ELSEWHERE);
        throw e;
      }
    }
    await store.markSynced(p.id, p.version);
  };

  for (const act of reconcile(localStates, remoteStates)) {
    try {
      if (act.type === "noop") {
        // In step, but this computer is missing the passwords and the sync key
        // is open: take them from the account now.
        const local = localById.get(act.id);
        if (local?.secretsUnknown && !local.deleted && listedVersion.has(act.id)) {
          await pullInto(act.id, act.id, false);
          report.pulled.push(act.id);
        }
        continue;
      }
      if (act.type === "pull") {
        await pullInto(act.id, act.id, false);
        report.pulled.push(act.id);
      } else if (act.type === "push") {
        const local = localById.get(act.id);
        if (local) await push(local);
        report.pushed.push(act.id);
      } else if (act.type === "keepBoth") {
        const local = localById.get(act.id);
        // Save the diverged cloud copy locally (so its edits aren't lost)...
        await pullInto(act.id, conflictId(act.id), true);
        // ...then push the local edits under the original id.
        if (local) await push(local);
        report.conflicted.push(act.id);
      }
    } catch (e) {
      report.failed.push({ id: act.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return report;
}

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}
