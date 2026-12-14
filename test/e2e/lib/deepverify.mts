import { manifestProbe, parseVerifyOutput, readProbedManifest, verifyPlan } from "@bootible/core";
import type { Target } from "./config.mts";
import { push, runRemote } from "./remote.mts";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** One deep verify check that failed. */
export interface FailedCheck {
  id: string;
  detail: string;
}

/** The app's deep verify, exactly as Verify runs it: read the build manifest the
 *  provisioner saved, generate the check script for that build, run it on the
 *  guest. `error` says why no check ran; otherwise `failed` lists the failed
 *  checks (skips are fine). */
export async function deepVerifyChecks(
  t: Target,
  key: string,
  os: "linux" | "windows",
): Promise<{ error?: string; failed: FailedCheck[] }> {
  const probe = await runRemote(t, manifestProbe(os), "", key, 30_000);
  const manifest = readProbedManifest(probe.stdout);
  if (!manifest) return { error: `deep verify: no build manifest on the guest (${probe.out.trim().slice(0, 200)})`, failed: [] };
  const plan = verifyPlan(manifest);
  if (plan.upload) {
    const local = join(mkdtempSync(join(tmpdir(), "bootible-verify-")), "verify.ps1");
    writeFileSync(local, plan.script, "ascii");
    const up = await push(t, local, plan.upload, key);
    if (up.code !== 0) return { error: `deep verify: couldn't copy the check script (${up.out.trim().slice(0, 200)})`, failed: [] };
  }
  const r = await runRemote(t, plan.remote, plan.upload ? "" : plan.script, key, 300_000);
  const checks = parseVerifyOutput(r.stdout);
  if (checks.length === 0) return { error: `deep verify: no check results (exit ${r.code}) ${r.stderr.trim().slice(0, 300)}`, failed: [] };
  return { failed: checks.filter((c) => c.status === "fail").map((c) => ({ id: c.id, detail: c.detail })) };
}

/** One failure line per failed deep verify check. This is what proves the
 *  verifier and the provisioner agree on a real OS. */
export async function deepVerify(
  t: Target,
  key: string,
  os: "linux" | "windows",
): Promise<string[]> {
  const { error, failed } = await deepVerifyChecks(t, key, os);
  return error ? [error] : failed.map((c) => verifyLine(c));
}

export function verifyLine(c: FailedCheck): string {
  return `verify ${c.id}: ${c.detail}`;
}
