/**
 * What Verify runs on a device over SSH, and how its exit status is read.
 * Pure, so the rules are unit-tested without spawning ssh.
 */
import {
  type DeviceVerifyResult,
  MANIFEST_MARKER,
  manifestProbe,
  windowsProbeCommand,
} from "@bootible/core";
import { type HostOs, MAC_PRIVACY_SETTINGS } from "./errors";

/** Remote command for the device's login shell. Linux (Deck): bash — read the
 *  provision receipt if present, then `uname -n` so a reachable Deck always
 *  prints something. Not `hostname`: SteamOS doesn't ship it, and the exit 127
 *  made a connected Deck look unreachable. Windows (ROG): cmd. Both then print
 *  the build manifest after a marker line, for the deep verify. */
export function verifyProbe(os: "windows" | "linux"): string {
  return os === "linux"
    ? `cat ~/.bootible/receipt 2>/dev/null; uname -n; echo ${MANIFEST_MARKER}; ${manifestProbe(os)}`
    : windowsProbeCommand(
        "Get-Content C:\\bootible\\status.txt -ErrorAction 0; ''; Get-Content C:\\bootible\\receipt.txt -ErrorAction 0",
      );
}

/** Split a probe's output into the receipt part (shown as-is) and the manifest text. */
export function splitProbe(output: string): { receipt: string; manifest: string } {
  const lines = output.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === MANIFEST_MARKER);
  if (at < 0) return { receipt: output.trim(), manifest: "" };
  return {
    receipt: lines.slice(0, at).join("\n").trim(),
    manifest: lines
      .slice(at + 1)
      .join("\n")
      .trim(),
  };
}

/** The file ssh is told to keep device keys in: nowhere, on the system bootible
 *  runs on. `NUL` is an ordinary file name on a Mac or Linux. */
export function noKnownHosts(os: HostOs): string {
  return os === "windows" ? "NUL" : "/dev/null";
}

/** The result for a device ssh couldn't reach. When macOS keeps an app off the
 *  local network, the ssh it starts fails at once with "No route to host", the
 *  same as for a device that is off, so the message covers both. */
export function unreachable(said: string, os: HostOs): DeviceVerifyResult {
  const output = said.trim() || "connection failed";
  if (os !== "mac" || !/no route to host/i.test(output)) return { reachable: false, output };
  return {
    reachable: false,
    output,
    error: {
      message:
        "Couldn't reach the device. Check it is on and on this network. If it is, macOS may be keeping bootible off your network: open the settings, choose Local Network, turn bootible on, then verify again.",
      link: MAC_PRIVACY_SETTINGS,
    },
  };
}

/** A server ends the connection after a few refused keys (six by default). */
const KEYS_AT_ONCE = 5;

/** The ssh options to sign in with, in the order to try them: the key the device
 *  was built with, or ssh's own choice, which is only its usual file names and
 *  the agent's keys; then every key this computer has, a few at a time. */
export function signInAttempts(builtWith: string, own: readonly string[]): string[][] {
  const only = (keys: readonly string[]) => [
    ...keys.flatMap((k) => ["-i", k]),
    "-o",
    "IdentitiesOnly=yes",
  ];
  const rest = own.filter((k) => k !== builtWith);
  const attempts = [builtWith ? only([builtWith]) : []];
  for (let i = 0; i < rest.length; i += KEYS_AT_ONCE) {
    attempts.push(only(rest.slice(i, i + KEYS_AT_ONCE)));
  }
  return attempts;
}

/** True when the device answered and refused the keys it was shown, so another
 *  key may still work. */
export function refusedKeys(said: string): boolean {
  return /permission denied|too many authentication failures/i.test(said);
}

/** The result when the device answered but no key signed in. */
export function noKeyAccepted(said: string): DeviceVerifyResult {
  return {
    reachable: false,
    output: said.trim(),
    error: {
      message:
        "The device answered, but none of this computer's SSH keys could sign in to that account. Check the account name, and that one of this computer's keys was chosen when the device was set up. A key with a passphrase has to be unlocked first.",
    },
  };
}

/** ssh exits 255 when it couldn't connect or authenticate; any other code is
 *  the remote command's own status, so we did reach the device. No status at
 *  all means a timeout or ssh failing to start. */
export function sshReachable(status: number | null | undefined): boolean {
  return typeof status === "number" && status !== 255;
}
