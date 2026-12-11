// Which targets a bake.yml run bakes.
//   tsx test/matrix/bake/targets.mts <event> [<dispatch target>]
// On pull_request it reads BASE_SHA and HEAD_SHA from the environment and
// compares the two commits. Prints the list as JSON and, in GitHub Actions,
// writes `bakes` (a JSON list for the job matrix) to $GITHUB_OUTPUT.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

/** Targets with a bake: the folder under test/matrix/bake/ that bakes each, and
 *  the OS name used in commit messages. */
export const BAKES = {
  "steamos-stable": { kind: "steamos", label: "SteamOS" },
  "bazzite-deck": { kind: "bazzite", label: "Bazzite" },
} as const satisfies Record<string, { kind: string; label: string }>;
export type BakeTarget = keyof typeof BAKES;

export interface Bake {
  target: BakeTarget;
  kind: (typeof BAKES)[BakeTarget]["kind"];
  label: string;
  /** The base branch's `latest`, when a PR changed it (a Renovate bump). */
  baseLatest: string;
  /** For a container-image target: the exact image to bake. Its version is
   *  known before the bake, so os-versions.yaml drives it. */
  image: string;
}

export interface BakeInput {
  event: string;
  dispatchTarget?: string;
  /** Files the PR changes. */
  changed?: string[];
  headYaml: string;
  baseYaml?: string | null;
}

type Versions = {
  targets?: Record<string, { versions?: { latest?: string | null }; source?: { kind?: string; image?: string } }>;
};

const latestOf = (doc: Versions | null, target: string): string | null =>
  doc?.targets?.[target]?.versions?.latest ?? null;

function imageOf(doc: Versions, target: string): string {
  const source = doc.targets?.[target]?.source;
  const latest = latestOf(doc, target);
  return source?.kind === "oci" && source.image && latest ? `${source.image}:${latest}` : "";
}

export function bakeTargets(input: BakeInput): Bake[] {
  const head = parse(input.headYaml) as Versions;
  const base = input.baseYaml ? (parse(input.baseYaml) as Versions) : null;
  const all = Object.keys(BAKES) as BakeTarget[];

  let chosen: BakeTarget[];
  if (input.event === "workflow_dispatch") {
    if (!input.dispatchTarget || !(input.dispatchTarget in BAKES)) {
      throw new Error(`no bake for ${input.dispatchTarget ?? "(none)"}`);
    }
    chosen = [input.dispatchTarget as BakeTarget];
  } else if (input.event === "pull_request") {
    const changed = input.changed ?? [];
    const isTest = (f: string) => f.endsWith(".test.ts");
    // A version in os-versions.yaml is an input only for image targets; for
    // SteamOS it is the bake's output, so a change to it is not a reason to bake.
    chosen = all.filter(
      (t) =>
        changed.includes(".github/workflows/bake.yml") ||
        changed.some((f) => f.startsWith(`test/matrix/bake/${BAKES[t].kind}/`) && !isTest(f)) ||
        (changed.includes("test/matrix/os-versions.yaml") &&
          imageOf(head, t) !== "" &&
          latestOf(base, t) !== latestOf(head, t)),
    );
  } else {
    chosen = all;
  }

  return chosen.map((target) => {
    const baseLatest = latestOf(base, target);
    return {
      target,
      kind: BAKES[target].kind,
      label: BAKES[target].label,
      baseLatest: baseLatest && baseLatest !== latestOf(head, target) ? baseLatest : "",
      image: imageOf(head, target),
    };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [event, dispatchTarget] = process.argv.slice(2);
  if (!event) {
    console.error("usage: tsx test/matrix/bake/targets.mts <event> [<dispatch target>]");
    process.exit(2);
  }
  const yamlPath = "test/matrix/os-versions.yaml";
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  let changed: string[] | undefined;
  let baseYaml: string | null = null;
  if (event === "pull_request") {
    const { BASE_SHA, HEAD_SHA } = process.env;
    if (!BASE_SHA || !HEAD_SHA) throw new Error("pull_request needs BASE_SHA and HEAD_SHA");
    changed = git("diff", "--name-only", `${BASE_SHA}...${HEAD_SHA}`).split("\n").filter(Boolean);
    // The base branch may not have the file yet.
    if (git("ls-tree", "--name-only", BASE_SHA, yamlPath).trim()) baseYaml = git("show", `${BASE_SHA}:${yamlPath}`);
  }
  const bakes = bakeTargets({
    event,
    dispatchTarget,
    changed,
    baseYaml,
    headYaml: readFileSync(`${root}${yamlPath}`, "utf8"),
  });
  console.log(JSON.stringify(bakes, null, 2));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `bakes=${JSON.stringify(bakes)}\n`);
}
