import { describe, expect, it } from "vitest";
import {
  attachIso,
  type DiskutilJson,
  detachDisk,
  listMacUsbDisks,
  usbDiskFrom,
} from "./mac-disks";

const GiB = 1024 ** 3;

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
    const disks = await listMacUsbDisks(diskutil);
    expect(asked[0]).toEqual(["list", "external", "physical"]);
    expect(disks).toEqual([
      { number: 4, name: "Kingston DataTraveler", sizeGb: 64, letters: "", label: "" },
    ]);
  });

  it("passes on a failed read instead of reporting no drives", async () => {
    const failing: DiskutilJson = async () => {
      throw new Error("diskutil: not available");
    };
    await expect(listMacUsbDisks(failing)).rejects.toThrow(/not available/);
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
