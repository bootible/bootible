/**
 * What the macOS writer does once it has administrator rights: the Mac half of
 * the protocol the Windows writer scripts speak (see writer-monitor.ts). The app
 * writes a job file, starts mac-writer-runner.js as root behind the macOS
 * password prompt, and tails the progress file the job appends to.
 *
 * Progress lines are the Windows scripts' JSON lines ({pct, message, status}).
 * The cancel flag is a file, checked before anything is written, while the image
 * downloads and as the disk is written and read back.
 */
import { join } from "node:path/posix";
import type { MediaPlan } from "@bootible/core";
import { gbOf } from "./long-command";
import { type ExtraContents, notWrittenHere, type PlanWriteReport } from "./plan-table";
import { driverMissNote } from "./update-catalog";
import { mergeAt, type VolumeDir } from "./volume-files";
import type { IsoChoice } from "./windows-iso-link";
import type { InstallImage, WindowsMediaStage } from "./windows-media";
import { CANCEL_SENTINEL, WriteCancelled } from "./writer-monitor";

export interface MacWriterJob {
  /** The whole disk, as /dev/diskN on a Mac or /dev/sdX on Linux. */
  disk: string;
  /** Linux: the disk's sequence number when it was chosen, checked again just before writing. */
  diskseq?: number | null;
  /** Linux: how the root script is run. A password prompt unless CI asks for sudo. */
  elevate?: "pkexec" | "sudo";
  /** The plan with its files' text. The job file is readable only by its owner. */
  plan: MediaPlan;
  /** The base image: a local file, or a .zip to download first. */
  image?: { path: string } | { url: string; keepAt?: string };
  /** The user the app runs as, so a kept download stays theirs and not root's. */
  ownerUid: number;
  ownerGid: number;
  progressFile: string;
  cancelFile: string;
  /** Linux: the person has read why the password is needed when this file exists.
   *  Absent in a check that nobody is there to read. */
  goFile?: string;
  /** Holds this runner's process id while it runs (see earlier-write.ts). */
  lockFile: string;
  /** The percentage at which the disk is erased, as the app's monitor expects. */
  eraseFromPct: number;
  /** Where the Windows installer comes from, for a plan that names one. */
  windows?: {
    /** A local ISO, or Fido's choice to download (kept at keepAt for next time). */
    iso: { path: string } | { choice: IsoChoice; keepAt?: string };
    /** The WiFi driver: a folder of its files, or a Microsoft Update Catalog search. */
    driver: { path: string } | { query: string };
    /** wimlib-imagex, shipped in the app's resources. */
    wimlib: string;
    /** Linux: cabextract, shipped beside it. */
    cabextract?: string;
  };
}

/** Said when all is ready but the password is still to be asked for. The app adds
 *  why it is needed (the progress panel's "waiting" state). */
export const READY_TO_WRITE = "Ready to write. Your password is needed next";

/** The Windows installer steps, given separately so they can be faked in tests. */
export interface WindowsMediaDeps {
  isoLink(choice: IsoChoice): Promise<string>;
  /** Attach the ISO read-only and return where it is mounted. */
  attach(iso: string): Promise<{ mountPoint: string; detach(): void }>;
  installImage(sourcesDir: string): InstallImage;
  /** Export an install.esd into a .wim in `dir` that can be split. */
  convertEsd(
    image: InstallImage,
    dir: string,
    wimlib: string,
    onPercent: (percent: number) => void,
  ): Promise<string>;
  driverUrl(query: string): Promise<string>;
  unpackCab(cab: string, into: string): Promise<void>;
  /** Windows Setup's files, with the install image split into `into`. */
  stageMedia(o: Omit<WindowsMediaStage, "run">): Promise<VolumeDir>;
  /** A folder on this computer and everything under it. */
  folder(path: string): VolumeDir;
}

export interface MacWriterDeps {
  exists(path: string): boolean;
  appendLine(path: string, line: string): void;
  writeFile(path: string, text: string): void;
  /** Download to a file, calling back with bytes done and total (0 when unknown). */
  download(url: string, to: string, onBytes: (done: number, total: number) => void): Promise<void>;
  /** Unzip into a folder and return the path of the .img inside, or undefined.
   *  Calls back with bytes done and total (0 when unknown). */
  unzipImage(
    zip: string,
    into: string,
    onBytes: (done: number, total: number) => void,
  ): Promise<string | undefined>;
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
    extra?: { root: VolumeDir; contents: ExtraContents };
    onFiles?: (done: number, total: number) => void;
    onCheck?: (done: number, total: number) => void;
  }): PlanWriteReport;
  pid: number;
  windows?: WindowsMediaDeps;
  /** The first progress line. A Mac's runner starts once the password is given;
   *  the Linux runner asks for it later, just before it writes. */
  startMessage?: string;
  /** The Linux writer asks for the password, then says itself when it erases. */
  asksBeforeErasing?: boolean;
  /** What to say while the ISO is opened, where the desktop may open it too. */
  openingIso?: string;
  /** A moment's wait between looks for the person's go-ahead (goFile). */
  pause?(): Promise<void>;
}

