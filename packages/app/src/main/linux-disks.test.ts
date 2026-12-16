import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  diskNameBySeq,
  isSlowUsb,
  listLinuxUsbDisks,
  readDiskseq,
  usbDisksFrom,
} from "./linux-disks";

// Shaped like `lsblk --json --bytes --output NAME,PATH,SIZE,TRAN,TYPE,MODEL,VENDOR,LABEL`.
const LSBLK = {
  blockdevices: [
    {
      name: "nvme0n1",
      path: "/dev/nvme0n1",
      size: 512110190592,
      tran: "nvme",
      type: "disk",
      model: "Internal SSD",
      vendor: null,
      label: null,
      children: [{ name: "nvme0n1p1", label: "esp" }],
    },
    {
      name: "sdb",
      path: "/dev/sdb",
      size: 128035676160,
      tran: "usb",
      type: "disk",
      model: "Ultra Fit       ",
      vendor: "SanDisk ",
      label: null,
      children: [
        { name: "sdb1", label: null },
        { name: "sdb2", label: "BOOTIBLE" },
      ],
    },
    { name: "sr0", path: "/dev/sr0", size: 1073741312, tran: "usb", type: "rom" },
    { name: "loop0", path: "/dev/loop0", size: 1048576, tran: null, type: "loop" },
  ],
};

describe("usbDisksFrom", () => {
  it("lists only whole USB disks, numbered by their sequence number", () => {
    const disks = usbDisksFrom(LSBLK.blockdevices, (name) => (name === "sdb" ? 14 : 3));
    expect(disks).toEqual([
      { number: 14, name: "SanDisk Ultra Fit", sizeGb: 119.2, letters: "", label: "BOOTIBLE" },
    ]);
  });

  it("leaves out a disk with no sequence number rather than giving it a made-up one", () => {
    expect(usbDisksFrom(LSBLK.blockdevices, () => null)).toEqual([]);
  });

  it("names a disk with no vendor or model plainly", () => {
    const disks = usbDisksFrom(
      [{ name: "sdc", type: "disk", tran: "usb", size: "8004304896" }],
      () => 9,
    );
    expect(disks[0]).toMatchObject({ number: 9, name: "USB disk", sizeGb: 7.5, label: "" });
  });
});

describe("listLinuxUsbDisks", () => {
  it("throws when lsblk can't be read, so a failed scan never looks like no drives", async () => {
    await expect(
      listLinuxUsbDisks(
        () => Promise.reject(new Error("lsblk: not found")),
        () => 1,
      ),
    ).rejects.toThrow("lsblk");
  });

  it("reads lsblk's JSON", async () => {
    const disks = await listLinuxUsbDisks(
      async () => JSON.stringify(LSBLK),
      () => 21,
    );
    expect(disks.map((d) => d.number)).toEqual([21]);
  });
});

describe("a disk connected too slowly", () => {
  /** /sys as the kernel nests it: hub, stick, then the disk. */
  const blockDir = (hub: string, stick: string | null): string => {
    const device = join(mkdtempSync(join(tmpdir(), "bootible-sys-")), "usb1", "1-1");
    const block = join(device, "host0", "block");
    mkdirSync(join(block, "sdb"), { recursive: true });
    writeFileSync(join(device, "..", "speed"), hub);
    if (stick !== null) writeFileSync(join(device, "speed"), stick);
    return block;
  };

  it("goes by the stick's own speed, not the hub's", () => {
    expect(isSlowUsb("sdb", blockDir("480\n", "12\n"))).toBe(true);
    expect(isSlowUsb("sdb", blockDir("480\n", "1.5\n"))).toBe(true);
    expect(isSlowUsb("sdb", blockDir("10000\n", "480\n"))).toBe(false);
    expect(isSlowUsb("sdb", blockDir("10000\n", "5000\n"))).toBe(false);
  });

  it("is not claimed when the speed can't be read", () => {
    expect(isSlowUsb("sdb", blockDir("480\n", "unknown\n"))).toBe(false);
    expect(isSlowUsb("gone", blockDir("480\n", "12\n"))).toBe(false);
  });

  it("is marked on its row", () => {
    const disks = usbDisksFrom(
      LSBLK.blockdevices,
      () => 14,
      (name) => name === "sdb",
    );
    expect(disks).toMatchObject([{ number: 14, slow: true }]);
  });
});

describe("disk sequence numbers", () => {
  const sys = mkdtempSync(join(tmpdir(), "bootible-sys-"));
  for (const [name, seq] of [
    ["sda", "1\n"],
    ["sdb", "14\n"],
    ["loop0", "0\n"],
  ] as const) {
    mkdirSync(join(sys, name));
    writeFileSync(join(sys, name, "diskseq"), seq);
  }
  mkdirSync(join(sys, "old"));

  it("reads a disk's number, and none from an old kernel", () => {
    expect(readDiskseq("sdb", sys)).toBe(14);
    expect(readDiskseq("old", sys)).toBeNull();
    expect(readDiskseq("loop0", sys)).toBeNull();
  });

  it("finds a disk by its number, and nothing once it has gone", () => {
    expect(diskNameBySeq(14, sys)).toBe("sdb");
    expect(diskNameBySeq(15, sys)).toBeNull();
  });
});
