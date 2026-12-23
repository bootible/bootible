import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { matrixPlan, type OsVersions, parseOsVersions, resolveMinimum } from "./os-versions";
import { loadRegistry } from "./registry";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const schema = JSON.parse(readFileSync(`${root}schemas/os-versions.schema.json`, "utf8"));
const yamlText = readFileSync(`${root}test/matrix/os-versions.yaml`, "utf8");

/** Re-serialise the real file with one target changed. */
function withTarget(id: string, edit: (t: Record<string, unknown>) => void): string {
  const doc = parse(yamlText);
  edit(doc.targets[id]);
  return stringify(doc);
}

describe("parseOsVersions", () => {
  it("loads the real target list with typed hosts, targets and retired OSes", () => {
    const v = parseOsVersions(yamlText, schema);
    expect(v.schemaVersion).toBe(1);
    expect(Object.keys(v.hosts)).toContain("win-x64");
    expect(v.targets["steamos-stable"]?.family).toBe("steamos");
    expect(v.retired.jelos?.successor).toBe("rocknix");
  });

  it.each(["priority", "model", "layers", "versions"])("rejects a target without %s", (field) => {
    const text = withTarget("nextui", (t) => {
      delete t[field];
    });
    expect(() => parseOsVersions(text, schema)).toThrow(/invalid os-versions/);
  });

  it("rejects a target with an l3 layer but no l3 backend", () => {
    const text = withTarget("steamos-stable", (t) => {
      delete t.l3_backend;
    });
    expect(() => parseOsVersions(text, schema)).toThrow(/l3_backend/);
  });
});

describe("registry devices against the matrix", () => {
  const deviceSchema = JSON.parse(readFileSync(`${root}schemas/device.schema.json`, "utf8"));
  const devices = loadRegistry(`${root}registry/devices`, deviceSchema);
  const families = new Set(
    Object.values(parseOsVersions(yamlText, schema).targets).map((t) => t.family),
  );

  it.each(
    devices.filter((d) => d.os).map((d) => [d.id, d.os]),
  )("%s runs %s, which the matrix has a target for", (_id, os) => {
    expect(families).toContain(os);
  });
});

describe("resolveMinimum", () => {
  it("reads `previous` as N-1", () => {
    expect(resolveMinimum({ latest: "3", previous: "2", minimum: "previous" })).toBe("2");
  });

  it("returns a pinned minimum as written", () => {
    expect(resolveMinimum({ latest: "3", previous: "2", minimum: "1" })).toBe("1");
  });
});

describe("matrixPlan", () => {
  const v: OsVersions = parseOsVersions(yamlText, schema);

  it("runs a supported target's PR layers on a PR", () => {
    const jobs = matrixPlan(v, "pr").targets;
    expect(jobs).toContainEqual(expect.objectContaining({ target: "steamos-stable", layer: "l1" }));
    expect(jobs).not.toContainEqual(
      expect.objectContaining({ target: "steamos-stable", layer: "l3" }),
    );
  });

  it("never runs a target that is not supported, and lists it as skipped with its status", () => {
    const plan = matrixPlan(v, "pr");
    expect(plan.targets.map((j) => j.target)).not.toContain("nextui");
    expect(plan.skipped).toContainEqual(
      expect.objectContaining({ id: "nextui", layer: "l1", status: "research" }),
    );
  });

  it("carries the verify flag so the job summary can say so", () => {
    const job = matrixPlan(v, "pr").targets.find((j) => j.target === "steamos-stable");
    expect(job?.verify).toBe(true);
  });

  it("gives an L3 job its backend", () => {
    const job = matrixPlan(v, "nightly").targets.find(
      (j) => j.target === "bazzite-deck" && j.layer === "l3",
    );
    expect(job?.backend).toBe("qemu");
  });

  it("runs every supported CI layer on a release, and never the hardware layer", () => {
    const jobs = matrixPlan(v, "release").targets;
    const steamos = jobs.filter((j) => j.target === "steamos-stable").map((j) => j.layer);
    expect(steamos.sort()).toEqual(["l1", "l3"]);
    expect(jobs.some((j) => (j.layer as string) === "l4")).toBe(false);
  });

  it("runs supported and preview hosts with a runner, and skips the rest with a reason", () => {
    const plan = matrixPlan(v, "pr");
    expect(plan.hosts).toEqual([
      { host: "win-x64", runner: "windows-latest", writer: "diskpart-vdisk" },
      { host: "win-arm64", runner: "windows-11-arm", writer: "diskpart-vdisk" },
      { host: "mac-arm64", runner: "macos-latest", writer: "hdiutil" },
      { host: "mac-x64", runner: "macos-15-intel", writer: "hdiutil" },
      { host: "linux-x64", runner: "ubuntu-latest", writer: "losetup" },
      { host: "linux-arm64", runner: "ubuntu-24.04-arm", writer: "losetup" },
    ]);
    expect(plan.skipped).toContainEqual(
      expect.objectContaining({ id: "win10-x64", kind: "host", status: "research" }),
    );
  });

  it("tests a preview row like a supported one", () => {
    const preview = parseOsVersions(
      withTarget("nextui", (t) => {
        t.status = "preview";
      }),
      schema,
    );
    const plan = matrixPlan(preview, "pr");
    expect(plan.targets.map((j) => j.target)).toContain("nextui");
    expect(plan.skipped.map((s) => s.id)).not.toContain("nextui");
  });
});
