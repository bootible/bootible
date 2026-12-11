// Turn os-versions.yaml into the CI jobs for one trigger.
//   tsx test/matrix/plan.mts <pr|nightly|weekly|release>
// Prints the plan as JSON. In GitHub Actions it also writes `l1` and `l3` (JSON
// lists of target ids) and `hosts` (a JSON list of host jobs) to $GITHUB_OUTPUT,
// and the run's summary to $GITHUB_STEP_SUMMARY.
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type MatrixTrigger, matrixPlan, parseOsVersions } from "@bootible/core";
import { renderSummary, targetsFor } from "./lib/summary.mts";

const TRIGGERS: readonly MatrixTrigger[] = ["pr", "nightly", "weekly", "release"];
const trigger = process.argv[2] as MatrixTrigger;
if (!TRIGGERS.includes(trigger)) {
  console.error(`usage: tsx test/matrix/plan.mts <${TRIGGERS.join("|")}>`);
  process.exit(2);
}

const root = fileURLToPath(new URL("../../", import.meta.url));
const versions = parseOsVersions(
  readFileSync(`${root}test/matrix/os-versions.yaml`, "utf8"),
  JSON.parse(readFileSync(`${root}schemas/os-versions.schema.json`, "utf8")),
);
const plan = matrixPlan(versions, trigger);

console.log(JSON.stringify(plan, null, 2));
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `l1=${JSON.stringify(targetsFor(plan, "l1"))}\n`);
  appendFileSync(process.env.GITHUB_OUTPUT, `l3=${JSON.stringify(targetsFor(plan, "l3"))}\n`);
  appendFileSync(process.env.GITHUB_OUTPUT, `hosts=${JSON.stringify(plan.hosts)}\n`);
}
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderSummary(trigger, plan));
}
