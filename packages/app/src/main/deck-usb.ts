import { randomBytes } from "node:crypto";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type CancelWriteResult,
  DECK_IMAGE_INDEX,
  type DeckConfig,
  type DeckImage,
  type DeckProvisionUsbRequest,
  type DeckReimageUsbRequest,
  deckProvisionMediaPlan,
  deckReimageMediaPlan,
  type MediaPlan,
  resolveDeckImage,
  type UsbProgress,
  type WriteStartResult,
  windowsComputerName,
} from "@bootible/core";
import { app, type WebContents } from "electron";
import { lastBuild, rememberBuild } from "./build-state";
import { diskLabel } from "./disk-target";
import { registerWriteCancel, runElevatedWriter, sendProgress } from "./elevated-writer";
import { explain } from "./errors";
import { imageRefusal } from "./images";
import { jobs } from "./jobs";
import { findKept, keptPath, pruneDeckImages } from "./kept-downloads";
import { fullDiskAccessRefusal } from "./mac-access";
import { type StagedPlan, stageMediaPlan } from "./media-staging";
import { downloadsDir, prepareDeckUsbScript } from "./paths";
import {
  confirmTarget,
  formatUsbDrive,
  onLinux,
  onMac,
  psQuote,
  validDiskNumber,
  WRITER_QUIT_NOTE,
  wholeDisk,
} from "./usb";

// ── Steam Deck / SteamOS carrier (Path A: provision-only USB) ────────────────

/**
 * Path A — provision-only USB. Format the chosen stick to exFAT (label BOOTIBLE)
 * and copy the generated payload (provision.sh + config.json + README) onto it.
 * The user installs/keeps SteamOS themselves (Valve recovery, or an existing
 * install), then runs provision.sh from the stick. No image flash — far simpler
 * and lower risk than the full reimage path, and it works on an already-set-up
 * Deck too. Progress streams on the same `usb:progress` channel the writer uses.
 *
 * Returns once the write has STARTED (or been refused, with the reason); the
 * format and copy then run in the background and report on usb:progress.
 *
 * Cancel: honoured before the format and between files during the copy. The
 * format itself runs elevated and can't be stopped; a cancel asked for during it
 * takes effect as soon as it finishes.
 */
