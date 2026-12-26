/**
 * The tiny slice of renderer state that's shared ACROSS feature areas — the
 * currently-selected device's class (model id) and display name, the platform
 * whose devices are listed, and whether there is an account. Kept in one
 * mutable object so feature modules (the ROG flow, the Deck flow, auth) read and
 * write the same source without a circular import.
 *
 * This is device CLASS context for the UI (see device-class-vs-instance) — not a
 * communicatable instance.
 */

const PLATFORM_KEY = "bootible.platform";
const SKIP_ACCOUNT_KEY = "bootible.skipAccount";
const TOKENS_DONE_KEY = "bootible.obtainiumTokensDone";

/** Storage that may be missing or refuse writes; nothing here is worth a crash. */
function read(storage: () => Storage, key: string): string {
  try {
    return storage().getItem(key) ?? "";
  } catch {
    return "";
  }
}
function write(storage: () => Storage, key: string, value: string): void {
  try {
    if (value) storage().setItem(key, value);
    else storage().removeItem(key);
  } catch {
    // Storage unavailable: the choice lasts for this page only.
  }
}

export const session: {
  /** The selected device model id (e.g. "rog-ally", "steamdeck"); "" before pick. */
  deviceId: string;
  /** The device's display name, shown in profile labels and the receipt; ""
   *  before a device is picked. Never a default model. */
  deviceName: string;
  /** The device's OS registry id ("windows", "steamos", "android"); "" before
   *  pick. It selects the device adapter (lib/device-adapter). */
  deviceOs: string;
  /** The platform whose devices the `devices` screen lists; "" before pick. */
  platformId: string;
  /** True once a signed-in account has been confirmed this launch. */
  signedIn: boolean;
  /** Which list the `apps` picker screen shows ("apps", "emulators", …). The
   *  route names the task; what is being picked is state. */
  pickerKind: string;
  /** The fixed IP the last build asked the device to use, "" for DHCP. The
   *  watch screen compares it with where the device really turned up. */
  intendedStaticIp: string;
} = {
  deviceId: "",
  deviceName: "",
  deviceOs: "",
  pickerKind: "",
  intendedStaticIp: "",
  platformId: read(() => sessionStorage, PLATFORM_KEY),
  signedIn: false,
};

/** Remember the chosen platform across a reload, so `devices` can re-render. */
export function choosePlatform(id: string): void {
  session.platformId = id;
  write(() => sessionStorage, PLATFORM_KEY, id);
}

/** True when the user chose "Continue without an account" on an earlier launch,
 *  so they are not asked to sign in every time. */
export function accountSkipped(): boolean {
  return read(() => localStorage, SKIP_ACCOUNT_KEY) === "1";
}

/** Record (or forget) the "Continue without an account" choice. */
export function setAccountSkipped(skipped: boolean): void {
  write(() => localStorage, SKIP_ACCOUNT_KEY, skipped ? "1" : "");
}

/** The Obtainium token boxes dealt with on each device, as "device/box" lines.
 *  Only that it was done is kept: nothing of a token. */
function tokensDone(): string[] {
  return read(() => localStorage, TOKENS_DONE_KEY)
    .split("\n")
    .filter(Boolean);
}

/** Whether this token box has been dealt with on this device (typed by bootible,
 *  or said by the person to hold it already). */
export function obtainiumTokenDone(device: string, box: string): boolean {
  return tokensDone().includes(`${device}/${box}`);
}

/** Remember that this token box has been dealt with on this device. */
export function markObtainiumTokenDone(device: string, box: string): void {
  if (obtainiumTokenDone(device, box)) return;
  write(() => localStorage, TOKENS_DONE_KEY, [...tokensDone(), `${device}/${box}`].join("\n"));
}
