/**
 * What the most recent build baked in, shared by the USB / strip-kit / Deck
 * writers (which set it) and discovery + Verify (which read it). One object so
 * those modules share a single source rather than each owning a `let`.
 */
export const lastBuild = {
  /** The build token baked into the most recent USB; matched against beacons so we
   *  know which discovered device is the one we just built. */
  id: "",
  /** Remembered from the last build so Verify can SSH in with no prompts: the local
   *  account name, the private key matching a chosen public key, and the hostname
   *  (for the `ssh <hostname>` alias). */
  username: "",
  identity: "",
  hostname: "",
  /** Which shell the built device runs its checks under. */
  os: "" as "" | "windows" | "linux",
  /** Where the built device can be found: its name, its fixed IP if it was given
   *  one, and every address its own beacon has been seen at. Lower case. */
  addresses: new Set<string>(),
};

/** Record a new build, replacing the last one (its addresses included). */
export function rememberBuild(build: {
  id: string;
  username: string;
  identity: string;
  hostname: string;
  os: "windows" | "linux";
  staticIp?: string;
}): void {
  lastBuild.id = build.id;
  lastBuild.username = build.username;
  lastBuild.identity = build.identity;
  lastBuild.hostname = build.hostname;
  lastBuild.os = build.os;
  lastBuild.addresses.clear();
  if (build.hostname) {
    lastBuild.addresses.add(build.hostname.toLowerCase());
    lastBuild.addresses.add(`${build.hostname.toLowerCase()}.local`);
  }
  if (build.staticIp) lastBuild.addresses.add(build.staticIp.trim().toLowerCase());
}

/** The built device announced itself from this address. */
export function sawBuildAt(address: string): void {
  if (address) lastBuild.addresses.add(address.trim().toLowerCase());
}

/**
 * True when a device being verified is the one the last build was for: the same
 * OS, the same account (when one is given) and an address that build is known
 * by. Only then may Verify use that build's SSH key and write its
 * `ssh <hostname>` alias; any other device is a stranger to it.
 */
export function isLastBuild(
  address: string,
  username: string | undefined,
  os: "windows" | "linux",
): boolean {
  if (!lastBuild.id || lastBuild.os !== os) return false;
  if (username && lastBuild.username && username !== lastBuild.username) return false;
  return lastBuild.addresses.has(address.trim().toLowerCase());
}