export async function writeDeckProvisionUsb(
  sender: WebContents,
  req: DeckProvisionUsbRequest,
): Promise<WriteStartResult> {
  // Before any writer: a profile from another computer can name a wallpaper that isn't here.
  const missing = imageRefusal({ wallpaperPath: req.config.wallpaperPath });
  if (missing) return { started: false, error: { message: missing } };
  if (onMac()) {
    const noAccess = fullDiskAccessRefusal();
    if (noAccess) return { started: false, error: noAccess };
  }
  if (onMac() || onLinux()) return writeDeckProvisionUsbOnMac(sender, req);
  const letter = (req.driveLetter.replace(/[:\\]/g, "")[0] ?? "").toUpperCase();
  if (!/^[A-Z]$/.test(letter)) {
    return { started: false, error: { message: "Choose a USB drive first." } };
  }

  let phase: "prepare" | "format" | "copy" = "prepare";
  let cancelled = false;
  let pct = 0;
  const emit = (event: Omit<UsbProgress, "writer">): void => {
    pct = event.pct;
    sendProgress(sender, { ...event, writer: "deck-provision" });
  };
  const stopNote = (): string =>
    phase === "prepare"
      ? "Stopping. Nothing on the USB drive has been changed yet."
      : phase === "format"
        ? "Stopping as soon as the format finishes. A format can't be stopped part-way."
        : "Stopping. The USB drive has been formatted, so it won't be usable until you write it again.";
  const cancel = async (): Promise<CancelWriteResult> => {
    if (job.ended) return { ok: false, message: "Nothing is being written." };
    cancelled = true;
    const message = stopNote();
    emit({ pct, status: "cancelling", message });
    return { ok: true, message };
  };

  const begun = jobs.begin({
    kind: "deck-provision",
    label: "Writing the Steam Deck USB drive",
    cancel,
    quitNote:
      "Quitting stops it before the next step. If the drive has already been formatted, it won't be usable until you write it again.",
    notify: true,
  });
  if (!begun.ok) return { started: false, error: { message: begun.reason } };
  const job = begun.job;
  const refuse = (error: WriteStartResult["error"]): WriteStartResult => {
    job.end("failed", error?.message);
    return { started: false, error };
  };

  const target = await confirmTarget({ letter }, req.expect);
  if (!target.ok) return refuse(target.error);
  job.relabel(`Writing the Steam Deck USB drive (${diskLabel(target.disk)})`);

  // Generate the payload up front so a config error never touches the stick.
  let plan: MediaPlan;
  try {
    // A build token so the Deck's end-of-provision beacon is recognised as "mine"
    // on the desktop's Watch screen (the device reports back when provision.sh ends).
    rememberDeckBuild(req.config);
    plan = deckProvisionMediaPlan({ ...req.config, buildId: lastBuild.id });
  } catch (error) {
    return refuse({
      message:
        "Couldn't build your setup files, so nothing was written. Check your Deck settings and try again.",
      detail: (error as Error).message,
    });
  }

  registerWriteCancel(job, cancel);
  const finish = (
    outcome: "done" | "failed" | "cancelled",
    event: Omit<UsbProgress, "writer">,
  ): void => {
    emit(event);
    job.end(outcome, event.message);
  };
  const stopped = (message: string): void =>
    finish("cancelled", { pct, status: "cancelled", message });

  void (async () => {
    if (cancelled) return stopped("Cancelled. The USB drive was not changed.");
    phase = "format";
    job.progress(20);
    emit({
      pct: 20,
      status: "running",
      message: "Formatting the USB drive. Windows will ask for permission: choose Yes.",
    });
    const formatted = await formatUsbDrive(letter, plan.partition);
    if (!formatted.ok) {
      if (cancelled) {
        return stopped(
          "Cancelled. The format didn't finish, so check the drive before you use it.",
        );
      }
      return finish("failed", {
        pct: 20,
        status: "error",
        ...(formatted.error ?? explain("format", "")),
      });
    }
    phase = "copy";
    const unfinished =
      "Cancelled. The USB drive was formatted but your setup was not copied to it, so write it again before you use it.";
    if (cancelled) return stopped(unfinished);

    job.progress(70);
    emit({ pct: 70, status: "running", message: "Copying your setup onto the USB drive" });
    try {
      const root = `${letter}:\\`;
      const { files } = plan;
      for (const [i, file] of files.entries()) {
        if (cancelled) return stopped(unfinished);
        const dest = join(root, file.path);
        await mkdir(dirname(dest), { recursive: true });
        // Plain UTF-8, no BOM: provision.sh is a bash script run on SteamOS, so a
        // BOM would break the shebang. buildDeckBundle emits LF line endings.
        // The wallpaper image is copied as it is.
        if (file.copyFrom) await copyFile(file.copyFrom, dest);
        else await writeFile(dest, file.content, "utf8");
        job.progress(70 + Math.round(((i + 1) / files.length) * 29));
      }
    } catch (error) {
      return finish("failed", { pct: 70, status: "error", ...explain("deck-write", error) });
    }
    job.progress(100);
    finish("done", { pct: 100, status: "done", message: "Done. The USB drive is ready." });
  })().catch((error: unknown) => {
    // Nothing above should throw, but a job must never be left running.
    if (!job.ended) finish("failed", { pct, status: "error", ...explain("deck-write", error) });
  });

  return { started: true };
}

/** A build token so the Deck's end-of-provision beacon is recognised as "mine"
 *  on the Watch screen, plus what Verify needs to reach that Deck afterwards. */
function rememberDeckBuild(config: Partial<DeckConfig>): void {
  rememberBuild({
    id: randomBytes(6).toString("hex"),
    username: "deck", // SteamOS' default account
    identity: "",
    hostname: windowsComputerName(config.hostname),
    os: "linux",
    staticIp: config.staticIp?.ip,
  });
}

/**
 * Path A on a Mac. A Mac picks whole disks, not mounted volumes, and a stick
 * macOS partitioned has its EFI partition first, so formatting "the chosen
 * drive" in place has no safe meaning here. The stick is erased instead and
 * given a new table holding only BOOTIBLE, written by the macOS writer behind
 * one password prompt, like the reimage.
 */
