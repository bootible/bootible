/**
 * The writers' slow steps on this computer: unzipping an image, splitting or
 * converting the Windows one. Each runs as a child process that is watched, so
 * the app can say how far it has got and Cancel stops it at once. Run to the end
 * in one blocking call, they looked frozen for minutes and ignored Cancel.
 */
import { execFileSync, spawn } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { CANCEL_SENTINEL } from "./writer-monitor";

/** Runs a command to its end. `onTick` is called about once a second with the
 *  last of what it printed. Rejects as execFile does, with its error output, or
 *  with the cancel sentinel when the person stopped it. */
export type LongRunner = (
  cmd: string,
  args: string[],
  onTick?: (output: string) => void,
) => Promise<void>;

/** What is kept of a command's output: enough for its last lines. */
const KEEP = 4000;
/** How long a stopped command gets to end by itself. */
const KILL_AFTER_MS = 5000;

export function longRunner(cancelled: () => boolean, pollMs = 1000): LongRunner {
  return (cmd, args, onTick) =>
    new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      let stderr = "";
      let stopping = false;
      let kill: NodeJS.Timeout | undefined;
      child.stdout.on("data", (chunk: Buffer) => {
        output = (output + chunk.toString("utf8")).slice(-KEEP);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr = (stderr + chunk.toString("utf8")).slice(-KEEP);
      });
      const timer = setInterval(() => {
        if (stopping) return;
        if (cancelled()) {
          stopping = true;
          child.kill();
          kill = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
          return;
        }
        onTick?.(output);
      }, pollMs);
      const over = (): void => {
        clearInterval(timer);
        clearTimeout(kill);
      };
      child.once("error", (error) => {
        over();
        reject(error);
      });
      child.once("close", (code, signal) => {
        over();
        if (stopping) reject(new Error(CANCEL_SENTINEL));
        else if (code === 0) resolve();
        else {
          const how = signal ? `was stopped (${signal})` : `failed with exit code ${code}`;
          reject(Object.assign(new Error(`${cmd} ${how}`), { stderr }));
        }
      });
    });
}

/** The size of everything under a folder, for a step that fills it. */
export function bytesUnder(dir: string): number {
  let total = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
      if (entry.isFile()) total += statSync(join(entry.parentPath, entry.name)).size;
    }
  } catch {
    // Not made yet, or a file was renamed while this looked: the next tick counts it.
  }
  return total;
}

/** Ways to ask what a zip unpacks to, and where the answer is in what they print. */
const ZIP_SIZE: ReadonlyArray<{ cmd: string; args: string[]; size: RegExp }> = [
  { cmd: "unzip", args: ["-Zt"], size: /,\s*(\d+) bytes uncompressed/ },
  {
    cmd: "python3",
    args: [
      "-c",
      "import sys, zipfile; print(sum(i.file_size for i in zipfile.ZipFile(sys.argv[1]).infolist()))",
    ],
    size: /^(\d+)\s*$/,
  },
];

/** What a zip unpacks to, or 0 when it can't be read. */
export function unzippedBytes(zip: string): number {
  for (const { cmd, args, size } of ZIP_SIZE) {
    try {
      const said = execFileSync(cmd, [...args, zip], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, LC_ALL: "C" },
      });
      const bytes = Number(size.exec(said)?.[1] ?? 0);
      if (bytes > 0) return bytes;
    } catch {
      // Not on this computer: ask the next one.
    }
  }
  return 0;
}

/** "1.2 of 5.6 GB". */
export function gbOf(done: number, total: number): string {
  const gb = (n: number) => (n / 1024 ** 3).toFixed(1);
  return `${gb(Math.min(done, total))} of ${gb(total)} GB`;
}
