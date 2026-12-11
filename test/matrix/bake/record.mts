// Record a bake's result in os-versions.yaml.
//   tsx test/matrix/bake/record.mts <target> <version> <sha256> [<base latest>]
//
// A new version becomes `latest`, the old `latest` moves to `previous`, and the
// checksum of the baked artifact goes in `sha256`. On a PR that already moved
// `latest` itself (a Renovate bump), <base latest> is the base branch's
// `latest`, and it becomes `previous`. `minimum` is never touched:
// only a person changes it, with a release note. Only those lines change; the
// rest of the file stays as people wrote it.
// Prints the result as JSON and, in GitHub Actions, writes `changed` to
// $GITHUB_OUTPUT.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isMap, isScalar, parseDocument, type Scalar, type YAMLMap } from "yaml";

export interface BakeRecord {
  text: string;
  changed: boolean;
  latest: string;
  previous: string | null;
}

const SHA256 = /^[0-9a-f]{64}$/;

export function recordBake(
  yamlText: string,
  target: string,
  version: string,
  sha256: string,
  baseLatest: string | null = null,
): BakeRecord {
  if (!version) throw new Error("version is empty");
  if (!SHA256.test(sha256)) throw new Error(`not a sha256: ${sha256}`);
  const doc = parseDocument(yamlText);
  const versions = doc.getIn(["targets", target, "versions"], true);
  if (!isMap(versions)) throw new Error(`no targets.${target}.versions in os-versions.yaml`);
  if (versions.flow) throw new Error(`targets.${target}.versions must be a block map to record a bake`);

  const latestNode = scalar(versions, "latest");
  const previousNode = scalar(versions, "previous");
  const shaNode = versions.get("sha256", true);
  const oldLatest = latestNode.value as string | null;
  const oldPrevious = previousNode.value as string | null;
  const oldSha = isScalar(shaNode) ? shaNode.value : null;

  // The version the bake replaces: the base branch's, when the PR moved `latest`.
  const replaced = baseLatest && baseLatest !== version ? baseLatest : oldLatest !== version ? oldLatest : null;
  const previousDue = replaced !== null && oldPrevious !== replaced;

  if (oldLatest === version && oldSha === sha256 && !previousDue) {
    return { text: yamlText, changed: false, latest: version, previous: oldPrevious };
  }

  // Each edit replaces a value up to the end of its line, so a note after the
  // old value goes with it.
  const edits: Array<{ from: number; to: number; text: string }> = [];
  const replaceValue = (node: Scalar, value: string) =>
    edits.push({ from: start(node), to: lineEnd(yamlText, start(node)), text: JSON.stringify(value) });

  let previous = oldPrevious;
  if (oldLatest !== version) replaceValue(latestNode, version);
  if (previousDue) {
    replaceValue(previousNode, replaced);
    previous = replaced;
  }
  if (isScalar(shaNode)) {
    if (oldSha !== sha256) replaceValue(shaNode, sha256);
  } else {
    const keyAt = start(versions.items[0]?.key);
    const indent = keyAt - (yamlText.lastIndexOf("\n", keyAt) + 1);
    const at = lineEnd(yamlText, start(versions.items.at(-1)?.value));
    edits.push({ from: at, to: at, text: `\n${" ".repeat(indent)}sha256: ${JSON.stringify(sha256)}` });
  }

  let text = yamlText;
  for (const e of edits.sort((a, b) => b.from - a.from)) text = text.slice(0, e.from) + e.text + text.slice(e.to);
  return { text, changed: true, latest: version, previous };
}

function scalar(map: YAMLMap, key: string): Scalar {
  const node = map.get(key, true);
  if (!isScalar(node)) throw new Error(`versions.${key} is missing or not a plain value`);
  return node;
}

function start(node: unknown): number {
  const at = (node as { range?: [number, number, number] } | undefined)?.range?.[0];
  if (at === undefined) throw new Error("os-versions.yaml node has no source position");
  return at;
}

function lineEnd(text: string, from: number): number {
  const at = text.indexOf("\n", from);
  return at === -1 ? text.length : at;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [target, version, sha256, baseLatest] = process.argv.slice(2);
  if (!target || !version || !sha256) {
    console.error("usage: tsx test/matrix/bake/record.mts <target> <version> <sha256> [<base latest>]");
    process.exit(2);
  }
  const path = fileURLToPath(new URL("../os-versions.yaml", import.meta.url));
  const result = recordBake(readFileSync(path, "utf8"), target, version, sha256, baseLatest || null);
  if (result.changed) writeFileSync(path, result.text);
  console.log(JSON.stringify({ changed: result.changed, latest: result.latest, previous: result.previous }));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${result.changed}\n`);
}
