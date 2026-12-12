import type { CloudProfileSummary, ProfilePayload } from "@bootible/core";
import {
  type LinkKeyPair,
  type LinkPasswords,
  newLinkKeyPair,
  openFromLink,
} from "@bootible/core/browser";

export const POLL_MS = 3000;

/** Polls that fail in a row before the page says it can't reach bootible. */
const FAILURES_BEFORE_UNREACHABLE = 3;

/**
 * A request with no answer by then is given up. Without this a request that hangs
 * when the Wi-Fi drops would hold up the next poll and the expiry check for minutes.
 */
const REQUEST_TIMEOUT_MS = 10_000;

/** api.bootible.dev on bootible.dev; api.staging.bootible.dev anywhere else. */
export function apiBase(host: string): string {
  return host === "bootible.dev" ? "https://api.bootible.dev" : "https://api.staging.bootible.dev";
}

/**
 * What the phone opens when it scans the code on the page. `key` is the public
 * half of this request's one-time key. It rides after the #, which a browser
 * keeps to itself: neither bootible.dev nor the API is sent it.
 */
export function qrAddress(origin: string, id: string, key?: string): string {
  return key ? `${origin}/l/${id}#k=${key}` : `${origin}/l/${id}`;
}

export interface LinkSession {
  id: string;
  code: string;
  expiresAt: number;
}

export type LinkEvent =
  | { kind: "approved" }
  | { kind: "refused" }
  | { kind: "expired" }
  | { kind: "unreachable" }
  | { kind: "reachable" };

export interface LinkClient {
  /** Starts a request and begins asking every POLL_MS until approved, refused or expired. */
  start(onEvent: (e: LinkEvent) => void): Promise<LinkSession>;
  stop(): void;
  /** A token is held and not past its expiry. */
  signedIn(): boolean;
  /** The email of the account that approved, while signed in; null otherwise or when it has none. */
  account(): string | null;
  /** Throws SignInEnded when the token is gone or no longer accepted. */
  profiles(): Promise<CloudProfileSummary[]>;
  profile(id: string): Promise<ProfilePayload>;
  /** Drops the token, and any saved passwords with it. */
  forget(): void;
  /**
   * Once approved: asks every POLL_MS for the saved passwords the phone may
   * send, until they come, the phone says there are none, or the sign-in ends.
   * It goes on after the view is left, because the phone takes longer over a
   * passphrase than a person takes to pick a profile. `onArrive` runs once,
   * when passwords that open have come. A second call only replaces `onArrive`.
   */
  collectPasswords?(onArrive: () => void): void;
  /** The public half of the current request's one-time key, for the QR code.
   *  Null where the browser cannot make one; passwords then never arrive. */
  key?(): string | null;
  /** Saved passwords have arrived and the sign-in still holds. */
  hasPasswords?(): boolean;
  /** A profile's saved Sunshine password, while signed in; null when there is none. */
  password?(profileId: string): string | null;
}

/** The token is missing, past its hour, or refused by the server. */
export class SignInEnded extends Error {
  constructor() {
    super("The sign-in has ended.");
    this.name = "SignInEnded";
  }
}

/**
 * The start request failed. `status` is the HTTP status (429 when asked too
 * often, 403 when this page's address isn't allowed), or 0 when the request
 * never got an answer.
 */
export class LinkStartError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(status === 0 ? "Couldn't reach bootible." : `The link request failed (${status}).`);
    this.name = "LinkStartError";
    this.status = status;
  }
}

interface PollAnswer {
  state: "waiting" | "refused" | "expired" | "approved";
  token?: string;
  expiresAt?: number;
  email?: string;
}

/**
 * The secret, the token, the private half of the one-time key and any saved
 * passwords live in this closure only: never in storage, an address or a log.
 * Nothing is sent with cookies.
 */
