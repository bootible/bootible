// Running adb and the SDK's tools from the scripts in test/android.
import { spawnSync } from "node:child_process";
import type { AdbResult } from "../../packages/app/src/main/android-executor.ts";

/** Runs a command and returns its output; throws with its error output when it fails. */
export function run(cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.stdout || r.error?.message}`);
  return r.stdout;
}

/** adb, as the PC app's Android executor calls it: the exit code and both outputs, never a throw. */
export const adb = (args: string[]): Promise<AdbResult> => {
  const r = spawnSync("adb", args, { encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
  return Promise.resolve({ code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? r.error?.message ?? "" });
};
