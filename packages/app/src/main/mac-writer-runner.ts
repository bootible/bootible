/**
 * The macOS writer's process. The app starts it as root behind the macOS
 * password prompt (mac-launcher.ts), with the app's own binary in Node mode:
 *
 *   ELECTRON_RUN_AS_NODE=1 <bootible> mac-writer-runner.js <job.json>
 *
 * It reads the job, carries it out with mac-writer-job.ts and exits. No
 * Electron here: only Node and the writer modules, bundled by electron-vite as
 * their own entry.
 */
import "./network";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  chownSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attachIso, detachDisk } from "./mac-disks";
import { type MacWriterJob, runMacWriterJob } from "./mac-writer-job";
import { writePlanToDisk } from "./macos-disk-writer";
import { runCommand } from "./plan-table";
import { catalogDriverUrl } from "./update-catalog";
import { readFolder } from "./volume-files";
import { currentFidoData, windowsIsoLink } from "./windows-iso-link";
import { convertEsd, installImageOf, stageWindowsMedia } from "./windows-media";

const temps: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "bootible-writer-"));
  temps.push(dir);
  return dir;
}

async function download(url: string, to: string, onBytes: (done: number, total: number) => void) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`The download failed: ${res.status} ${res.statusText}`);
  const total = Number(res.headers.get("content-length") ?? 0);
  const fd = openSync(to, "w");
  let done = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      writeSync(fd, chunk);
      done += chunk.length;
      onBytes(done, total);
    }
  } finally {
    closeSync(fd);
  }
  if (total > 0 && done !== total)
    throw new Error(`The download stopped at ${done} of ${total} bytes.`);
}

/** Run a command for its effect. Its error output is kept for the message. */
function runQuiet(cmd: string, args: string[]): string {
  execFileSync(cmd, args, { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
  return "";
}

function findImage(dir: string): string | undefined {
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith(".img")) return join(entry.parentPath, entry.name);
  }
  return undefined;
}

async function main(): Promise<void> {
  const jobFile = process.argv[2];
  if (!jobFile) throw new Error("No job file was given to the writer.");
  const job = JSON.parse(readFileSync(jobFile, "utf8")) as MacWriterJob;
  try {
    await runMacWriterJob(job, {
      exists: existsSync,
      appendLine: (path, line) => appendFileSync(path, `${line}\n`),
      writeFile: (path, text) => writeFileSync(path, text),
      download,
      unzipImage: async (zip, into) => {
        execFileSync("ditto", ["-x", "-k", zip, into]);
        return findImage(into);
      },
      rename: renameSync,
      remove: (path) => rmSync(path, { recursive: true, force: true }),
      chown: chownSync,
      tempDir,
      writePlanToDisk,
      pid: process.pid,
      windows: {
        isoLink: async (choice) =>
          windowsIsoLink(choice, await currentFidoData(async (url) => (await fetch(url)).text())),
        attach: (iso) => {
          const mountPoint = tempDir();
          const device = attachIso(iso, mountPoint, runCommand);
          return { mountPoint, detach: () => detachDisk(device, runCommand) };
        },
        installImage: (sourcesDir) => installImageOf(sourcesDir),
        convertEsd: (image, dir, wimlib) => convertEsd(image, dir, wimlib, runQuiet),
        driverUrl: (query) => catalogDriverUrl(query),
        unpackCab: async (cab, into) => {
          mkdirSync(into, { recursive: true });
          execFileSync("tar", ["-xf", cab, "-C", into], { stdio: ["ignore", "ignore", "pipe"] });
        },
        stageMedia: (o) => stageWindowsMedia({ ...o, run: runQuiet }),
        folder: (path) => readFolder(path),
      },
    });
  } finally {
    for (const dir of temps) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // An image that wouldn't detach is still mounted here, read-only.
      }
    }
  }
}

main().catch((error: unknown) => {
  // A failure before the job could report it: say so on stderr, which the app shows as the detail.
  process.stderr.write(`${(error as Error).message}\n`);
  process.exit(1);
});
