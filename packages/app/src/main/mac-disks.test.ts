import { describe, expect, it } from "vitest";
import {
  attachIso,
  type DiskutilJson,
  detachDisk,
  listMacUsbDisks,
  slowDisksIn,
  usbDiskFrom,
} from "./mac-disks";

const GiB = 1024 ** 3;

/** ioreg's tree for two sticks on a dock, cut down from a real Mac. */
const usbTree = (first: number, second: number) => `
+-o USB3.0 Hub@01200000  <class IOUSBHostDevice, id 0x10002fd03, registered>
  |   "Device Speed" = 3
  +-o AppleUSB30Hub@01200000  <class AppleUSB30Hub, id 0x10002fd09, registered>
  | +-o AppleUSB30HubPort@01210000  <class AppleUSB30HubPort, id 0x10002fd11, registered>
  | | +-o Flash Drive@01210000  <class IOUSBHostDevice, id 0x10002fd2a, registered>
  | |   |   "Device Speed" = ${first}
  | |   +-o AppleUSBHostCompositeDevice  <class AppleUSBHostCompositeDevice, id 0x10002fd2f>
  | |   +-o IOUSBHostInterface@0  <class IOUSBHostInterface, id 0x10002fd32, registered>
  | |   |               +-o TESLA DRIVE Media  <class IOMedia, id 0x10002fd67, registered>
  | |   |                 |   "BSD Name" = "disk8"
  | |   |                 +-o IOGUIDPartitionScheme  <class IOGUIDPartitionScheme, id 0x10002fd6a>
  | |   |                   +-o BOOTIBLE@1  <class IOMedia, id 0x10002fd6e, registered>
  | |   |                     |   "BSD Name" = "disk8s1"
  | +-o AppleUSB30HubPort@01240000  <class AppleUSB30HubPort, id 0x10002fd1a, registered>
  |   +-o Flash Drive@01240000  <class IOUSBHostDevice, id 0x10002fd30, registered>
  |     |   "Device Speed" = ${second}
  |     +-o IOUSBHostInterface@0  <class IOUSBHostInterface, id 0x10002fd3a, registered>
  |     |               +-o TESLA DRIVE Media  <class IOMedia, id 0x10002fd71, registered>
  |     |                 |   "BSD Name" = "disk9"
`;

describe("slowDisksIn", () => {
  it("finds a disk connected below USB 2's speed, whatever hub it is on", () => {
    expect([...slowDisksIn(usbTree(3, 1))]).toEqual(["disk9"]);
    expect([...slowDisksIn(usbTree(0, 3))]).toEqual(["disk8"]);
  });

  it("says nothing about USB 2, USB 3 or a tree it can't read", () => {
    expect(slowDisksIn(usbTree(2, 3)).size).toBe(0);
    expect(slowDisksIn("").size).toBe(0);
    expect(slowDisksIn('  |   "BSD Name" = "disk8"').size).toBe(0);
  });
});

describe("usbDiskFrom", () => {
  it("names a USB stick by its media name, size and first volume", () => {
    expect(
      usbDiskFrom(
        { DeviceIdentifier: "disk4", Partitions: [{}, { VolumeName: "BOOTIBLE" }] },
        { MediaName: "SanDisk Ultra Media", TotalSize: 32 * GiB, BusProtocol: "USB" },
      ),
    ).toEqual({ number: 4, name: "SanDisk Ultra", sizeGb: 32, letters: "", label: "BOOTIBLE" });
  });

  it("leaves out disks that are not on USB, and partitions", () => {
    expect(
      usbDiskFrom({ DeviceIdentifier: "disk5" }, { TotalSize: GiB, BusProtocol: "Secure Digital" }),
    ).toBeNull();
    expect(
      usbDiskFrom({ DeviceIdentifier: "disk4s1" }, { TotalSize: GiB, BusProtocol: "USB" }),
    ).toBeNull();
  });
});

describe("listMacUsbDisks", () => {
  it("asks diskutil for external physical disks, then each disk's details", async () => {
    const asked: string[][] = [];
    const diskutil: DiskutilJson = async (args) => {
      asked.push(args);
      if (args[0] === "list") {
        return {
          AllDisksAndPartitions: [
            { DeviceIdentifier: "disk4", Partitions: [] },
            { DeviceIdentifier: "disk6" },
          ],
        };
      }
      return args[1] === "/dev/disk4"
        ? { MediaName: "Kingston DataTraveler", TotalSize: 64 * GiB, BusProtocol: "USB" }
        : { MediaName: "Card reader", TotalSize: 0, BusProtocol: "Secure Digital" };
    };
    const disks = await listMacUsbDisks(diskutil, async () => "");
    expect(asked[0]).toEqual(["list", "external", "physical"]);
    expect(disks).toEqual([
      { number: 4, name: "Kingston DataTraveler", sizeGb: 64, letters: "", label: "" },
    ]);
  });

  const oneStick: DiskutilJson = async (args) =>
    args[0] === "list"
      ? { AllDisksAndPartitions: [{ DeviceIdentifier: "disk8" }] }
      : { MediaName: "Flash Drive", TotalSize: 128 * GiB, BusProtocol: "USB" };

  it("marks a disk that connected too slowly", async () => {
    expect(await listMacUsbDisks(oneStick, async () => usbTree(1, 3))).toMatchObject([
      { number: 8, slow: true },
    ]);
  });

  it("still lists the disks when their speed can't be read", async () => {
    const disks = await listMacUsbDisks(oneStick, async () => {
      throw new Error("ioreg: not available");
    });
    expect(disks).toHaveLength(1);
    expect(disks[0]).not.toHaveProperty("slow");
  });

  it("passes on a failed read instead of reporting no drives", async () => {
    const failing: DiskutilJson = async () => {
      throw new Error("diskutil: not available");
    };
    await expect(listMacUsbDisks(failing, async () => "")).rejects.toThrow(/not available/);
  });
});

describe("attachIso and detachDisk", () => {
  it("attaches read-only, out of Finder, at the mount point given, and returns the disk", () => {
    const calls: string[][] = [];
    const device = attachIso("/keep/win.iso", "/tmp/iso", (cmd, args) => {
      calls.push([cmd, ...args]);
      return "/dev/disk7          \t/tmp/iso\n";
    });
    expect(device).toBe("/dev/disk7");
    expect(calls[0]).toEqual([
      "hdiutil",
      "attach",
      "-nobrowse",
      "-readonly",
      "-noverify",
      "-noautofsck",
      "-mountpoint",
      "/tmp/iso",
      "/keep/win.iso",
    ]);
  });

  it("detaches again when macOS says the image is busy, then gives up", () => {
    let tries = 0;
    const busy = () => {
      tries++;
      throw Object.assign(new Error("Command failed"), {
        stderr: 'hdiutil: couldn\'t eject "disk7" - Resource busy',
      });
    };
    expect(() => detachDisk("/dev/disk7", busy, () => {})).toThrow("Command failed");
    expect(tries).toBe(5);

    tries = 0;
    detachDisk(
      "/dev/disk7",
      () => {
        if (++tries < 3) busy();
        return "";
      },
      () => {},
    );
    expect(tries).toBe(3);
  });

  it("does not retry other failures", () => {
    let tries = 0;
    const fail = () => {
      tries++;
      throw new Error("no such disk");
    };
    expect(() => detachDisk("/dev/disk7", fail, () => {})).toThrow("no such disk");
    expect(tries).toBe(1);
  });
});
