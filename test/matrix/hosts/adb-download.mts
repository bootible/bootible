// Downloads Google's ADB for this computer, unpacks it with every command the app
// would try here, and runs it.
//   npx tsx test/matrix/hosts/adb-download.mts
//
// A download that fails says nothing about bootible, so that is reported as not
// checked.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { adbFiles, platformToolsUrl, unzipCommands } from "../../../packages/app/src/main/adb-tools.ts";
import { hostOs } from "../../../packages/app/src/main/errors.ts";

const os = hostOs();
const url = platformToolsUrl(os, process.arch);
if (!url) {
  console.log(`Google has no ADB for ${os} on ${process.arch}; the app says so instead of downloading one.`);
  process.exit(0);
}

const work = mkdtempSync(join(tmpdir(), "adb-download-"));
const zip = join(work, "platform-tools.zip");
try {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
} catch (error) {
  console.log(`Not checked: ${url} could not be downloaded (${(error as Error).message}).`);
  process.exit(0);
}

let failed = 0;
for (const [i, command] of unzipCommands(os, zip, join(work, "0"), process.env).entries()) {
  const into = join(work, String(i));
  mkdirSync(into, { recursive: true });
  const args = command.args.map((a) => (a === join(work, "0") ? into : a));
  const unpacked = spawnSync(command.file, args, { encoding: "utf8" });
  const adb = adbFiles({ os, env: {}, home: homedir(), userData: into })[0]?.path ?? "";
  if (unpacked.status === 0 && os !== "windows") chmodSync(adb, 0o755);
  const ran = spawnSync(adb, ["version"], { encoding: "utf8" });
  const ok = unpacked.status === 0 && ran.status === 0 && /Android Debug Bridge/.test(ran.stdout);
  console.log(`${command.file}: ${ok ? ran.stdout.split(/\r?\n/).slice(0, 2).join(", ") : "failed"}`);
  if (!ok) {
    failed++;
    console.error(unpacked.error?.message ?? unpacked.stderr, ran.error?.message ?? ran.stderr);
  }
}
process.exit(failed > 0 ? 1 : 0);
