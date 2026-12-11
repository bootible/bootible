// Where a target's baked QEMU image lives in R2, and the sha256 to check it against.
//   tsx test/matrix/l3/image.mts <target>
// Prints JSON. In GitHub Actions it also writes `version`, `key` and `sha256` to
// $GITHUB_OUTPUT. The key layout is the one bake.yml uploads to.
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseOsVersions } from "@bootible/core";

const target = process.argv[2];
if (!target) {
  console.error("usage: tsx test/matrix/l3/image.mts <target>");
  process.exit(2);
}

const root = fileURLToPath(new URL("../../../", import.meta.url));
const versions = parseOsVersions(
  readFileSync(`${root}test/matrix/os-versions.yaml`, "utf8"),
  JSON.parse(readFileSync(`${root}schemas/os-versions.schema.json`, "utf8")),
);
const v = versions.targets[target]?.versions;
if (!v?.latest) {
  console.error(`${target} has no versions.latest in os-versions.yaml`);
  process.exit(1);
}
if (!v.sha256) {
  console.error(`${target} ${v.latest} has no sha256 in os-versions.yaml; bake it first (bake.yml)`);
  process.exit(1);
}

const image = { version: v.latest, key: `${target}/${v.latest}/${target}-${v.latest}.qcow2`, sha256: v.sha256 };
console.log(JSON.stringify(image));
if (process.env.GITHUB_OUTPUT) {
  for (const [k, val] of Object.entries(image)) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${val}\n`);
}
