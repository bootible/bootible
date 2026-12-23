/**
 * Whether this computer's own secret store can be trusted with a secret:
 * DPAPI on Windows, the Keychain on a Mac, GNOME Keyring or KWallet on Linux.
 *
 * On Linux with neither keyring Electron can fall back to "basic_text", which
 * scrambles with a key that is the same on every computer. That keeps nothing
 * secret, so it does not count.
 */
import { safeStorage } from "electron";

export function osVault(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  return process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text";
}
