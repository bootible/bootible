/**
 * What the macOS writer does once it has administrator rights: the Mac half of
 * the protocol the Windows writer scripts speak (see writer-monitor.ts). The app
 * writes a job file, starts mac-writer-runner.js as root behind the macOS
 * password prompt, and tails the progress file the job appends to.
 *
 * Progress lines are the Windows scripts' JSON lines ({pct, message, status}).
 * The cancel flag is a file, checked before anything is written and while the
 * image downloads; the disk write itself can't be stopped part-way.
 */
import type { MediaPlan } from "@bootible/core";
import { notWrittenHere, type PlanWriteReport } from "./plan-table";
import { CANCEL_SENTINEL } from "./writer-monitor";

export interface MacWriterJob {
  /** The whole disk, as /dev/diskN. */
  disk: string;
  /** The plan with its files' text. The job file is readable only by its owner. */
  plan: MediaPlan;
  /** The base image: a local file, or a .zip to download first. */
  image?: { path: string } | { url: string; keepAt?: string };
  /** The user the app runs as, so a kept download stays theirs and not root's. */
  ownerUid: number;
  ownerGid: number;
  progressFile: string;
  cancelFile: string;
  /** Holds this runner's process id while it runs (see earlier-write.ts). */
  lockFile: string;
  /** The percentage at which the disk is erased, as the app's monitor expects. */
  eraseFromPct: number;
}

export interface MacWriterDeps {
  exists(path: string): boolean;
  appendLine(path: string, line: string): void;
  writeFile(path: string, text: string): void;
  /** Download to a file, calling back with bytes done and total (0 when unknown). */
  download(url: string, to: string, onBytes: (done: number, total: number) => void): Promise<void>;
  /** Unzip into a folder and return the path of the .img inside, or undefined. */
  unzipImage(zip: string, into: string): Promise<string | undefined>;
  rename(from: string, to: string): void;
  /** Remove a file or folder; no error if it isn't there. */
  remove(path: string): void;
  chown(path: string, uid: number, gid: number): void;
  /** A fresh temporary folder, removed when the runner exits. */
  tempDir(): string;
  writePlanToDisk(o: {
    plan: MediaPlan;
    disk: string;
    baseImage?: string;
    onProgress?: (done: number, total: number) => void;
  }): PlanWriteReport;
  pid: number;
}

const MB = 1024 ** 2;

export async function runMacWriterJob(job: MacWriterJob, d: MacWriterDeps): Promise<void> {
  const say = (pct: number, message: string, status = "running") =>
    d.appendLine(job.progressFile, JSON.stringify({ pct, message, status }));
  const stopIfCancelled = () => {
    if (d.exists(job.cancelFile)) throw new Error(CANCEL_SENTINEL);
  };
  let erasing = false;

  if (d.exists(job.cancelFile)) {
    say(0, "Cancelled before anything was written.", "cancelled");
    return;
  }
  d.writeFile(job.lockFile, `pid ${d.pid}\n`);
  say(1, "Permission granted. Starting");
  try {
    const missing = notWrittenHere(job.plan);
    if (missing.length > 0) {
      throw new Error(
        `The Mac writer can't yet write ${missing.join(" or ")}, so nothing was written.`,
      );
    }
    const baseImage = await imageFor(job, d, say, stopIfCancelled);
    stopIfCancelled();

    erasing = true;
    say(job.eraseFromPct, "Erasing the USB drive");
    let shown = job.eraseFromPct;
    d.writePlanToDisk({
      plan: job.plan,
      disk: job.disk,
      baseImage,
      onProgress: (done, total) => {
        const pct =
          job.eraseFromPct + Math.floor((done / Math.max(total, 1)) * (90 - job.eraseFromPct));
        if (pct > shown) {
          shown = pct;
          say(pct, "Writing SteamOS to the USB drive");
        }
      },
    });
    say(100, "Done. The USB drive is ready.", "done");
  } catch (error) {
    const message = (error as Error).message;
    if (message === CANCEL_SENTINEL && !erasing) {
      say(0, "Cancelled. Nothing on the USB drive was changed.", "cancelled");
    } else {
      say(0, `Failed: ${message}`, "error");
    }
  } finally {
    d.remove(job.lockFile);
  }
}

/** The base image to write: the one given, or the download, unzipped. A download
 *  kept for next time is renamed into place whole and handed to the user. */
async function imageFor(
  job: MacWriterJob,
  d: MacWriterDeps,
  say: (pct: number, message: string) => void,
  stopIfCancelled: () => void,
): Promise<string | undefined> {
  if (!job.image) return undefined;
  if ("path" in job.image) return job.image.path;

  const { url, keepAt } = job.image;
  const work = keepAt ? undefined : d.tempDir();
  const zip = keepAt ? `${keepAt}.zip` : `${work}/steamos.img.zip`;
  const extract = keepAt ? `${keepAt}.extract` : `${work}/img`;
  d.remove(zip);
  d.remove(extract);
  say(2, "Downloading the SteamOS recovery image (several GB)");
  let shown = 2;
  try {
    await d.download(url, zip, (done, total) => {
      stopIfCancelled();
      const pct = total > 0 ? 2 + Math.floor((done / total) * 36) : 2;
      if (pct > shown) {
        shown = pct;
        say(pct, `Downloading the image: ${Math.round(done / MB)} of ${Math.round(total / MB)} MB`);
      }
    });
    stopIfCancelled();
    say(39, "Unzipping the image");
    const image = await d.unzipImage(zip, extract);
    if (!image) throw new Error("No .img found in the downloaded archive.");
    if (!keepAt) return image;
    d.rename(image, keepAt);
    d.chown(keepAt, job.ownerUid, job.ownerGid);
    say(46, "Image ready");
    return keepAt;
  } finally {
    d.remove(zip);
    if (keepAt) d.remove(extract);
  }
}