export function createLinkClient(
  base: string,
  get: typeof fetch = (input, init) => fetch(input, init),
  now: () => number = () => Date.now(),
): LinkClient {
  // The account's email rides with the token, so whatever drops the token drops it too.
  let token: { value: string; expiresAt: number; email: string | null } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Each start gets a number; a late answer from an older one is ignored.
  let run = 0;
  // What collecting the phone's saved passwords needs, from approval until it ends.
  let held: { id: string; secret: string; privateKey: CryptoKey } | null = null;
  let passwords: LinkPasswords = {};
  let collecting = 0;
  let collectTimer: ReturnType<typeof setTimeout> | null = null;
  let onPasswords: (() => void) | null = null;
  let publicKey: string | null = null;

  function stopCollecting(): void {
    collecting += 1;
    if (collectTimer !== null) clearTimeout(collectTimer);
    collectTimer = null;
    held = null;
    onPasswords = null;
  }

  /** `get`, aborted if it has not answered within REQUEST_TIMEOUT_MS. */
  async function timed(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await get(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  }

  function stop(): void {
    run += 1;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  async function start(onEvent: (e: LinkEvent) => void): Promise<LinkSession> {
    stop();
    const mine = run;
    let started: Response;
    try {
      started = await timed(`${base}/api/link`, { method: "POST", credentials: "omit" });
    } catch {
      throw new LinkStartError(0);
    }
    if (!started.ok) throw new LinkStartError(started.status);
    const { id, code, secret, expiresAt } = (await started.json()) as LinkSession & {
      secret: string;
    };
    // Another start or a stop came in while this one was waiting.
    if (mine !== run) return { id, code, expiresAt };
    // A new request: whatever an earlier one was still collecting is not this one's.
    stopCollecting();
    passwords = {};
    publicKey = null;
    let pair: LinkKeyPair | null = null;
    try {
      pair = await newLinkKeyPair();
    } catch {
      // No WebCrypto here. Signing in still works; the script asks for passwords.
      pair = null;
    }
    if (mine !== run) return { id, code, expiresAt };
    publicKey = pair?.publicKey ?? null;

    let failures = 0;
    let unreachable = false;

    const finish = (e: LinkEvent): void => {
      stop();
      onEvent(e);
    };

    const poll = async (): Promise<void> => {
      timer = null;
      if (now() >= expiresAt) {
        finish({ kind: "expired" });
        return;
      }
      let answer: PollAnswer | null = null;
      try {
        const r = await timed(`${base}/api/link/${id}`, {
          headers: { "X-Link-Secret": secret },
          credentials: "omit",
        });
        if (r.ok) answer = (await r.json()) as PollAnswer;
      } catch {
        answer = null;
      }
      if (mine !== run) return;

      if (answer === null) {
        failures += 1;
        if (failures >= FAILURES_BEFORE_UNREACHABLE && !unreachable) {
          unreachable = true;
          onEvent({ kind: "unreachable" });
        }
      } else {
        failures = 0;
        if (unreachable) {
          unreachable = false;
          onEvent({ kind: "reachable" });
        }
        if (answer.state === "approved" && answer.token && answer.expiresAt) {
          token = {
            value: answer.token,
            expiresAt: answer.expiresAt,
            email: answer.email || null,
          };
          held = pair ? { id, secret, privateKey: pair.privateKey } : null;
          finish({ kind: "approved" });
          return;
        }
        if (answer.state === "refused" || answer.state === "expired") {
          finish({ kind: answer.state });
          return;
        }
      }
      timer = setTimeout(poll, POLL_MS);
    };

    timer = setTimeout(poll, POLL_MS);
    return { id, code, expiresAt };
  }

  function collectPasswords(onArrive: () => void): void {
    if (!held) return;
    const live = onPasswords !== null;
    onPasswords = onArrive;
    if (live) return;
    const mine = ++collecting;
    const { id, secret, privateKey } = held;

    const ask = async (): Promise<void> => {
      collectTimer = null;
      if (mine !== collecting) return;
      if (!signedIn()) {
        stopCollecting();
        return;
      }
      let answer: Response | null = null;
      try {
        answer = await timed(`${base}/api/link/${id}/secrets`, {
          headers: { "X-Link-Secret": secret },
          credentials: "omit",
        });
      } catch {
        answer = null;
      }
      if (mine !== collecting) return;
      if (answer?.status === 200) {
        // A bundle that will not open (another key, altered on the way) is no
        // bundle: the script asks, as it does without one.
        const opened = await openFromLink(privateKey, id, await answer.json().catch(() => null));
        if (mine !== collecting) return;
        const arrived = onPasswords;
        stopCollecting();
        if (opened && Object.keys(opened).length > 0) {
          passwords = opened;
          arrived?.();
        }
        return;
      }
      // 204: not yet. No answer, 429 or a server fault: ask again. Anything else
      // (404: none are coming) ends it.
      const again =
        answer === null || answer.status === 204 || answer.status === 429 || answer.status >= 500;
      if (!again) {
        stopCollecting();
        return;
      }
      collectTimer = setTimeout(ask, POLL_MS);
    };
    void ask();
  }

  function signedIn(): boolean {
    return token !== null && now() < token.expiresAt;
  }

  async function read(path: string): Promise<Response> {
    if (!token || !signedIn()) {
      token = null;
      throw new SignInEnded();
    }
    let r: Response;
    try {
      r = await timed(`${base}${path}`, {
        headers: { Authorization: `Link ${token.value}` },
        credentials: "omit",
      });
    } catch {
      throw new Error("Reading your profiles failed (0).");
    }
    if (r.status === 401) {
      token = null;
      throw new SignInEnded();
    }
    if (!r.ok) throw new Error(`Reading your profiles failed (${r.status}).`);
    return r;
  }

  return {
    start,
    stop,
    signedIn,
    account() {
      return token && signedIn() ? token.email : null;
    },
    async profiles() {
      const r = await read("/api/profiles");
      return ((await r.json()) as { profiles: CloudProfileSummary[] }).profiles;
    },
    async profile(id) {
      const r = await read(`/api/profiles/${encodeURIComponent(id)}`);
      return (await r.json()) as ProfilePayload;
    },
    forget() {
      token = null;
      stopCollecting();
      passwords = {};
    },
    collectPasswords,
    key() {
      return publicKey;
    },
    hasPasswords() {
      return signedIn() && Object.keys(passwords).length > 0;
    },
    password(profileId) {
      return signedIn() ? (passwords[profileId]?.sunshinePass ?? null) : null;
    },
  };
}
