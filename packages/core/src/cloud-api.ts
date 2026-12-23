/**
 * Typed client for the bootible cloud API (packages/api Worker). Transport- and
 * auth-agnostic: pass a `fetchImpl` (defaults to global fetch) and an `authHeader`
 * provider (the Electron main supplies the better-auth session token). Mirrors the
 * Worker's routes; the row shapes match the D1 columns.
 */

export interface CloudProfileSummary {
  id: string;
  name: string;
  version: number;
  updated_at: number;
  deleted: number;
}

export interface ProfilePayload extends CloudProfileSummary {
  device_id: string | null;
  base_id: string | null;
  ui_json: string;
  secrets_enc: string | null;
}

export interface KeyMaterialDTO {
  kdf: string;
  params_json: string;
  passphrase_salt: string;
  recovery_salt: string;
  wrapped_by_passphrase: string;
  wrapped_by_recovery: string;
  updated_at: number;
}

/** A file the account keeps, as the server lists it. `info_enc` holds its key
 *  and name, encrypted with the account's key. */
export interface CloudFile {
  id: string;
  ref: string;
  size: number;
  info_enc: string;
  updated_at: number;
}

/** What the server says when a file is begun: the chunks still to send and,
 *  when some of it is already stored, a chunk to prove the file is held. */
export interface FileBegin {
  ref: string;
  missing: number[];
  challenge: { index: number; nonce: string } | null;
}

/** Minimal fetch shape — the global `fetch` satisfies it; trivial to mock. */
export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string | ArrayBuffer },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  /** The body as bytes: only a file chunk is read this way. */
  arrayBuffer?(): Promise<ArrayBuffer>;
}>;

export interface CloudApiOptions {
  baseUrl: string;
  fetchImpl?: FetchLike;
  /** Returns the auth header value (e.g. "Bearer <token>"), or undefined when signed out. */
  authHeader?: () => string | undefined;
  /** Origin header to send (better-auth rejects state-changing requests without one).
   *  A native client sets this to the API origin; browsers send it automatically. */
  origin?: string;
}

export class CloudError extends Error {
  constructor(
    readonly status: number,
    readonly op: string,
  ) {
    super(`cloud ${op} failed: HTTP ${status}`);
    this.name = "CloudError";
  }
}

export class CloudApi {
  constructor(private readonly opts: CloudApiOptions) {}

  private async req(method: string, path: string, body?: unknown) {
    const f = this.opts.fetchImpl ?? (fetch as unknown as FetchLike);
    const raw = body instanceof ArrayBuffer;
    const headers: Record<string, string> = {
      "content-type": raw ? "application/octet-stream" : "application/json",
    };
    if (this.opts.origin) headers.Origin = this.opts.origin;
    const auth = this.opts.authHeader?.();
    if (auth) headers.authorization = auth;
    return f(this.opts.baseUrl + path, {
      method,
      headers,
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
  }

  private filePath(id: string, rest = ""): string {
    return `/api/files/${encodeURIComponent(id)}${rest}`;
  }

  async listFiles(): Promise<CloudFile[]> {
    const r = await this.req("GET", "/api/files");
    if (!r.ok) throw new CloudError(r.status, "listFiles");
    return ((await r.json()) as { files: CloudFile[] }).files;
  }

  async beginFile(id: string, manifest: { size: number; chunks: string[] }): Promise<FileBegin> {
    const r = await this.req("POST", this.filePath(id, "/begin"), manifest);
    if (!r.ok) throw new CloudError(r.status, "beginFile");
    return (await r.json()) as FileBegin;
  }

  async putFileChunk(id: string, index: number, sealed: Uint8Array): Promise<void> {
    const body = sealed.buffer.slice(
      sealed.byteOffset,
      sealed.byteOffset + sealed.byteLength,
    ) as ArrayBuffer;
    const r = await this.req("PUT", this.filePath(id, `/chunks/${index}`), body);
    if (!r.ok) throw new CloudError(r.status, "putFileChunk");
  }

  async commitFile(id: string, infoEnc: string, proof?: string): Promise<void> {
    const r = await this.req("POST", this.filePath(id, "/commit"), { info_enc: infoEnc, proof });
    if (!r.ok) throw new CloudError(r.status, "commitFile");
  }

  async getFileChunk(id: string, index: number): Promise<Uint8Array> {
    const r = await this.req("GET", this.filePath(id, `/chunks/${index}`));
    if (!r.ok || !r.arrayBuffer) throw new CloudError(r.status, "getFileChunk");
    return new Uint8Array(await r.arrayBuffer());
  }

  async deleteFile(id: string): Promise<void> {
    const r = await this.req("DELETE", this.filePath(id));
    if (!r.ok) throw new CloudError(r.status, "deleteFile");
  }

  /** The signed-in account id, or null when there's no valid session. */
  async sessionAccountId(): Promise<string | null> {
    const r = await this.req("GET", "/api/auth/get-session");
    if (!r.ok) return null;
    const s = (await r.json()) as { user?: { id?: string } } | null;
    return s?.user?.id ?? null;
  }

  async listProfiles(): Promise<CloudProfileSummary[]> {
    const r = await this.req("GET", "/api/profiles");
    if (!r.ok) throw new CloudError(r.status, "listProfiles");
    return ((await r.json()) as { profiles: CloudProfileSummary[] }).profiles;
  }

  async getProfile(id: string): Promise<ProfilePayload | null> {
    const r = await this.req("GET", `/api/profiles/${encodeURIComponent(id)}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new CloudError(r.status, "getProfile");
    return (await r.json()) as ProfilePayload;
  }

  /**
   * Save a profile. With `expectVersion` the save lands only if the account's
   * copy is still at that version (null: the account has no such profile);
   * otherwise it is refused with status 409 and nothing is changed. Without
   * it the save replaces whatever is there.
   */
  async putProfile(p: ProfilePayload, expectVersion?: number | null): Promise<void> {
    const body = expectVersion === undefined ? p : { ...p, expect_version: expectVersion };
    const r = await this.req("PUT", `/api/profiles/${encodeURIComponent(p.id)}`, body);
    if (!r.ok) throw new CloudError(r.status, "putProfile");
  }

  async deleteProfile(id: string): Promise<void> {
    const r = await this.req("DELETE", `/api/profiles/${encodeURIComponent(id)}`);
    if (!r.ok) throw new CloudError(r.status, "deleteProfile");
  }

  async getKeys(): Promise<KeyMaterialDTO | null> {
    const r = await this.req("GET", "/api/keys");
    if (r.status === 404) return null;
    if (!r.ok) throw new CloudError(r.status, "getKeys");
    return (await r.json()) as KeyMaterialDTO;
  }

  async putKeys(k: KeyMaterialDTO): Promise<void> {
    const r = await this.req("PUT", "/api/keys", k);
    if (!r.ok) throw new CloudError(r.status, "putKeys");
  }

  async deleteAccount(): Promise<void> {
    const r = await this.req("DELETE", "/api/account");
    if (!r.ok) throw new CloudError(r.status, "deleteAccount");
  }
}
