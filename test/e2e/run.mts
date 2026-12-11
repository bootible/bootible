import { ALL_CASES, type Case } from "./cases/index.mts";
import { type Backend, tiBackend } from "./lib/backend.mts";
import { qemuBackend } from "./lib/qemu.mts";
import { exitCode, renderReport, type CaseResult } from "./lib/report.mts";

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const backendName = opt("--backend") ?? "ti";
const kind = opt("--kind");
const vm = opt("--vm");
const only = opt("--case");

if (backendName !== "ti" && backendName !== "qemu") {
  console.error(`--backend must be ti or qemu, not ${backendName}`);
  process.exit(2);
}
if (backendName === "qemu" && !vm) {
  console.error("--backend qemu needs --vm <target>, e.g. --vm steamos-stable");
  process.exit(2);
}

// Only cases that touch a VM need a backend; the payload cases run without one.
let backend = null as Backend | null;
const getBackend = (): Backend => {
  backend ??= backendName === "qemu" ? qemuBackend() : tiBackend();
  return backend;
};

/** The VM a case runs on, or null to leave it out. A case with `os` runs on any
 *  VM of that OS; the rest run only on their own VM. Under the qemu backend only
 *  VM cases run. */
function vmFor(c: Case): string | null {
  if (backendName === "qemu") {
    if (!c.os || !vm) return null;
    return getBackend().osOf(vm) === c.os ? vm : null;
  }
  if (!vm) return c.vm;
  if (c.vm === vm) return vm;
  if (c.os && c.vm !== "none" && getBackend().osOf(vm) === c.os) return vm;
  return null;
}

const selected = ALL_CASES.flatMap((c) => {
  if ((kind && c.kind !== kind) || (only && c.id !== only)) return [];
  const on = vmFor(c);
  return on ? [{ c, on }] : [];
});

if (selected.length === 0) {
  console.error("No case matches those options.");
  process.exit(2);
}

const results: CaseResult[] = [];
try {
  for (const { c, on } of selected) {
    try {
      results.push(c.vm === "none" ? await c.run() : await c.run({ backend: getBackend(), vm: on }));
    } catch (e) {
      results.push({ id: c.id, vm: on, tier: c.tier, pass: false, failures: [String(e)] });
    }
  }
} finally {
  await backend?.close();
}

console.log(renderReport(results));
process.exit(exitCode(results));
