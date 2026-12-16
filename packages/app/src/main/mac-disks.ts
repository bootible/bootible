/**
 * USB disks on macOS: list them for the drive picker and eject one when a write
 * has finished. The Windows versions are in usb.ts.
 *
 * diskutil answers in property lists; plutil turns them into JSON. A disk is the
 * whole disk (/dev/diskN), so `number` is N, the same field the Windows picker
 * fills with the disk number. Macs have no drive letters: `letters` stays empty
 * and `label` is the stick's first volume name.
 */
import { execFile } from "node:child_process";
import type { OpResult, UsbDisk } from "@bootible/core";
import { driveLabel } from "./disk-target";
import type { Runner } from "./plan-table";

/** Runs diskutil with these arguments and returns its plist output as JSON. */
export type DiskutilJson = (args: string[]) => Promise<unknown>;

function run(cmd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      cmd,
      args,
      { encoding: "utf8", timeout: 30_000 },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`${cmd} ${args.join(" ")}: ${stderr || error.message}`));
        else resolve(stdout);
      },
    );
    if (input !== undefined) child.stdin?.end(input);
  });
}

export const diskutilJson: DiskutilJson = async (args) => {
  const plist = await run("diskutil", [...args.slice(0, 1), "-plist", ...args.slice(1)]);
  return JSON.parse(await run("plutil", ["-convert", "json", "-o", "-", "-"], plist));
};

interface ListedDisk {
  DeviceIdentifier?: string;
  Partitions?: Array<{ VolumeName?: string }>;
}

interface DiskInfo {
  MediaName?: string;
  IORegistryEntryName?: string;
  TotalSize?: number;
  Size?: number;
  BusProtocol?: string;
}

/** One picker row from `diskutil list` and `diskutil info` of a whole disk. Null if it isn't a USB disk. */
export function usbDiskFrom(listed: ListedDisk, info: DiskInfo): UsbDisk | null {
  const number = Number(/^disk(\d+)$/.exec(listed.DeviceIdentifier ?? "")?.[1]);
  if (!Number.isInteger(number) || info.BusProtocol !== "USB") return null;
  const size = info.TotalSize ?? info.Size ?? 0;
  const name = (info.MediaName || info.IORegistryEntryName || "USB disk")
    .replace(/ Media$/, "")
    .trim();
  return {
    number,
    name,
    sizeGb: Math.round((size / 1024 ** 3) * 10) / 10,
    letters: "",
    label: driveLabel(listed.Partitions?.map((p) => p.VolumeName) ?? []),
  };
}

/** The USB devices and everything under each, as ioreg's indented tree. */
const usbTree = (): Promise<string> => run("ioreg", ["-r", "-c", "IOUSBHostDevice", "-l", "-w0"]);

/**
 * The disks (disk8) connected at 12 Mbps or less, from ioreg's tree. "Device
 * Speed" is 0 for low speed, 1 for full speed, 2 for USB 2 and more for USB 3.
 * A disk's speed is that of the closest device above it, not of the hub.
 */
export function slowDisksIn(tree: string): Set<string> {
  const slow = new Set<string>();
  let path: Array<{ column: number; speed?: number }> = [];
  for (const line of tree.split("\n")) {
    const column = line.indexOf("+-o ");
    if (column >= 0) {
      path = path.filter((n) => n.column < column);
      // Until it names its own, a node has the speed of what it hangs from.
      path.push({ column, speed: path.at(-1)?.speed });
      continue;
    }
    const speed = /"Device Speed" = (\d+)/.exec(line)?.[1];
    const node = path.at(-1);
    if (speed !== undefined && node) node.speed = Number(speed);
    const disk = /"BSD Name" = "(disk\d+)"/.exec(line)?.[1];
    if (disk && node?.speed !== undefined && node.speed < 2) slow.add(disk);
  }
  return slow;
}

/** The USB disks plugged in. THROWS when they can't be read: a failed scan must never look like "no drives". */
export async function listMacUsbDisks(
  diskutil: DiskutilJson = diskutilJson,
  tree: () => Promise<string> = usbTree,
): Promise<UsbDisk[]> {
  const list = (await diskutil(["list", "external", "physical"])) as {
    AllDisksAndPartitions?: ListedDisk[];
  };
  // The speed is only a warning: not being able to read it changes nothing else.
  const slow = slowDisksIn(await tree().catch(() => ""));
  const disks: UsbDisk[] = [];
  for (const listed of list.AllDisksAndPartitions ?? []) {
    if (!listed.DeviceIdentifier) continue;
    const info = (await diskutil(["info", `/dev/${listed.DeviceIdentifier}`])) as DiskInfo;
    const disk = usbDiskFrom(listed, info);
    if (disk) disks.push(slow.has(listed.DeviceIdentifier) ? { ...disk, slow: true } : disk);
  }
  return disks;
}

/** Eject a whole disk, so the stick can be pulled out. */
export async function ejectMacDisk(number: number): Promise<OpResult> {
  try {
    await run("diskutil", ["eject", `/dev/disk${number}`]);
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

/** Attach a disk image (a Windows ISO) read-only at `mountPoint`, without showing
 *  it in Finder, and return its disk (/dev/diskN) for detachDisk. */
export function attachIso(iso: string, mountPoint: string, runner: Runner): string {
  const out = runner("hdiutil", [
    "attach",
    "-nobrowse",
    "-readonly",
    "-noverify",
    "-noautofsck",
    "-mountpoint",
    mountPoint,
    iso,
  ]);
  const device = /\/dev\/disk\d+/.exec(out)?.[0];
  if (!device) throw new Error(`macOS didn't say which disk it attached ${iso} as.`);
  return device;
}

/** Detach a disk image. macOS can hold a volume it has just mounted for a moment
 *  (Spotlight, say), so a "Resource busy" is tried again before it counts. */
export function detachDisk(
  device: string,
  runner: Runner,
  wait: (ms: number) => void = (ms) =>
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
): void {
  for (let attempt = 1; ; attempt++) {
    try {
      runner("hdiutil", ["detach", device, "-force"]);
      return;
    } catch (error) {
      const said = `${(error as Error).message} ${(error as { stderr?: string }).stderr ?? ""}`;
      if (attempt >= 5 || !/Resource busy/.test(said)) throw error;
      wait(2000);
    }
  }
}
