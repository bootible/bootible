import type { HostSshKey } from "@bootible/core";
import { sshKeyIdentity } from "@bootible/core/browser";
import { rog } from "../../lib/rog-state";

/** A key the SSH editor offers to tick. `elsewhere`: it came with a loaded setup
 *  and isn't one of this computer's keys. */
export interface OfferedKey extends HostSshKey {
  elsewhere: boolean;
}

/** This computer's keys, then the loaded setup's keys that aren't among them.
 *  Each is known by the key itself, never its file name: two computers can both
 *  have an id_rsa.pub, and they are different keys. */
export function offeredKeys(): OfferedKey[] {
  const keys = new Map<string, OfferedKey>();
  for (const k of rog.hostSshKeys) {
    const id = sshKeyIdentity(k.publicKey);
    if (!keys.has(id)) keys.set(id, { ...k, id, elsewhere: false });
  }
  for (const line of rog.savedSshKeys) {
    const id = sshKeyIdentity(line);
    if (keys.has(id)) continue;
    const [type = "", , ...comment] = line.split(/\s+/);
    keys.set(id, {
      id,
      label: comment.join(" ") || `\u2026${id.slice(-8)}`,
      type,
      publicKey: line,
      elsewhere: true,
    });
  }
  return [...keys.values()];
}

/** The ticked keys, as public-key lines. */
export function tickedKeys(): string[] {
  return offeredKeys()
    .filter((k) => rog.selectedKeyIds.has(k.id))
    .map((k) => k.publicKey);
}

/** The ticked keys as a setup keeps them. In a fixed order and with the labels
 *  the setup already had, so opening it on another computer isn't a change. */
export function keysToSave(): string[] {
  const saved = new Map(rog.savedSshKeys.map((line) => [sshKeyIdentity(line), line]));
  return tickedKeys()
    .map((line) => saved.get(sshKeyIdentity(line)) ?? line)
    .sort();
}
