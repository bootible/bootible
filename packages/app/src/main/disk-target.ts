/**
 * The last check before a drive is erased: is the disk at this number (or drive
 * letter) still the one the user looked at when they ticked the confirmation?
 * Sticks get swapped and Windows reuses disk numbers, so main re-reads the USB
 * disks and refuses unless the target is present and matches. Pure, no Electron.
 */
import { type DiskIdentity, MEDIA_LABEL, type UsbDisk, type UserError } from "@bootible/core";
import { psQuote } from "./writer-monitor";

export type TargetCheck = { ok: true; disk: UsbDisk } | { ok: false; error: UserError };

const GONE: UserError = {
  message:
    "That USB drive is no longer connected. Plug it back in, press Refresh and choose it again.",
};
const CHANGED: UserError = {
  message:
    "The USB drive in that slot is not the one you chose. Nothing was written. Press Refresh and choose the drive again.",
};

/** What to call a disk, from its volumes' names: BOOTIBLE when bootible wrote it
 *  (a SteamOS stick starts with volumes named esp and efi), else the first name. */
export function driveLabel(names: ReadonlyArray<string | null | undefined>): string {
  const named = names.map((n) => (n ?? "").trim()).filter(Boolean);
  return named.find((n) => n === MEDIA_LABEL) ?? named[0] ?? "";
}

/** The drive letters a disk carries, upper-cased: "E: F:" → ["E", "F"]. */
export function lettersOf(disk: Pick<UsbDisk, "letters">): string[] {
  return (disk.letters.match(/[A-Za-z](?=:)/g) ?? []).map((l) => l.toUpperCase());
}

export function checkTarget(
  disks: UsbDisk[],
  by: { number: number } | { letter: string },
  expect?: DiskIdentity,
): TargetCheck {
  const disk =
    "number" in by
      ? disks.find((d) => d.number === by.number)
      : disks.find((d) => lettersOf(d).includes(by.letter.toUpperCase()));
  if (!disk) return { ok: false, error: GONE };
  if (expect && (expect.name !== disk.name || expect.sizeGb !== disk.sizeGb)) {
    return {
      ok: false,
      error: {
        ...CHANGED,
        detail: `Expected ${expect.name} (${expect.sizeGb} GB); found ${disk.name} (${disk.sizeGb} GB).`,
      },
    };
  }
  // Two sticks of one model and size differ only here.
  if (expect?.id && expect.id !== disk.id) {
    return {
      ok: false,
      error: {
        ...CHANGED,
        detail: `Another ${disk.name} (${disk.sizeGb} GB) is in that slot.`,
      },
    };
  }
  return { ok: true, disk };
}

/** The Windows writer argument that names the one drive it may erase. The
 *  writer compares it with the disk at that number just before the erase. */
export function expectDiskArg(disk: Pick<UsbDisk, "id">): string[] {
  return disk.id ? [`-ExpectDiskId ${psQuote(disk.id)}`] : [];
}

/** "SanDisk Ultra 32 GB" — how a drive is named in job labels and dialogs. */
export function diskLabel(disk: Pick<UsbDisk, "name" | "sizeGb">): string {
  return `${disk.name} ${disk.sizeGb} GB`;
}
