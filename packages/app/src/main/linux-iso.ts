/**
 * Opens a Windows ISO on Linux without administrator rights. udisks, which the
 * desktop itself mounts drives with, lets the person at the computer attach a
 * disk image and mount it read-only. Nothing here touches the USB drive.
 */
import type { Runner } from "./plan-table";

/** Attach the ISO read-only and return where its files are. */
export function attachIsoWithUdisks(
  iso: string,
  run: Runner,
): { mountPoint: string; detach(): void } {
  const attached = run("udisksctl", ["loop-setup", "--read-only", "--file", iso]);
  const device = /\/dev\/loop\d+/.exec(attached)?.[0];
  if (!device) throw new Error(`The Windows ISO couldn't be opened: ${attached.trim()}`);
  const detach = () => {
    try {
      run("udisksctl", ["unmount", "--block-device", device]);
    } catch {
      // Not mounted, or the desktop has already closed it.
    }
    try {
      run("udisksctl", ["loop-delete", "--block-device", device]);
    } catch {
      // udisks removes the loop device itself once it is unmounted.
    }
  };
  try {
    run("udisksctl", ["mount", "--block-device", device]);
  } catch (error) {
    // Some desktops mount an image as soon as it is attached.
    if (!/AlreadyMounted/.test(String((error as { stderr?: unknown }).stderr ?? error))) {
      detach();
      throw error;
    }
  }
  const mountPoint = run("findmnt", ["--noheadings", "--output", "TARGET", device]).split("\n")[0];
  if (!mountPoint) {
    detach();
    throw new Error("The Windows ISO couldn't be opened: it did not mount.");
  }
  return { mountPoint, detach };
}