export async function runMacWriterJob(job: MacWriterJob, d: MacWriterDeps): Promise<void> {
  let said = "";
  const say = (pct: number, message: string, status = "running") => {
    const line = JSON.stringify({ pct, message, status });
    // A step that reports all the time has nothing new to say most of the time.
    if (line === said) return;
    said = line;
    d.appendLine(job.progressFile, line);
  };
  const stopIfCancelled = () => {
    if (d.exists(job.cancelFile)) throw new Error(CANCEL_SENTINEL);
  };
  const stopPartWay = () => {
    if (d.exists(job.cancelFile)) throw new WriteCancelled(true);
  };

  if (d.exists(job.cancelFile)) {
    say(0, "Cancelled before anything was written.", "cancelled");
    return;
  }
  d.writeFile(job.lockFile, `pid ${d.pid}\n`);
  say(1, d.startMessage ?? "Permission granted. Starting");
  let media: PreparedWindowsMedia | undefined;
  try {
    // The driver can be missing: Windows installs without it.
    const missing = notWrittenHere(job.plan, {
      windowsInstaller: Boolean(job.windows && d.windows),
      wifiDriver: true,
    });
    if (missing.length > 0) {
      throw new Error(
        `The Mac writer can't yet write ${missing.join(" or ")}, so nothing was written.`,
      );
    }
    const baseImage = await imageFor(job, d, say, stopIfCancelled);
    if (job.plan.windowsInstaller && job.windows && d.windows) {
      media = await prepareWindowsMedia(job, job.windows, d, d.windows, say, stopIfCancelled);
    }
    const extra = media ? await stageWindows(job, media, d, say) : undefined;
    stopIfCancelled();

    if (job.goFile) {
      say(job.eraseFromPct - 1, READY_TO_WRITE, "waiting");
      while (!d.exists(job.goFile)) {
        await d.pause?.();
        stopIfCancelled();
      }
      d.remove(job.goFile);
    }
    if (!d.asksBeforeErasing) say(job.eraseFromPct, "Erasing the USB drive");
    let checked = -1;
    const copying = "Copying Windows media to the USB drive";
    d.writePlanToDisk({
      plan: job.plan,
      disk: job.disk,
      baseImage,
      extra,
      onFiles: (done, total) => {
        stopPartWay();
        if (!extra) return;
        const pct =
          job.eraseFromPct + Math.floor((done / Math.max(total, 1)) * (95 - job.eraseFromPct));
        say(pct, `${copying}: ${gbOf(done, total)}`);
      },
      onProgress: (done, total) => {
        stopPartWay();
        const pct =
          job.eraseFromPct + Math.floor((done / Math.max(total, 1)) * (90 - job.eraseFromPct));
        say(pct, `Writing SteamOS to the USB drive: ${gbOf(done, total)}`);
      },
      // Reading back can take as long as writing did, so its own percentage is
      // in the message: each line also shows the write has not stalled.
      onCheck: (done, total) => {
        stopPartWay();
        const part = Math.floor((done / Math.max(total, 1)) * 100);
        if (part > checked) {
          checked = part;
          say(95 + Math.floor(part / 25), `Checking the USB drive: ${part}%`);
        }
      },
    });
    say(100, "Done. The USB drive is ready.", "done");
  } catch (error) {
    const message = (error as Error).message;
    if (error instanceof WriteCancelled && error.erased) {
      say(
        0,
        "Cancelled. The USB drive was erased and is not finished, so write it again before you use it.",
        "cancelled",
      );
    } else if (message === CANCEL_SENTINEL) {
      say(0, "Cancelled. Nothing on the USB drive was changed.", "cancelled");
    } else {
      say(0, `Failed: ${message}`, "error");
    }
  } finally {
    media?.release();
    d.remove(job.lockFile);
  }
}

type WindowsSource = NonNullable<MacWriterJob["windows"]>;

interface PreparedWindowsMedia {
  deps: WindowsMediaDeps;
  wimlib: string;
  /** The mounted ISO. */
  mountPoint: string;
  image: InstallImage;
  convertedWim?: string;
  /** The unpacked driver, when it was found. */
  driver?: string;
  /** Detach the ISO. */
  release(): void;
}

/** Everything the Windows installer needs, ready before the stick is erased:
 *  the ISO (downloaded if need be), its install image, and the driver. */
