import type { Case } from "../cases/payload.mts";
import type { CaseResult } from "./report.mts";
import type { Target } from "./config.mts";
import { needContext } from "./backend.mts";
import { deepVerify } from "./deepverify.mts";
import { push, runPwsh } from "./remote.mts";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A single file to materialise locally and push to the VM before the
 *  remote script runs. */
export interface VmCaseArtifact {
  /** Local tmp-file extension, e.g. "ps1" or "bat". */
  ext: string;
  content: string;
  remotePath: string;
}

export interface VmCheck {
  name: string;
  /** Optional baseline capture on the pristine VM, before the script runs —
   *  for checks that assert "unchanged" rather than a fixed value. */
  prepare?(t: Target, key: string): Promise<void>;
  run(t: Target, key: string): Promise<string | null>;
}

export interface WinModuleCaseOpts {
  id: string;
  vm: "win11" | "win11home";
  kind: string;
  timeoutMs: number;
  /** Deferred so artifact generation happens after reset(), matching the
   *  original strip/bootstrap ordering. */
  genArtifacts(): VmCaseArtifact[];
  remoteScript: string;
  checks: VmCheck[];
  /** Prefix used in the non-zero-exit failure message, e.g. "strip script". */
  failLabel: string;
}

/** Encode an artifact exactly as the app's writers put it on the USB
 *  (packages/app/src/main/strip-kit.ts): `.ps1` gets a UTF-8 BOM — without it
 *  Windows PowerShell 5.1 reads the file as ANSI and an em-dash's 0x94 byte
 *  becomes a closing quote, breaking the parse — and `.bat` stays ASCII. */
export function artifactBytes(a: Pick<VmCaseArtifact, "ext" | "content">): [string, BufferEncoding] {
  if (a.ext === "ps1") return [`﻿${a.content}`, "utf8"];
  if (a.ext === "bat") return [a.content, "ascii"];
  return [a.content, "utf8"];
}

/** The last few non-blank lines of a failed script's output, indented for the
 *  matrix report — without them a non-zero exit says nothing about why. */
export function outputTail(out: string, lines = 8): string {
  const tail = out
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== "")
    .slice(-lines);
  return tail.length ? `\n${tail.map((l) => `            ${l}`).join("\n")}` : "";
}

/** Shared choreography for a Windows VM case: reset the VM, write + push
 *  generated artifacts, run the remote script over pwsh, then run each
 *  check. Common to strip-kit and bootstrap cases (test/e2e/cases/strip.mts
 *  and bootstrap.mts) — only the artifacts, remote command, and checks
 *  differ between them. */
export function winModuleCase(opts: WinModuleCaseOpts): Case {
  const { id, vm, kind, timeoutMs, genArtifacts, remoteScript, checks, failLabel } = opts;
  return {
    id,
    vm,
    kind,
    tier: "auto",
    timeoutMs,
    async run(ctx): Promise<CaseResult> {
      const { backend } = needContext(ctx, id);
      const m = await backend.pristine(vm);
      const t = m.target;
      const key = m.key;
      await runPwsh(t, "New-Item -ItemType Directory -Force -Path C:\\bootible | Out-Null", key);
      for (const check of checks) {
        await check.prepare?.(t, key);
      }
      const artifacts = genArtifacts();
      for (const a of artifacts) {
        const tmp = join(tmpdir(), `${id.replace(/[:]/g, "_")}.${a.ext}`);
        writeFileSync(tmp, ...artifactBytes(a));
        await push(t, tmp, a.remotePath, key);
      }
      const r = await runPwsh(t, remoteScript, key, timeoutMs);
      const failures: (string | null)[] = [
        r.code === 0 ? null : `${failLabel} exited non-zero (code ${r.code})${outputTail(r.out)}`,
      ];
      for (const check of checks) {
        failures.push(await check.run(t, key));
      }
      failures.push(...(await deepVerify(t, key, "windows")));
      return {
        id,
        vm,
        tier: "auto",
        pass: failures.every((f) => f == null),
        failures: failures.filter((f): f is string => !!f),
      };
    },
  };
}
