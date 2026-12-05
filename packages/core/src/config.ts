import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Artifact, ArtifactSchemas, BootibleConfig, TargetsManifest } from "./bootible-config";
import { parseValidatedYaml } from "./validate-schema";

// The config artifact's shape and pure helpers live in ./bootible-config, which
// has no Node import and so can be bundled for a browser. This file adds the one
// part that reads from disk.
export * from "./bootible-config";

/**
 * Load a `.bootible/` bundle — config.yml + targets.yml — validating each
 * against its schema. Throws (with the file name) on invalid content.
 */
export function loadArtifact(dir: string, schemas: ArtifactSchemas): Artifact {
  const config = parseValidatedYaml<BootibleConfig>(
    readFileSync(join(dir, "config.yml"), "utf8"),
    schemas.config,
    "config.yml",
  );
  const targets = parseValidatedYaml<TargetsManifest>(
    readFileSync(join(dir, "targets.yml"), "utf8"),
    schemas.targets,
    "targets.yml",
  );
  return { config, targets };
}