async function writeDeckProvisionUsbOnMac(
  sender: WebContents,
  req: DeckProvisionUsbRequest,
): Promise<WriteStartResult> {
  const missing = imageRefusal({ wallpaperPath: req.config.wallpaperPath });
  if (missing) return { started: false, error: { message: missing } };
  if (onMac()) {
    const noAccess = fullDiskAccessRefusal();
    if (noAccess) return { started: false, error: noAccess };
  }
  const diskNumber = validDiskNumber(req.diskNumber);
  if (diskNumber === null) {
    return { started: false, error: { message: "Choose a USB drive first." } };
  }
  let cancel: () => Promise<unknown> = async () => {};
  const begun = jobs.begin({
    kind: "deck-provision",
    label: "Writing the Steam Deck USB drive",
    cancel: () => cancel(),
    quitNote: WRITER_QUIT_NOTE,
    notify: true,
  });
  if (!begun.ok) return { started: false, error: { message: begun.reason } };
  const job = begun.job;
  const refuse = (error: WriteStartResult["error"]): WriteStartResult => {
    job.end("failed", error?.message);
    return { started: false, error };
  };

  const target = await confirmTarget({ number: diskNumber }, req.expect);
  if (!target.ok) return refuse(target.error);
  const whole = wholeDisk(diskNumber);
  if (!whole)
    return refuse({ message: "The USB drive was unplugged. Plug it back in and choose it again." });
  const label = `Writing the Steam Deck USB drive (${diskLabel(target.disk)})`;
  job.relabel(label);

  let plan: MediaPlan;
  try {
    rememberDeckBuild(req.config);
    plan = {
      ...deckProvisionMediaPlan({ ...req.config, buildId: lastBuild.id }),
      table: "new-gpt",
    };
  } catch (error) {
    return refuse({
      message:
        "Couldn't build your setup files, so nothing was written. Check your Deck settings and try again.",
      detail: (error as Error).message,
    });
  }

  try {
    const run = await runElevatedWriter({
      sender,
      writer: "deck-provision",
      context: "deck-write",
      eraseFromPct: 47,
      mac: { ...whole, plan },
      unix: onLinux() ? "linux" : "mac",
      job,
      kind: "deck-provision",
      label,
      disk: { number: target.disk.number, name: target.disk.name, sizeGb: target.disk.sizeGb },
      cleanup: [],
    });
    cancel = run.cancel;
    registerWriteCancel(job, run.cancel);
  } catch (error) {
    return refuse(explain("deck-write", error));
  }
  return { started: true };
}

/** Stage the Deck reimage stick's media plan for the writer: the payload in a
 *  temp folder (plain UTF-8/LF, so provision.sh stays bash-safe) and the layout beside it. */
function stageDeckBundle(plan: MediaPlan): StagedPlan {
  return stageMediaPlan(plan, join(app.getPath("temp"), "bootible-deck-bundle"));
}

/** Resolve the newest SteamOS recovery .img.zip from the open CDN index. */
export async function resolveDeckImageUrl(): Promise<DeckImage | null> {
  try {
    const res = await fetch(DECK_IMAGE_INDEX);
    if (!res.ok) return null;
    return resolveDeckImage(await res.text());
  } catch {
    return null;
  }
}

/**
 * Path B — full reimage. Resolve the newest recovery image, then run
 * prepare-deck-usb.ps1 elevated (one UAC, hidden): it downloads the .img.zip,
 * unzips it natively, raw-flashes the disk, appends the exFAT BOOTIBLE payload
 * partition and copies the staged bundle. Watched to the end by
 * runElevatedWriter; progress streams on usb:progress.
 */
