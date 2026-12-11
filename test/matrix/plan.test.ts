import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type MatrixPlan, matrixPlan, parseOsVersions } from "@bootible/core";
import { describe, expect, it } from "vitest";
import { fatPathProblem } from "./l1/fat.mts";
import { L1_PAYLOADS } from "./l1/payloads.mts";
import { renderSummary, targetsFor } from "./lib/summary.mts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const versions = parseOsVersions(
  readFileSync(`${root}test/matrix/os-versions.yaml`, "utf8"),
  JSON.parse(readFileSync(`${root}schemas/os-versions.schema.json`, "utf8")),
);

describe("L1 payloads", () => {
  it("has a payload for every target that runs L1", () => {
    const l1 = new Set(
      (["pr", "nightly", "weekly", "release"] as const).flatMap((t) => targetsFor(matrixPlan(versions, t), "l1")),
    );
    expect([...l1].sort()).toEqual(Object.keys(L1_PAYLOADS).sort());
  });

  it.each(Object.entries(L1_PAYLOADS))("%s's files can all live on a FAT stick", (_id, build) => {
    const { files } = build();
    expect(files.length).toBeGreaterThan(0);
    expect(files.map((f) => fatPathProblem(f.path)).filter(Boolean)).toEqual([]);
  });
});

describe("fatPathProblem", () => {
  it("accepts the Windows setup folders bootible writes", () => {
    expect(fatPathProblem("sources/$OEM$/$1/bootible/bootstrap.ps1")).toBeNull();
  });

  it.each([
    ["bootible/a:b.txt", /character/],
    ["bootible/notes.", /dot or a space/],
    ["bootible//x", /empty/],
  ])("rejects %s", (path, why) => {
    expect(fatPathProblem(path)).toMatch(why);
  });
});

describe("renderSummary", () => {
  const plan: MatrixPlan = {
    targets: [
      { target: "steamos-stable", layer: "l1", verify: true },
      { target: "bazzite-deck", layer: "l2", verify: true },
    ],
    hosts: [{ host: "win-x64", runner: "windows-latest", writer: "diskpart-vdisk" }],
    skipped: [{ id: "nextui", kind: "target", layer: "l1", status: "research", reason: "not tested while research" }],
  };
  const md = renderSummary("pr", plan);

  it("says when a running target is unconfirmed", () => {
    expect(md).toMatch(/`steamos-stable` L1 payload — \*\*unconfirmed entry\*\*/);
  });

  it("lists a layer with no CI job as not run, never as running", () => {
    const [running, rest] = md.split("### Not run: layer not built yet");
    expect(running).not.toContain("bazzite-deck");
    expect(rest).toContain("`bazzite-deck` L2 rootfs");
  });

  it("runs a host's app smoke test but lists its writer test as not run", () => {
    const [running, rest] = md.split("### Not run: writer test not built yet");
    expect(running).toContain("- host `win-x64` on `windows-latest`: app build and smoke test");
    expect(running).not.toContain("writer (");
    expect(rest).toContain("- host `win-x64` writer (`diskpart-vdisk`)");
  });

  it("runs the writer test of a host that has one", () => {
    const mac = renderSummary("pr", {
      targets: [],
      hosts: [{ host: "mac-arm64", runner: "macos-latest", writer: "hdiutil" }],
      skipped: [],
    });
    expect(mac).toContain("- host `mac-arm64` on `macos-latest`: app build, smoke test and writer test (`hdiutil`)");
    expect(mac).not.toContain("writer test not built yet");
  });

  it("lists rows that aren't supported, with the reason", () => {
    expect(md).toContain("- target `nextui` L1 payload: not tested while research");
  });
});

describe("L3 on the qemu backend", () => {
  const plan: MatrixPlan = {
    targets: [
      { target: "steamos-stable", layer: "l3", backend: "qemu", verify: false },
      { target: "cachyos-handheld", layer: "l3", backend: "qemu", verify: false },
      { target: "win11-pro", layer: "l3", backend: "ti", verify: false },
    ],
    hosts: [],
    skipped: [],
  };
  const md = renderSummary("nightly", plan);

  it("runs a target that has a baked image", () => {
    expect(targetsFor(plan, "l3")).toEqual(["steamos-stable"]);
    expect(md.split("### Not run")[0]).toContain("`steamos-stable` L3 VM (qemu)");
  });

  it("lists a qemu target with no image as waiting for one, never as running", () => {
    const [running, rest] = md.split("### Not run: no QEMU image baked yet");
    expect(running).not.toContain("cachyos-handheld");
    expect(rest.split("### Not run: layer not built yet")[0]).toContain("`cachyos-handheld` L3 VM (qemu)");
  });

  it("leaves other L3 backends as not built", () => {
    expect(md.split("### Not run: layer not built yet")[1]).toContain("`win11-pro` L3 VM (ti)");
  });

  it("the nightly plan runs SteamOS stable and Bazzite on the qemu backend", () => {
    const l3 = targetsFor(matrixPlan(versions, "nightly"), "l3");
    expect(l3).toContain("steamos-stable");
    expect(l3).toContain("bazzite-deck");
  });
});