async function prepareWindowsMedia(
  job: MacWriterJob,
  windows: WindowsSource,
  d: MacWriterDeps,
  w: WindowsMediaDeps,
  say: (pct: number, message: string) => void,
  stopIfCancelled: () => void,
): Promise<PreparedWindowsMedia> {
  const iso = await isoFor(job, windows.iso, d, w, say, stopIfCancelled);
  stopIfCancelled();

  say(41, d.openingIso ?? "Checking the Windows ISO");
  const attached = await w.attach(iso);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    attached.detach();
  };
  try {
    const image = w.installImage(join(attached.mountPoint, "sources"));
    let convertedWim: string | undefined;
    if (image.kind === "esd-convert") {
      const converting = "Converting the Windows image so it fits on the USB drive";
      say(41, converting);
      convertedWim = await w.convertEsd(image, d.tempDir(), windows.wimlib, (percent) =>
        say(41, `${converting}: ${percent}%`),
      );
    }
    stopIfCancelled();

    let driver: string | undefined;
    if (job.plan.wifiDriver) {
      say(42, "Resolving the WiFi driver");
      try {
        driver = await driverFor(windows.driver, d, w);
      } catch (error) {
        say(42, driverMissNote(error));
      }
    }
    return {
      deps: w,
      wimlib: windows.wimlib,
      mountPoint: attached.mountPoint,
      image,
      convertedWim,
      driver,
      release,
    };
  } catch (error) {
    release();
    throw error;
  }
}

/** The ISO to use: the one given, or Microsoft's, downloaded. A download kept for
 *  next time is renamed into place whole and handed to the user. */
async function isoFor(
  job: MacWriterJob,
  iso: WindowsSource["iso"],
  d: MacWriterDeps,
  w: WindowsMediaDeps,
  say: (pct: number, message: string) => void,
  stopIfCancelled: () => void,
): Promise<string> {
  if ("path" in iso) return iso.path;
  const { choice, keepAt } = iso;
  say(
    3,
    `Asking Microsoft for a download link: Windows 11 ${choice.ed} ${choice.lang} ${choice.arch}`,
  );
  const url = await w.isoLink(choice);
  stopIfCancelled();
  const to = keepAt ? `${keepAt}.part` : join(d.tempDir(), "Win11.iso");
  d.remove(to);
  say(4, "Downloading the Windows 11 ISO (several GB)");
  let shown = 4;
  try {
    await d.download(url, to, (done, total) => {
      stopIfCancelled();
      const pct = total > 0 ? 4 + Math.floor((done / total) * 36) : 4;
      if (pct > shown) {
        shown = pct;
        say(pct, `Downloading the Windows 11 ISO: ${gbOf(done, total)}`);
      }
    });
  } catch (error) {
    d.remove(to);
    throw error;
  }
  if (!keepAt) return to;
  d.rename(to, keepAt);
  d.chown(keepAt, job.ownerUid, job.ownerGid);
  return keepAt;
}

/** The driver's folder: the one given, or the catalog's .cab, unpacked. */
async function driverFor(
  driver: WindowsSource["driver"],
  d: MacWriterDeps,
  w: WindowsMediaDeps,
): Promise<string> {
  if ("path" in driver) return driver.path;
  const url = await w.driverUrl(driver.query);
  const work = d.tempDir();
  const cab = join(work, "driver.cab");
  await d.download(url, cab, () => {});
  const into = join(work, "driver");
  await w.unpackCab(cab, into);
  return into;
}

/** Windows Setup's files and the driver, gathered on this computer before the
 *  stick is erased. The install image is split here, so the stick is erased
 *  only once everything that goes on it is ready. */
async function stageWindows(
  job: MacWriterJob,
  m: PreparedWindowsMedia,
  d: MacWriterDeps,
  say: (pct: number, message: string) => void,
): Promise<{ root: VolumeDir; contents: ExtraContents }> {
  const root = await m.deps.stageMedia({
    iso: m.mountPoint,
    image: m.image,
    convertedWim: m.convertedWim,
    splitMb: job.plan.windowsInstaller?.splitMb ?? 0,
    wimlib: m.wimlib,
    into: d.tempDir(),
    onSplit: (done, total) =>
      say(
        43 + Math.floor((Math.min(done, total) / Math.max(total, 1)) * 5),
        `Splitting the Windows image so it fits on the USB drive: ${gbOf(done, total)}`,
      ),
  });
  let wifiDriver = false;
  if (m.driver && job.plan.wifiDriver) {
    say(48, "Staging the WiFi driver");
    mergeAt(root, job.plan.wifiDriver.into, m.deps.folder(m.driver));
    wifiDriver = true;
  } else if (job.plan.wifiDriver) {
    say(48, "Skipping the WiFi driver (not fetched): connect WiFi after first boot");
  }
  return { root, contents: { windowsInstaller: true, wifiDriver } };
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
        say(pct, `Downloading the image: ${gbOf(done, total)}`);
      }
    });
    stopIfCancelled();
    say(39, "Unzipping the image");
    const image = await d.unzipImage(zip, extract, (done, total) => {
      if (total <= 0) return;
      const part = Math.min(done, total) / total;
      say(39 + Math.floor(part * 6), `Unzipping the image: ${gbOf(done, total)}`);
    });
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
