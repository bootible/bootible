import type { CiLayer, HostWriter, MatrixPlan, MatrixTrigger, TargetJob } from "@bootible/core";

/** Layers with a CI job behind them. The rest are listed, never run or passed. */
export const BUILT_LAYERS: ReadonlySet<CiLayer> = new Set<CiLayer>(["l1"]);

/** Writers with a test on their host runner. The writer tests on a real
 *  virtual disk come with each host's roadmap stage; until then a host runs its
 *  app build and smoke test only, and its writer test is listed as not run. */
export const BUILT_WRITERS: ReadonlySet<HostWriter> = new Set<HostWriter>();

const LAYER_NAMES: Record<CiLayer, string> = {
  l0: "L0 unit",
  l1: "L1 payload",
  l2: "L2 rootfs",
  l3: "L3 VM",
};

/** Target ids to run for one layer. */
export function targetsFor(plan: MatrixPlan, layer: CiLayer): string[] {
  return plan.targets.filter((j) => j.layer === layer).map((j) => j.target);
}

function jobLine(job: TargetJob): string {
  const backend = job.backend ? ` (${job.backend})` : "";
  const verify = job.verify ? " — **unconfirmed entry** (`verify: true`)" : "";
  return `- \`${job.target}\` ${LAYER_NAMES[job.layer]}${backend}${verify}`;
}

/** Markdown for the workflow's job summary. */
export function renderSummary(trigger: MatrixTrigger, plan: MatrixPlan): string {
  const run = plan.targets.filter((j) => BUILT_LAYERS.has(j.layer));
  const notBuilt = plan.targets.filter((j) => !BUILT_LAYERS.has(j.layer));
  const lines = [`## Test matrix: ${trigger}`, ""];

  lines.push("### Running", "");
  if (run.length === 0 && plan.hosts.length === 0) lines.push("Nothing for this trigger.");
  for (const job of run) lines.push(jobLine(job));
  for (const host of plan.hosts) {
    lines.push(`- host \`${host.host}\` on \`${host.runner}\`: app build and smoke test`);
  }

  if (notBuilt.length > 0) {
    lines.push("", "### Not run: layer not built yet", "");
    for (const job of notBuilt) lines.push(jobLine(job));
  }

  const noWriterTest = plan.hosts.filter((h) => !BUILT_WRITERS.has(h.writer));
  if (noWriterTest.length > 0) {
    lines.push("", "### Not run: writer test not built yet", "");
    for (const host of noWriterTest) lines.push(`- host \`${host.host}\` writer (\`${host.writer}\`)`);
  }

  if (plan.skipped.length > 0) {
    lines.push("", "### Not run: not supported yet", "");
    for (const row of plan.skipped) {
      const layer = row.layer ? ` ${LAYER_NAMES[row.layer]}` : "";
      lines.push(`- ${row.kind} \`${row.id}\`${layer}: ${row.reason}`);
    }
  }

  return `${lines.join("\n")}\n`;
}
