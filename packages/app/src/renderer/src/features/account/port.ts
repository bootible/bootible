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

/** Google, GitHub, Discord or Twitch, as a way to sign in. */
export interface ProviderInfo {
  id: string;
  linked: boolean;
}

export interface Overview {
  email: string;
  /** False for an account that signs in only with a provider or a passkey. */
  hasPassword: boolean;
  /** Two-factor sign-in is on. */
  twoFactor: boolean;
  /** The account has a sync passphrase, which locks its saved passwords. */
  syncPassphrase: boolean;
  /** False when the sign-in is too old for the server to take a new passkey. */
  canAddPasskey: boolean;
  passkeys: PasskeyInfo[];
  /** Every provider this server offers, and any the account is linked to. */
  providers: ProviderInfo[];
  signIns: SignIn[];
}

/** What the person came back from a provider with, after asking to link it. */
export interface ProviderReturn {
  provider: string;
  /** The account system's word for why it was not linked, if it said one. */
  error: string | null;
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

/** How removing a passkey ended. */
export type RemovePasskeyResult =
  | "removed"
  /** The password given was not the account's. */
  | "wrong"
  /** No password on the account, and the sign-in is too old to stand as proof. */
  | "stale"
  /** It is the only way in to the account. */
  | "last";

/** What opens the sync key: the passphrase, or the recovery code when it is forgotten. */
export type SyncKeyBy = { passphrase: string } | { recoveryCode: string };

/** Why the sync key was left as it was. */
export type SyncKeyProblem =
  /** The passphrase or recovery code given does not open it. */
  | "wrong"
  /** The account has no sync passphrase (any more). */
  | "none"
  /** It was changed somewhere else between being read and being saved. */
  | "moved"
  /** This device could not do the key work. */
  | "cannot";

/** How unlinking a provider ended. */
export type UnlinkProviderResult =
  | "unlinked"
  | "wrong"
  | "stale"
  /** It is the only way in to the account. */
  | "last";

/** How asking for a new email address ended. */
export type ChangeEmailResult =
  | "sent"
  | "wrong"
  | "stale"
  /** Not an email address. */
  | "invalid"
  /** The address the account already has. */
  | "same";

/** What turning two-factor on hands back to finish with. */
export interface TwoFactorSetup {
  /** The otpauth:// address an authenticator app scans. */
  uri: string;
  /** Shown once, after the first code is confirmed. */
  backupCodes: string[];
}

export interface AccountPort {
  overview(): Promise<Overview>;
  /** Whether this place can make a passkey at all. */
  canMakePasskeys(): boolean;
  addPasskey(): Promise<AddPasskeyResult>;
  /** `password` is empty for an account that has none. */
  removePasskey(id: string, password: string): Promise<RemovePasskeyResult>;
  /**
   * Ask to move the account to a new address. `sent` means a link went to it;
   * the address changes when that link is opened. `password` is empty for an
   * account that has none.
   */
  changeEmail(next: string, password: string): Promise<ChangeEmailResult>;
  /** Changing it ends every other sign-in. */
  changePassword(current: string, next: string): Promise<"changed" | "wrong" | "weak">;
  /** For an account with no password yet. */
  setPassword(next: string): Promise<"set" | "weak" | "stale">;
  /** Begin turning two-factor on. It is on only once a code is confirmed. */
  startTwoFactor(password: string): Promise<TwoFactorSetup | "wrong">;
  confirmTwoFactor(code: string): Promise<"on" | "wrong">;
  /** Turn two-factor off, or abandon turning it on. */
  stopTwoFactor(password: string): Promise<"off" | "wrong">;
  /** A new set; the old codes stop working. */
  newBackupCodes(password: string): Promise<string[] | "wrong">;
  /**
   * Begin linking a provider. `leaving` means this place is on its way to the
   * provider, which sends the person back when they have signed in there.
   */
  linkProvider(id: string, password: string): Promise<"leaving" | "wrong" | "stale">;
  unlinkProvider(id: string, password: string): Promise<UnlinkProviderResult>;
  /**
   * Give the sync key a new passphrase. The key work is done where this runs:
   * neither passphrase, nor the recovery code, is sent anywhere. `weak` is a
   * new passphrase under 8 characters.
   */
  changeSyncPassphrase(by: SyncKeyBy, next: string): Promise<"changed" | "weak" | SyncKeyProblem>;
  /** A new recovery code, shown once. The old one stops working. */
  newRecoveryCode(passphrase: string): Promise<{ code: string } | SyncKeyProblem>;
  /**
   * Delete the account and everything bootible holds for it. There is no way
   * back. `password` is empty for an account that has none.
   */
  deleteAccount(password: string): Promise<"deleted" | "wrong" | "stale">;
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
