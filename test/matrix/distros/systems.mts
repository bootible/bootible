// The Linux systems people run on gaming handhelds, and where CI gets each one's
// own userland to start the packaged app in (.github/workflows/linux-distros.yml).
//
//   tsx test/matrix/distros/systems.mts source <target>   where to get <target>
//   tsx test/matrix/distros/systems.mts cachyos-packages  CachyOS Handheld's install list
//
// `source` prints JSON and, in GitHub Actions, writes each field to $GITHUB_OUTPUT.
// `cachyos-packages` prints one package per line.
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type OsVersions, parseOsVersions } from "@bootible/core";
import { parse } from "yaml";

/** How CI gets a system's userland into a container image. */
export type SystemKind =
  /** An official OCI image of the installed OS, pulled as it is. */
  | "oci"
  /** CachyOS's official base container plus the handheld edition's install list. */
  | "cachyos"
  /** ChimeraOS's frzr image (a btrfs send stream), pulled from its OCI registry. */
  | "frzr"
  /** The SteamOS VM bake.yml made from Valve's repair image, kept in R2. */
  | "baked-vm";

export interface SystemSource {
  target: string;
  name: string;
  kind: SystemKind;
  /** Image reference for oci, cachyos and frzr. */
  ref?: string;
  /** The version os-versions.yaml records, when it records one. */
  version?: string;
  /** R2 key and checksum of a baked VM. */
  key?: string;
  sha256?: string;
}

/** Official CachyOS container, x86-64-v3 packages: the level a Steam Deck's
 *  Zen 2 runs and CachyOS's installer picks for it. github.com/CachyOS/docker */
export const CACHYOS_IMAGE = "docker.io/cachyos/cachyos-v3:latest";

/** ChimeraOS publishes each frzr image to this registry too; `stable` is the
 *  build its stable channel installs. Each release's container.txt names it. */
export const CHIMERAOS_IMAGE = "ghcr.io/chimeraos/chimeraos:stable";

/** What the CachyOS Handheld installer (cachyos-calamares-deckify) installs:
 *  pacstrap's base list, then the netinstall groups selected by default. */
export const CACHYOS_HANDHELD_LISTS = {
  pacstrap:
    "https://raw.githubusercontent.com/CachyOS/cachyos-calamares/cachyos-dev-deckify/src/modules/pacstrap/pacstrap.conf",
  netinstall:
    "https://raw.githubusercontent.com/CachyOS/cachyos-calamares/cachyos-dev-deckify/src/modules/netinstall/netinstall.yaml",
};

/** Kernels and firmware: no userland library comes from them, and a kernel's
 *  install hook can't build an initramfs in a container. Also the language
 *  packs the installer names by the person's locale ($LOCALE). */
const LEFT_OUT = [/^linux-cachyos/, /^linux-firmware/, /\$LOCALE/];

export const SYSTEMS = ["steamos-stable", "bazzite-deck", "cachyos-handheld", "chimeraos"] as const;

/** Where to get one system's userland. */
export function systemSource(target: string, versions: OsVersions): SystemSource {
  const row = versions.targets[target];
  if (!row) throw new Error(`${target} is not a target in os-versions.yaml`);
  const name = row.name;
  switch (target) {
    case "steamos-stable": {
      const v = row.versions;
      if (!v.latest || !v.sha256) throw new Error(`${target} has no baked image recorded; bake it first (bake.yml)`);
      return {
        target,
        name,
        kind: "baked-vm",
        version: v.latest,
        key: `${target}/${v.latest}/${target}-${v.latest}.qcow2`,
        sha256: v.sha256,
      };
    }
    case "bazzite-deck": {
      const image = row.source.image;
      if (!image || !row.versions.latest) throw new Error(`${target} has no image and tag in os-versions.yaml`);
      return { target, name, kind: "oci", ref: `${image}:${row.versions.latest}`, version: row.versions.latest };
    }
    case "cachyos-handheld":
      return { target, name, kind: "cachyos", ref: CACHYOS_IMAGE };
    case "chimeraos":
      return { target, name, kind: "frzr", ref: CHIMERAOS_IMAGE };
    default:
      throw new Error(`${target} is not one of the Linux handheld systems: ${SYSTEMS.join(", ")}`);
  }
}

interface NetinstallGroup {
  name?: string;
  selected?: boolean;
  platform?: string;
  packages?: (string | { name: string })[];
  subgroups?: NetinstallGroup[];
}

/** The packages a default CachyOS Handheld install gets, without kernels,
 *  firmware and language packs. `pacstrapConf` and `netinstallYaml` are the installer's own files. */
export function cachyosHandheldPackages(pacstrapConf: string, netinstallYaml: string): string[] {
  const base = (parse(pacstrapConf) as { basePackages?: string[] }).basePackages ?? [];
  const picked: string[] = [];
  const take = (groups: NetinstallGroup[] | undefined): void => {
    for (const g of groups ?? []) {
      if (!g.selected) continue;
      if (g.platform && g.platform !== "handheld") continue;
      for (const p of g.packages ?? []) picked.push(typeof p === "string" ? p : p.name);
      take(g.subgroups);
    }
  };
  take(parse(netinstallYaml) as NetinstallGroup[]);
  return [...new Set([...base, ...picked])].filter((p) => !LEFT_OUT.some((re) => re.test(p)));
}

function loadVersions(): OsVersions {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  return parseOsVersions(
    readFileSync(`${root}test/matrix/os-versions.yaml`, "utf8"),
    JSON.parse(readFileSync(`${root}schemas/os-versions.schema.json`, "utf8")),
  );
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.text();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [command, target] = process.argv.slice(2);
  if (command === "source" && target) {
    const source = systemSource(target, loadVersions());
    console.log(JSON.stringify(source));
    if (process.env.GITHUB_OUTPUT) {
      for (const [k, v] of Object.entries(source)) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
    }
  } else if (command === "cachyos-packages") {
    const [pacstrap, netinstall] = await Promise.all([
      fetchText(CACHYOS_HANDHELD_LISTS.pacstrap),
      fetchText(CACHYOS_HANDHELD_LISTS.netinstall),
    ]);
    console.log(cachyosHandheldPackages(pacstrap, netinstall).join("\n"));
  } else {
    console.error("usage: tsx test/matrix/distros/systems.mts source <target> | cachyos-packages");
    process.exit(2);
  }
}
