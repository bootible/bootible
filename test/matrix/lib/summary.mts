import type { CiLayer, HostWriter, MatrixPlan, MatrixTrigger, TargetJob } from "@bootible/core";
import { QEMU_VMS } from "../../e2e/lib/qemu.mts";

/** Layers with a CI job behind them for every target. The rest are listed,
 *  never run or passed. */
export const BUILT_LAYERS: ReadonlySet<CiLayer> = new Set<CiLayer>(["l1"]);

/** An L3 job on the qemu backend runs once its target has a baked image the
 *  backend can boot (test/e2e/lib/qemu.mts). */
function qemuReady(job: TargetJob): boolean {
  return job.layer === "l3" && job.backend === "qemu" && job.target in QEMU_VMS;
}
function waitsForImage(job: TargetJob): boolean {
  return job.layer === "l3" && job.backend === "qemu" && !(job.target in QEMU_VMS);
}

/** Whether a job has a CI job behind it. */
export function runsInCi(job: TargetJob): boolean {
  return BUILT_LAYERS.has(job.layer) || qemuReady(job);
}

/** Writers with a test on their host runner, on a disk image or virtual disk
 *  (macOS: test/matrix/hosts/mac-writer.mts). The others come with their host's
 *  roadmap stage; until then the host runs its app build and smoke test only, and
 *  its writer test is listed as not run. */
export const BUILT_WRITERS: ReadonlySet<HostWriter> = new Set<HostWriter>(["hdiutil", "losetup"]);

const LAYER_NAMES: Record<CiLayer, string> = {
  l0: "L0 unit",
  l1: "L1 payload",
  l2: "L2 rootfs",
  l3: "L3 VM",
};

/** Target ids to run for one layer. */
export function targetsFor(plan: MatrixPlan, layer: CiLayer): string[] {
  return plan.targets.filter((j) => j.layer === layer && runsInCi(j)).map((j) => j.target);
}

function jobLine(job: TargetJob): string {
  const backend = job.backend ? ` (${job.backend})` : "";
  const verify = job.verify ? " — **unconfirmed entry** (`verify: true`)" : "";
  return `- \`${job.target}\` ${LAYER_NAMES[job.layer]}${backend}${verify}`;
}

/** Markdown for the workflow's job summary. */
export function renderSummary(trigger: MatrixTrigger, plan: MatrixPlan): string {
  const run = plan.targets.filter(runsInCi);
  const noImage = plan.targets.filter(waitsForImage);
  const notBuilt = plan.targets.filter((j) => !runsInCi(j) && !waitsForImage(j));
  const lines = [`## Test matrix: ${trigger}`, ""];

  lines.push("### Running", "");
  if (run.length === 0 && plan.hosts.length === 0) lines.push("Nothing for this trigger.");
  for (const job of run) lines.push(jobLine(job));
  for (const host of plan.hosts) {
    const what = BUILT_WRITERS.has(host.writer)
      ? `app build, smoke test and writer test (\`${host.writer}\`)`
      : "app build and smoke test";
    lines.push(`- host \`${host.host}\` on \`${host.runner}\`: ${what}`);
  }

  if (noImage.length > 0) {
    lines.push("", "### Not run: no QEMU image baked yet", "");
    for (const job of noImage) lines.push(jobLine(job));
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
