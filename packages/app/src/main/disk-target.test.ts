import type { UsbDisk } from "@bootible/core";
import { describe, expect, it } from "vitest";
import { checkTarget, diskLabel, driveLabel, expectDiskArg, lettersOf } from "./disk-target";

const disks: UsbDisk[] = [
  { number: 2, name: "SanDisk Ultra", sizeGb: 28.7, letters: "E:", label: "BOOTIBLE" },
  { number: 3, name: "Kingston DT", sizeGb: 57.8, letters: "F: G:", label: "" },
];

describe("checkTarget", () => {
  it("finds a disk by number or by any of its drive letters", () => {
    expect(checkTarget(disks, { number: 3 })).toEqual({ ok: true, disk: disks[1] });
    expect(checkTarget(disks, { letter: "g" })).toEqual({ ok: true, disk: disks[1] });
  });

  it("refuses a disk that is no longer in the USB list", () => {
    const r = checkTarget(disks, { number: 0 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/no longer connected/);
    expect(checkTarget(disks, { letter: "C" }).ok).toBe(false);
  });

  it("refuses when the disk at that number is a different stick", () => {
    const r = checkTarget(disks, { number: 2 }, { name: "Kingston DT", sizeGb: 57.8 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.message).toMatch(/not the one you chose/);
      expect(r.error.detail).toContain("SanDisk Ultra");
    }
    expect(checkTarget(disks, { number: 2 }, { name: "SanDisk Ultra", sizeGb: 14.3 }).ok).toBe(
      false,
    );
  });

  it("refuses another stick of the same model and size", () => {
    // The chosen stick was pulled during the download and its twin plugged in:
    // Windows gives the twin the same disk number.
    const chosen: UsbDisk = { ...(disks[0] as UsbDisk), id: "USBSTOR\\A|AA11|SanDisk Ultra|30" };
    const twin: UsbDisk = { ...chosen, id: "USBSTOR\\B|BB22|SanDisk Ultra|30" };
    const expectChosen = { name: chosen.name, sizeGb: chosen.sizeGb, id: chosen.id };
    expect(checkTarget([chosen], { number: 2 }, expectChosen)).toEqual({ ok: true, disk: chosen });
    const r = checkTarget([twin], { number: 2 }, expectChosen);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/not the one you chose/);
    // A drive listed with no id is not the one that was chosen with one.
    expect(checkTarget(disks, { number: 2 }, expectChosen).ok).toBe(false);
  });

  it("names the chosen drive to the Windows writer, quoted", () => {
    expect(expectDiskArg({ id: "USBSTOR\\A|it's|X|30" })).toEqual([
      "-ExpectDiskId 'USBSTOR\\A|it''s|X|30'",
    ]);
    expect(expectDiskArg({})).toEqual([]);
  });

  it("accepts a matching identity", () => {
    expect(checkTarget(disks, { letter: "E" }, { name: "SanDisk Ultra", sizeGb: 28.7 }).ok).toBe(
      true,
    );
  });
});

describe("driveLabel", () => {
  it("calls a SteamOS stick bootible wrote BOOTIBLE, not by its first volume", () => {
    expect(driveLabel(["esp", "efi", undefined, "BOOTIBLE"])).toBe("BOOTIBLE");
  });

  it("otherwise uses the first name there is, or none", () => {
    expect(driveLabel([null, " MEMTEST86 ", "DATA"])).toBe("MEMTEST86");
    expect(driveLabel([null, ""])).toBe("");
  });
});

describe("helpers", () => {
  it("reads drive letters and names a disk", () => {
    expect(lettersOf({ letters: "f: G:" })).toEqual(["F", "G"]);
    expect(lettersOf({ letters: "" })).toEqual([]);
    expect(diskLabel(disks[0] as UsbDisk)).toBe("SanDisk Ultra 28.7 GB");
  });
});
