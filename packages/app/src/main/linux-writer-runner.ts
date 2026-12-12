/**
 * The Linux writer's process. The app starts it as the person running the app,
 * with the app's own binary in Node mode:
 *
 *   ELECTRON_RUN_AS_NODE=1 <bootible> linux-writer-runner.js <job.json>
 *
 * It downloads and unpacks what the plan needs as that person, then writes the
 * stick with linux-disk-writer.ts, which asks for the password once for the
 * script that touches the disk. The job's steps and progress lines are the Mac
 * writer's (mac-writer-job.ts). No Electron here: only Node and the writer
 * modules, bundled by electron-vite as their own entry.
 */
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  chownSync,
  closeSync,
  existsSync,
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
import { findTool, writePlanToLinuxDisk } from "./linux-disk-writer";
import { type MacWriterJob, runMacWriterJob } from "./mac-writer-job";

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

function findImage(dir: string): string | undefined {
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith(".img")) return join(entry.parentPath, entry.name);
  }
  return undefined;
}

/** Unzip with unzip, or with Python's zipfile where unzip isn't installed (SteamOS has Python). */
function unzip(zip: string, into: string): void {
  if (findTool("unzip")) {
    execFileSync("unzip", ["-q", "-o", zip, "-d", into], { stdio: ["ignore", "ignore", "pipe"] });
    return;
  }
  execFileSync("python3", ["-m", "zipfile", "-e", zip, into], {
    stdio: ["ignore", "ignore", "pipe"],
  });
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
        unzip(zip, into);
        return findImage(into);
      },
      rename: renameSync,
      remove: (path) => rmSync(path, { recursive: true, force: true }),
      chown: chownSync,
      tempDir,
      writePlanToDisk: (o) =>
        writePlanToLinuxDisk({
          plan: o.plan,
          disk: o.disk,
          diskseq: job.diskseq ?? null,
          baseImage: o.baseImage,
          progressFile: job.progressFile,
          eraseFromPct: job.eraseFromPct,
          elevate: job.elevate ?? "pkexec",
        }),
      pid: process.pid,
      startMessage: "Getting ready",
    });
  } finally {
    for (const dir of temps) rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  // A failure before the job could report it: say so on stderr, which the app shows as the detail.
  process.stderr.write(`${(error as Error).message}\n`);
  process.exit(1);
});
