import { parseValidatedYaml } from "./validate-schema";

/**
 * The test matrix: every host and device OS bootible is tested against
 * (`test/matrix/os-versions.yaml`). Policy: docs/v2/test-matrix/support-policy.md.
 */

/** What started a CI run. */
export type MatrixTrigger = "pr" | "nightly" | "weekly" | "release";
/** How often a layer or host row runs. */
export type MatrixCadence = MatrixTrigger;
export type MatrixLayer = "l0" | "l1" | "l2" | "l3" | "l4";
/** Layers CI can run. L4 is real hardware, checked by hand. */
export type CiLayer = Exclude<MatrixLayer, "l4">;
/** Only `supported` rows are tested. */
/** `supported` and `preview` rows are tested; only `supported` ones are offered to people. */
export type MatrixStatus = "supported" | "preview" | "planned" | "research";

const TESTED: ReadonlySet<MatrixStatus> = new Set(["supported", "preview"]);
export type MatrixPriority = "P1" | "P2" | "P3" | "skip";
export type L3Backend = "ti" | "qemu" | "android-emulator";
export type HostWriter = "diskpart-vdisk" | "hdiutil" | "losetup";
export type TargetArch = "x86_64" | "x86_64-emulator" | "aarch64" | "armhf";

export interface MatrixVersions {
  /** N, bumped by Renovate. */
  latest: string | null;
  /** N-1, moved down by the bake. */
  previous: string | null;
  /** The oldest version bootible acts on; `previous` means N-1. */
  minimum: string | null;
  sha256?: string;
}

export interface MatrixSource {
  kind:
    | "manual"
    | "valve-cdn"
    | "oci"
    | "github-releases"
    | "github"
    | "android-sdk"
    | "registry-pins";
  note?: string;
  channel?: "stable" | "beta" | "preview";
  image?: string;
  repo?: string;
  assets_repo?: string;
  api?: number;
  checksum?: "sha256";
}

export interface MatrixTarget {
  name: string;
  /** OS family; a registry device's `os` matches a target's family. */
  family: string;
  model: "on-device" | "host-media-prep" | "guided" | "android-host";
  arch?: TargetArch | TargetArch[];
  priority: MatrixPriority;
  status: MatrixStatus;
  versions: MatrixVersions;
  layers: Partial<Record<MatrixLayer, MatrixCadence>>;
  l3_backend?: L3Backend;
  source: MatrixSource;
  install?: "file-extract" | "image-flash" | "file-extract+recovery-flash";
  filesystem?: ("fat32-mbr" | "exfat-mbr")[];
  licence?: string;
  representative_images?: string[];
  rebake_days?: number;
  /** Came from a secondary source; the first bake confirms it. */
  verify?: boolean;
}

export interface MatrixHost {
  name: string;
  priority: MatrixPriority;
  status: MatrixStatus;
  /** GitHub-hosted runner label; null where none exists. */
  runner: string | null;
  cadence: MatrixCadence | "manual";
  supported: string[];
  minimum: string | null;
  writer: HostWriter;
}

export interface RetiredOs {
  /** Target id(s) to point users to; null where there is none. */
  successor: string | string[] | null;
  note?: string;
}

export interface OsVersions {
  schemaVersion: 1;
  hosts: Record<string, MatrixHost>;
  targets: Record<string, MatrixTarget>;
  retired: Record<string, RetiredOs>;
}

/** Parse and validate `os-versions.yaml`. Throws with the schema errors. */
export function parseOsVersions(yamlText: string, schema: object): OsVersions {
  return parseValidatedYaml<OsVersions>(yamlText, schema, "os-versions");
}

/** The oldest version bootible acts on, with `previous` read as N-1. */
export function resolveMinimum(versions: MatrixVersions): string | null {
  return versions.minimum === "previous" ? versions.previous : versions.minimum;
}

export interface TargetJob {
  target: string;
  layer: CiLayer;
  backend?: L3Backend;
  verify: boolean;
}

export interface HostJob {
  host: string;
  runner: string;
  writer: HostWriter;
}

/** A row that would run on this trigger but doesn't, and why. */
export interface SkippedRow {
  id: string;
  kind: "target" | "host";
  layer?: CiLayer;
  status: MatrixStatus;
  reason: string;
}

export interface MatrixPlan {
  targets: TargetJob[];
  hosts: HostJob[];
  skipped: SkippedRow[];
}

const CI_LAYERS: readonly CiLayer[] = ["l0", "l1", "l2", "l3"];

/** A release runs everything; any other trigger runs its own cadence only. */
function runsOn(cadence: MatrixCadence | "manual", trigger: MatrixTrigger): boolean {
  if (cadence === "manual") return false;
  return trigger === "release" || cadence === trigger;
}

function notTested(status: MatrixStatus): string {
  return `not tested while ${status}`;
}

/** The CI jobs for one trigger, plus the rows left out and why. */
export function matrixPlan(versions: OsVersions, trigger: MatrixTrigger): MatrixPlan {
  const plan: MatrixPlan = { targets: [], hosts: [], skipped: [] };

  for (const [id, target] of Object.entries(versions.targets)) {
    for (const layer of CI_LAYERS) {
      const cadence = target.layers[layer];
      if (!cadence || !runsOn(cadence, trigger)) continue;
      if (!TESTED.has(target.status)) {
        plan.skipped.push({
          id,
          kind: "target",
          layer,
          status: target.status,
          reason: notTested(target.status),
        });
        continue;
      }
      plan.targets.push({
        target: id,
        layer,
        ...(layer === "l3" && target.l3_backend ? { backend: target.l3_backend } : {}),
        verify: target.verify === true,
      });
    }
  }

  for (const [id, host] of Object.entries(versions.hosts)) {
    if (host.cadence !== "manual" && !runsOn(host.cadence, trigger)) continue;
    if (!TESTED.has(host.status)) {
      plan.skipped.push({ id, kind: "host", status: host.status, reason: notTested(host.status) });
    } else if (!host.runner || host.cadence === "manual") {
      plan.skipped.push({
        id,
        kind: "host",
        status: host.status,
        reason: "no GitHub-hosted runner",
      });
    } else {
      plan.hosts.push({ host: id, runner: host.runner, writer: host.writer });
    }
  }

  return plan;
}
