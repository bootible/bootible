import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type MediaPlan, mediaPlanLayoutJson } from "@bootible/core";

export interface StagedPlan {
  /** bootible's files, laid out as they go on the stick. The writer copies this folder. */
  dir: string;
  /** The plan's layout, for the writer script's -PlanFile. Outside `dir`, so it never reaches the stick. */
  planFile: string;
}

/**
 * Write a media plan's files to a fresh staging folder, exactly as the plan
 * gives them (UTF-8; any byte order mark is already in the text), and its layout
 * beside the folder for the elevated writer to read.
 */
export function stageMediaPlan(plan: MediaPlan, dir: string): StagedPlan {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const file of plan.files) {
    const dest = join(dir, file.path);
    mkdirSync(dirname(dest), { recursive: true });
    if (file.copyFrom) copyFileSync(file.copyFrom, dest);
    else writeFileSync(dest, file.content, "utf8");
  }
  const planFile = `${dir}.plan.json`;
  writeFileSync(planFile, mediaPlanLayoutJson(plan), "utf8");
  return { dir, planFile };
}
