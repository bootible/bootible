/**
 * Opens a Windows ISO on Linux without administrator rights. udisks, which the
 * desktop itself mounts drives with, lets the person at the computer attach a
 * disk image and mount it read-only. Nothing here touches the USB drive.
 *
 * Cinnamon and GNOME mount a disk image by themselves once the person's own
 * session has attached it. If bootible mounts it first, the desktop's try fails
 * and the desktop says "Unable to mount CCCOMA_X64FRE…", though nothing is
 * wrong. So the desktop goes first, and bootible mounts the image only when the
 * desktop leaves it alone.
 */
import { setTimeout as sleep } from "node:timers/promises";
import type { Runner } from "./plan-table";

/** How long the desktop gets to mount the image, and how often to look. */
const DESKTOP_MS = 15_000;
const LOOK_MS = 250;

/** Attach the ISO read-only and return where its files are. `wait` throws when
 *  the person has cancelled. */
export async function attachIsoWithUdisks(
  iso: string,
  run: Runner,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<{ mountPoint: string; detach(): void }> {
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
  const mountedAt = (): string => {
    try {
      return run("findmnt", ["--noheadings", "--output", "TARGET", device]).split("\n")[0] ?? "";
    } catch {
      // findmnt fails when it finds nothing.
      return "";
    }
  };
  try {
    let mountPoint = mountedAt();
    for (let waited = 0; !mountPoint && waited < DESKTOP_MS; waited += LOOK_MS) {
      await wait(LOOK_MS);
      mountPoint = mountedAt();
    }
    if (!mountPoint) {
      try {
        run("udisksctl", ["mount", "--block-device", device]);
      } catch (error) {
        // The desktop can still have mounted it in between.
        if (!/AlreadyMounted/.test(String((error as { stderr?: unknown }).stderr ?? error))) {
          throw error;
        }
      }
      mountPoint = mountedAt();
    }
    if (!mountPoint) throw new Error("The Windows ISO couldn't be opened: it did not mount.");
    return { mountPoint, detach };
  } catch (error) {
    detach();
    throw error;
  }
}