export async function writeDeckReimageUsb(
  sender: WebContents,
  req: DeckReimageUsbRequest,
): Promise<WriteStartResult> {
  const missing = imageRefusal({ wallpaperPath: req.config.wallpaperPath });
  if (missing) return { started: false, error: { message: missing } };
  const diskNumber = validDiskNumber(req.diskNumber);
  if (diskNumber === null) {
    return { started: false, error: { message: "Choose a USB drive first." } };
  }
  let cancel: () => Promise<unknown> = async () => {};
  const begun = jobs.begin({
    kind: "deck-reimage",
    label: "Writing the SteamOS USB drive",
    cancel: () => cancel(),
    quitNote: WRITER_QUIT_NOTE,
    notify: true,
  });
  if (!begun.ok) return { started: false, error: { message: begun.reason } };
  const job = begun.job;
  const refuse = (error: WriteStartResult["error"]): WriteStartResult => {
    job.end("failed", error?.message);
    return { started: false, error };
  };

  const target = await confirmTarget({ number: diskNumber }, req.expect);
  if (!target.ok) return refuse(target.error);
  const whole = wholeDisk(diskNumber);
  if (!whole)
    return refuse({ message: "The USB drive was unplugged. Plug it back in and choose it again." });
  const label = `Writing the SteamOS USB drive (${diskLabel(target.disk)})`;
  job.relabel(label);

  sendProgress(sender, {
    pct: 0,
    status: "running",
    message: "Finding the latest SteamOS image",
    writer: "deck-reimage",
  });
  const img = await resolveDeckImageUrl();
  if (!img) {
    return refuse({
      message:
        "Couldn't find the SteamOS image, so nothing was written. Check your internet connection, then press Write again.",
    });
  }

  let plan: MediaPlan;
  let staging: StagedPlan | null = null;
  try {
    // Same build token as Path A — the reimaged Deck's beacon is matched as "mine".
    rememberDeckBuild(req.config);
    plan = deckReimageMediaPlan({ ...req.config, buildId: lastBuild.id });
    // The Mac and Linux writers take the plan itself; the Windows script reads it from files.
    if (!onMac() && !onLinux()) staging = stageDeckBundle(plan);
  } catch (error) {
    return refuse({
      message:
        "Couldn't build your setup files, so nothing was written. Check your Deck settings and try again.",
      detail: (error as Error).message,
    });
  }

  // Values are baked in (PowerShell-quoted) and run by a generated runner, exactly
  // like the Windows writer (see writer-monitor.ts buildRunnerScript).
  // This image kept from an earlier write is used again. Otherwise the writer
  // downloads it straight to where it is kept, and the older one goes.
  const ref = { kind: "steamos-image", name: img.name } as const;
  const kept = await findKept(downloadsDir(), ref);
  let keepAt = keptPath(downloadsDir(), ref);
  if (!kept && keepAt) {
    try {
      await mkdir(dirname(keepAt), { recursive: true });
      await pruneDeckImages(keepAt);
    } catch {
      // No folder to keep it in: the writer downloads to a temporary folder.
      keepAt = null;
    }
  }
  const writes = staging
    ? {
        call: [
          psQuote(prepareDeckUsbScript),
          kept
            ? `-ImagePath ${psQuote(kept.path)}`
            : `-ImageUrl ${psQuote(img.url)}${keepAt ? ` -ImageSavePath ${psQuote(keepAt)}` : ""}`,
          `-DiskNumber ${diskNumber}`,
          `-BundleDir ${psQuote(staging.dir)}`,
          `-PlanFile ${psQuote(staging.planFile)}`,
          "-Force",
          "-Confirm:$false",
        ].join(" "),
      }
    : {
        mac: {
          ...whole,
          plan,
          image: kept ? { path: kept.path } : { url: img.url, ...(keepAt ? { keepAt } : {}) },
        },
        unix: onLinux() ? ("linux" as const) : ("mac" as const),
      };

  try {
    const run = await runElevatedWriter({
      sender,
      writer: "deck-reimage",
      context: "deck-write",
      // prepare-deck-usb.ps1 reports 47 as it starts clearing the disk; so does the Mac writer.
      eraseFromPct: 47,
      ...writes,
      job,
      kind: "deck-reimage",
      label,
      disk: { number: target.disk.number, name: target.disk.name, sizeGb: target.disk.sizeGb },
      cleanup: staging ? [staging.dir, staging.planFile] : [],
    });
    cancel = run.cancel;
    registerWriteCancel(job, run.cancel);
  } catch (error) {
    return refuse(explain("deck-write", error));
  }
  return { started: true };
}
