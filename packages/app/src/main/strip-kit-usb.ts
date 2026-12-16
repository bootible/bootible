/**
 * The factory-image kit on a USB drive, from a Mac or Linux. Those pick whole
 * disks, not drive letters, so the drive is erased and given the kit by the same
 * writer as the Steam Deck's setup-only stick, behind one password prompt.
 * Windows copies the kit onto the drive in place (strip-kit.ts).
 */
import {
  type MediaPlan,
  type StripKitUsbRequest,
  stripKitMediaPlan,
  type WriteStartResult,
} from "@bootible/core";
import type { WebContents } from "electron";
import { diskLabel } from "./disk-target";
import { registerWriteCancel, runElevatedWriter } from "./elevated-writer";
import { explain } from "./errors";
import { imageRefusal } from "./images";
import { jobs } from "./jobs";
import { buildStripKit } from "./strip-kit";
import { confirmTarget, onLinux, validDiskNumber, WRITER_QUIT_NOTE, wholeDisk } from "./usb";

export async function writeStripKitUsb(
  sender: WebContents,
  req: StripKitUsbRequest,
): Promise<WriteStartResult> {
  const missing = imageRefusal(req);
  if (missing) return { started: false, error: { message: missing } };
  const diskNumber = validDiskNumber(req.diskNumber);
  if (diskNumber === null) {
    return { started: false, error: { message: "Choose a USB drive first." } };
  }
  let cancel: () => Promise<unknown> = async () => {};
  const begun = jobs.begin({
    kind: "usb-write",
    label: "Writing the setup kit USB drive",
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
  if (!whole) {
    return refuse({ message: "The USB drive was unplugged. Plug it back in and choose it again." });
  }
  const label = `Writing the setup kit USB drive (${diskLabel(target.disk)})`;
  job.relabel(label);

  let plan: MediaPlan;
  try {
    plan = stripKitMediaPlan(buildStripKit(req));
  } catch (error) {
    return refuse({
      message:
        "Couldn't build your setup files, so nothing was written. Check your settings and try again.",
      detail: (error as Error).message,
    });
  }

  try {
    const run = await runElevatedWriter({
      sender,
      writer: "strip-kit",
      context: "usb-write",
      eraseFromPct: 47,
      mac: { ...whole, plan },
      unix: onLinux() ? "linux" : "mac",
      job,
      kind: "usb-write",
      label,
      disk: { number: target.disk.number, name: target.disk.name, sizeGb: target.disk.sizeGb },
      cleanup: [],
    });
    cancel = run.cancel;
    registerWriteCancel(job, run.cancel);
  } catch (error) {
    return refuse(explain("usb-write", error));
  }
  return { started: true };
}
