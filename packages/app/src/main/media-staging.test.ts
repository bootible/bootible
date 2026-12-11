import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deckReimageMediaPlan, type MediaPlan } from "@bootible/core";
import { describe, expect, it } from "vitest";
import { stageMediaPlan } from "./media-staging";

describe("stageMediaPlan", () => {
  it("writes each file's text as given, copies host files, and puts the layout beside the folder", () => {
    const work = mkdtempSync(join(tmpdir(), "stage-"));
    const wallpaper = join(work, "w.png");
    writeFileSync(wallpaper, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const plan: MediaPlan = {
      ...deckReimageMediaPlan({}),
      files: [
        { path: "sources/$OEM$/a.ps1", content: "﻿Write-Host 'é'" },
        { path: "wallpaper.png", content: "", copyFrom: wallpaper },
      ],
    };
    const staged = stageMediaPlan(plan, join(work, "bundle"));
    expect(readFileSync(join(staged.dir, "sources/$OEM$/a.ps1")).subarray(0, 3)).toEqual(
      Buffer.from([0xef, 0xbb, 0xbf]),
    );
    expect(readFileSync(join(staged.dir, "wallpaper.png"))).toEqual(readFileSync(wallpaper));
    expect(staged.planFile).toBe(join(work, "bundle.plan.json"));
    const layout = JSON.parse(readFileSync(staged.planFile, "utf8"));
    expect(layout.partition.filesystem).toBe("exfat");
    expect(layout.fileCount).toBe(2);
  });

  it("starts from an empty folder", () => {
    const work = mkdtempSync(join(tmpdir(), "stage-"));
    const dir = join(work, "bundle");
    stageMediaPlan(
      { ...deckReimageMediaPlan({}), files: [{ path: "old.txt", content: "x" }] },
      dir,
    );
    stageMediaPlan(
      { ...deckReimageMediaPlan({}), files: [{ path: "new.txt", content: "y" }] },
      dir,
    );
    expect(() => readFileSync(join(dir, "old.txt"))).toThrow();
  });
});
