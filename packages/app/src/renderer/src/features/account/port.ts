// What the account space needs from wherever it runs. The web page reaches the
// account with the browser's sign-in cookie (./http-port); the app will reach it
// through its main process. The screens know only this.

export interface PasskeyInfo {
  id: string;
  name: string | null;
  /** True when the device's maker keeps it on the person's other devices too. */
  synced: boolean;
  createdAt: string | null;
}

export interface SignIn {
  id: string;
  device: string;
  startedAt: string;
  lastUsedAt: string;
  /** The sign-in this screen is using. */
  current: boolean;
}

export interface Overview {
  email: string;
  /** False when the sign-in is too old for the server to take a new passkey. */
  canAddPasskey: boolean;
  passkeys: PasskeyInfo[];
  signIns: SignIn[];
}

/** Why a call to the account did not go through. */
export type AccountFailure =
  /** The sign-in has ended. */
  | "signed-out"
  /** Too many tries. */
  | "busy"
  /** The server could not be reached, or failed. */
  | "offline"
  /** The server said no to this request. */
  | "refused";

export class AccountError extends Error {
  constructor(readonly kind: AccountFailure) {
    super(kind);
    this.name = "AccountError";
  }
}

/** How adding a passkey ended. */
export type AddPasskeyResult =
  | "added"
  /** This device already holds one for the account. */
  | "have"
  /** The device's prompt was closed. */
  | "stopped"
  /** The sign-in is too old; signing in again fixes it. */
  | "stale";

export interface AccountPort {
  overview(): Promise<Overview>;
  /** Whether this place can make a passkey at all. */
  canMakePasskeys(): boolean;
  addPasskey(): Promise<AddPasskeyResult>;
  removePasskey(id: string): Promise<void>;
  endSignIn(id: string): Promise<void>;
  endOtherSignIns(): Promise<void>;
  signOut(): Promise<void>;
}

/** The words for a failure, the same in every section. */
export function failureText(error: unknown, refused: string): string {
  const kind = error instanceof AccountError ? error.kind : "offline";
  if (kind === "busy") return "Too many tries. Wait a minute, then try again.";
  if (kind === "refused") return refused;
  if (kind === "signed-out") return "You've been signed out. Sign in again.";
  return "Couldn't reach bootible. Check your connection and try again.";
}
