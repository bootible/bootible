import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bakeTargets } from "./targets.mts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const headYaml = readFileSync(`${root}test/matrix/os-versions.yaml`, "utf8");
const bazziteLatest = /bazzite-deck:[\s\S]*?latest: "([^"]+)"/.exec(headYaml)?.[1] ?? "";
const steamosLatest = /steamos-stable:[\s\S]*?latest: "([^"]+)"/.exec(headYaml)?.[1] ?? "";
const targets = (input: Parameters<typeof bakeTargets>[0]) => bakeTargets(input).map((b) => b.target);

describe("bake targets", () => {
  it("reads the current versions", () => {
    expect(bazziteLatest).not.toBe("");
    expect(steamosLatest).not.toBe("");
  });

  it("bakes everything on the weekly schedule", () => {
    expect(targets({ event: "schedule", headYaml })).toEqual(["steamos-stable", "bazzite-deck"]);
  });

  it("bakes only the target asked for by hand", () => {
    expect(targets({ event: "workflow_dispatch", dispatchTarget: "bazzite-deck", headYaml })).toEqual(["bazzite-deck"]);
    expect(() => bakeTargets({ event: "workflow_dispatch", dispatchTarget: "nope", headYaml })).toThrow(/no bake/);
  });

  it("on a PR, bakes the targets whose bake files changed, not their tests", () => {
    const pr = (changed: string[]) => targets({ event: "pull_request", changed, headYaml, baseYaml: headYaml });
    expect(pr(["test/matrix/bake/bazzite/bake.sh"])).toEqual(["bazzite-deck"]);
    expect(pr(["test/matrix/bake/steamos/setup.sh"])).toEqual(["steamos-stable"]);
    expect(pr(["test/matrix/bake/record.test.ts", "test/matrix/bake/bazzite/x.test.ts"])).toEqual([]);
    expect(pr([".github/workflows/bake.yml"])).toEqual(["steamos-stable", "bazzite-deck"]);
  });

  it("on a Renovate bump, bakes the new image and passes the base version on", () => {
    const baseYaml = headYaml.replace(`latest: "${bazziteLatest}"`, 'latest: "44.20260101"');
    const bakes = bakeTargets({ event: "pull_request", changed: ["test/matrix/os-versions.yaml"], headYaml, baseYaml });
    expect(bakes).toEqual([
      {
        target: "bazzite-deck",
        kind: "bazzite",
        label: "Bazzite",
        baseLatest: "44.20260101",
        image: `ghcr.io/ublue-os/bazzite-deck:${bazziteLatest}`,
      },
    ]);
  });

  it("does not rebake SteamOS when only its recorded version changed", () => {
    const baseYaml = headYaml.replace(`latest: "${steamosLatest}"`, 'latest: "3.0.0"');
    expect(targets({ event: "pull_request", changed: ["test/matrix/os-versions.yaml"], headYaml, baseYaml })).toEqual(
      [],
    );
  });

  it("bakes an image target that the base branch does not have yet", () => {
    expect(
      targets({ event: "pull_request", changed: ["test/matrix/os-versions.yaml"], headYaml, baseYaml: null }),
    ).toEqual(["bazzite-deck"]);
  });
});
