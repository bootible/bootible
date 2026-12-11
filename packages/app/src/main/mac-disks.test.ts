import { describe, expect, it } from "vitest";
import { type DiskutilJson, listMacUsbDisks, usbDiskFrom } from "./mac-disks";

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
