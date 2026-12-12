/**
 * USB disks on Linux: list them for the drive picker, find one again by its
 * number, and power one off when a write has finished. The Windows versions are
 * in usb.ts and the Mac ones in mac-disks.ts.
 *
 * A disk's number is the kernel's disk sequence number (/sys/block/<name>/diskseq).
 * It is never reused while the system runs and changes when a stick is swapped
 * in the same port, so the number picked always names the stick that was picked.
 * Linux has no drive letters: `letters` stays empty and `label` is the stick's
 * first volume name. Everything here works without root.
 */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { OpResult, UsbDisk } from "@bootible/core";

/** One device in `lsblk --json --bytes` output, with the columns asked for. */
export interface LsblkDevice {
  name?: string;
  path?: string;
  size?: number | string | null;
  tran?: string | null;
  type?: string | null;
  model?: string | null;
  vendor?: string | null;
  label?: string | null;
  children?: LsblkDevice[];
}

/** The lsblk columns usbDisksFrom reads. */
export const LSBLK_COLUMNS = "NAME,PATH,SIZE,TRAN,TYPE,MODEL,VENDOR,LABEL";

/** Picker rows from lsblk's devices: whole disks on USB with a sequence number. */
export function usbDisksFrom(
  devices: readonly LsblkDevice[],
  diskseq: (name: string) => number | null,
): UsbDisk[] {
  const disks: UsbDisk[] = [];
  for (const d of devices) {
    if (d.type !== "disk" || d.tran !== "usb" || !d.name) continue;
    const number = diskseq(d.name);
    if (number === null) continue;
    const bytes = Number(d.size ?? 0);
    const name = [d.vendor, d.model]
      .map((s) => (s ?? "").trim())
      .filter(Boolean)
      .join(" ");
    disks.push({
      number,
      name: name || "USB disk",
      sizeGb: Math.round((bytes / 1024 ** 3) * 10) / 10,
      letters: "",
      label: d.children?.map((c) => (c.label ?? "").trim()).find(Boolean) ?? "",
    });
  }
  return disks;
}

/** The disk's sequence number, or null on a kernel too old to give one (before 5.15). */
export function readDiskseq(name: string, sys = "/sys/block"): number | null {
  try {
    const n = Number(readFileSync(join(sys, name, "diskseq"), "utf8").trim());
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** The whole disk with this sequence number, as its kernel name (sdb), or null if it's gone. */
export function diskNameBySeq(seq: number, sys = "/sys/block"): string | null {
  for (const name of readdirSync(sys)) {
    if (readDiskseq(name, sys) === seq) return name;
  }
  return null;
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { encoding: "utf8", timeout: 30_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${cmd} ${args.join(" ")}: ${stderr || error.message}`));
      else resolve(stdout);
    });
  });
}

/** The USB disks plugged in. THROWS when they can't be read: a failed scan must never look like "no drives". */
export async function listLinuxUsbDisks(
  lsblk: () => Promise<string> = () =>
    run("lsblk", ["--json", "--bytes", "--output", LSBLK_COLUMNS]),
  diskseq: (name: string) => number | null = (name) => readDiskseq(name),
): Promise<UsbDisk[]> {
  const parsed = JSON.parse(await lsblk()) as { blockdevices?: LsblkDevice[] };
  return usbDisksFrom(parsed.blockdevices ?? [], diskseq);
}

/** Unmount the stick's volumes and power it off, so it can be pulled out.
 *  udisks lets the person at the computer do this to a removable disk without a password. */
export async function ejectLinuxDisk(number: number): Promise<OpResult> {
  const name = diskNameBySeq(number);
  if (!name) return { ok: true };
  try {
    const parsed = JSON.parse(
      await run("lsblk", ["--json", "--output", "PATH,MOUNTPOINT", `/dev/${name}`]),
    ) as {
      blockdevices?: Array<{ path?: string; mountpoint?: string | null; children?: unknown[] }>;
    };
    const flat = (list: unknown[] = []): Array<{ path?: string; mountpoint?: string | null }> =>
      list.flatMap((d) => {
        const dev = d as { path?: string; mountpoint?: string | null; children?: unknown[] };
        return [dev, ...flat(dev.children)];
      });
    for (const dev of flat(parsed.blockdevices)) {
      if (dev.path && dev.mountpoint)
        await run("udisksctl", ["unmount", "--block-device", dev.path]);
    }
    await run("udisksctl", ["power-off", "--block-device", `/dev/${name}`]);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: {
        message:
          "The USB drive couldn't be ejected. Close any window showing it, then press Eject again.",
        detail: (error as Error).message,
      },
    };
  }
}
