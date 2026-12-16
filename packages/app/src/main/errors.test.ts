import { describe, expect, it } from "vitest";
import {
  explain,
  isPortTaken,
  LINUX_PASSWORD_DECLINED,
  MAC_FULL_DISK_ACCESS,
  portTakenMessage,
  rawText,
  UAC_DECLINED,
  WINDOWS_DOWNLOAD_PAGE,
} from "./errors";
import { READ_BACK_FAILED } from "./read-back";

describe("explain", () => {
  it("maps a declined admin prompt to a next step and keeps the raw text", () => {
    const e = explain(
      "usb-write",
      "Start-Process : The operation was canceled by the user.",
      "windows",
    );
    expect(e.message).toBe(UAC_DECLINED);
    expect(e.detail).toContain("canceled by the user");
  });

  it("never shows raw system text as the message", () => {
    const raw = 'Exception calling "Write" with "3" argument(s): "0x8007045D"';
    const e = explain("deck-write", raw);
    expect(e.message).not.toContain("Exception");
    expect(e.message).toMatch(/press Write again/);
    expect(e.detail).toBe(raw);
  });

  it("sends a download Microsoft refused to Microsoft's own page, raw text under details", () => {
    const raw =
      "Couldn't get a download link from Microsoft: Error: Sentinel marked this request as rejected";
    const e = explain("usb-write", raw);
    expect(e.message).toMatch(/^Microsoft refused to give bootible a download link/);
    expect(e.message).toContain("“Use a local ISO instead…”");
    expect(e.message).not.toMatch(/Sentinel|Error:|Media Creation Tool/);
    expect(e.detail).toBe(raw);
    expect(e.link).toEqual(WINDOWS_DOWNLOAD_PAGE);
    expect(e.link?.url).toBe("https://www.microsoft.com/software-download/windows11");
  });

  it("knows Microsoft's block page by its number, on any line of Fido's output", () => {
    const raw =
      "Couldn't get a download link from Microsoft: We are unable to complete your request at this time.\nMessage code 715-123130";
    expect(explain("usb-write", raw).message).toMatch(/^Microsoft refused/);
  });

  it("offers another language when Microsoft gave no link for some other reason", () => {
    const raw = "Couldn't get a download link from Microsoft: Invalid Windows language provided";
    const e = explain("usb-write", raw);
    expect(e.message).toMatch(/Choose a different Windows language and try again/);
    expect(e.message).not.toMatch(/refused/);
    expect(e.detail).toBe(raw);
    expect(e.link).toEqual(WINDOWS_DOWNLOAD_PAGE);
  });

  it("gives no link to an error that has no page to go to", () => {
    expect(explain("usb-write", "Access to the path is denied.").link).toBeUndefined();
  });

  it("tells a vanished drive apart from a blocked one", () => {
    expect(explain("usb-write", "Disk 3 is not in the removable-USB list above").message).toMatch(
      /no longer connected/,
    );
    expect(
      explain("save-files", { code: "EPERM", message: "operation not permitted" }, "windows")
        .message,
    ).toMatch(/Windows blocked access/);
    expect(
      explain("save-files", { code: "ENOENT", message: "no such file or directory" }).message,
    ).toMatch(/no longer there/);
    expect(explain("save-files", { code: "ENOSPC", message: "no space left" }).message).toMatch(
      /enough free space/,
    );
  });

  it("maps network failures, with the 404 case separate", () => {
    expect(explain("download", new Error("fetch failed")).message).toMatch(/reach the internet/);
    expect(
      explain("download", new Error("Download failed (404): https://example.test/a.zip")).message,
    ).toMatch(/wasn't found/);
  });

  it("scopes rules to their context", () => {
    // "unauthorized" means the USB-debugging prompt only when talking to adb.
    expect(explain("adb", "device unauthorized").message).toMatch(/Allow USB debugging/);
    expect(explain("usb-write", "device unauthorized").message).toMatch(/press Write again/);
    expect(
      explain("discovery", { code: "EADDRINUSE", message: "bind EADDRINUSE" }).message,
    ).toMatch(/already listening/);
    // Windows answers EACCES when another program holds the port for itself.
    // That is not a blocked drive (a game held the port, 12 Dec 2026).
    const taken = { code: "EACCES", message: "bind EACCES 0.0.0.0:50474" };
    expect(explain("discovery", taken).message).toMatch(/already listening/);
    expect(explain("discovery", taken).message).not.toMatch(/drive or folder/);
    expect(isPortTaken(taken)).toBe(true);
    expect(isPortTaken({ code: "EACCES", message: "EACCES: permission denied, open" })).toBe(false);
    expect(portTakenMessage("World of Warcraft")).toBe(
      "World of Warcraft is using the network port bootible listens on for your device. Close World of Warcraft, then press Retry.",
    );
    // A drive that is blocked still says so.
    expect(explain("usb-write", { code: "EACCES", message: "EACCES: open" }).message).toMatch(
      /drive or folder/,
    );
    expect(
      explain("host-install", { code: "ENOENT", message: "spawn winget ENOENT" }, "windows")
        .message,
    ).toMatch(/App Installer/);
  });

  it("names each system's own tools and never Windows on a Mac or Linux", () => {
    const blocked = { code: "EBUSY", message: "EBUSY: resource busy or locked" };
    expect(explain("save-files", blocked, "windows").message).toMatch(/^Windows .*Explorer/);
    expect(explain("save-files", blocked, "mac").message).toMatch(/^macOS .*Finder/);
    expect(explain("save-files", blocked, "linux").message).toMatch(/^Linux .*file manager/);
    for (const os of ["mac", "linux"] as const) {
      for (const raw of [
        blocked,
        "Start-Process : The operation was canceled by the user.",
        "device unauthorized",
        { code: "ENOENT", message: "spawn winget ENOENT" },
      ]) {
        for (const context of ["usb-write", "adb", "host-install", "adb-install"] as const) {
          expect(explain(context, raw, os).message).not.toMatch(/Windows|Explorer|this PC|winget/);
        }
      }
    }
    expect(explain("adb", "device unauthorized", "mac").message).toMatch(/allowed this Mac/);
    expect(explain("adb", "device unauthorized", "windows").message).toMatch(/allowed this PC/);
  });

  it("sends a Mac that refused the raw drive to Full Disk Access, before anything was written", () => {
    const raw = { code: "EPERM", message: "EPERM: operation not permitted, open '/dev/rdisk6'" };
    const e = explain("deck-write", raw, "mac");
    expect(e.message).toMatch(/^macOS didn't let bootible write to the USB drive/);
    expect(e.message).toMatch(/nothing on it was changed/);
    expect(e.link).toEqual(MAC_FULL_DISK_ACCESS);
    expect(explain("usb-write", raw, "mac").link).toEqual(MAC_FULL_DISK_ACCESS);
    // Only a whole drive, and only on a Mac.
    expect(explain("save-files", raw, "mac").link).toBeUndefined();
    expect(
      explain("deck-write", "EPERM: operation not permitted, open '/Volumes/X/a'", "mac").link,
    ).toBeUndefined();
    expect(explain("deck-write", raw, "linux").link).toBeUndefined();
  });

  it("says not to use a drive that can't be read back, whatever the system called it", () => {
    for (const raw of [
      `${READ_BACK_FAILED} at byte 6291456: ENXIO: no such device or address, read`,
      `${READ_BACK_FAILED} at byte 6291456: EPERM: operation not permitted, read`,
      `${READ_BACK_FAILED} at byte 512: it holds different data from what was written.`,
    ]) {
      const e = explain("deck-write", raw, "mac");
      expect(e.message).toMatch(/didn't give the data back correctly, so don't use it/);
      expect(e.message).toMatch(/use another USB drive/);
      expect(e.detail).toBe(raw);
    }
  });

  it("shows bootible's own sentence about a write that never began, not a guess", () => {
    for (const own of [
      LINUX_PASSWORD_DECLINED,
      "This computer is missing wipefs, so nothing was written.",
      "A window or program is using the USB drive, so nothing was written. Close it and press Write again.",
    ]) {
      expect(explain("deck-write", own, "linux")).toEqual({ message: own });
      expect(explain("usb-write", own, "linux")).toEqual({ message: own });
    }
    // Among other output it is not a message: that stays under the details.
    const mixed = "sh: line 8: oops\nThe drive is gone, so nothing was written.";
    expect(explain("usb-write", mixed, "linux").message).not.toContain("oops");
  });

  it("points at the details when it doesn't know why a write failed", () => {
    const unknown = explain("usb-write", "dd: exited 1", "linux");
    expect(unknown.message).toMatch(/^Writing the USB drive failed\. .*Show details/);
    expect(unknown.detail).toBe("dd: exited 1");
    expect(explain("usb-write", "").message).not.toContain("Show details");
  });

  it("falls back per context and omits detail when there is no raw text", () => {
    expect(explain("disk-list", undefined)).toEqual({
      message: "Couldn't read the connected drives. Press Retry.",
    });
  });
});

describe("rawText", () => {
  it("joins code, message and stderr", () => {
    expect(rawText({ code: "ENOENT", message: "spawn x", stderr: " boom \n" })).toBe(
      "ENOENT: spawn x: boom",
    );
    expect(rawText({ code: "ENOENT", message: "spawn x ENOENT" })).toBe("spawn x ENOENT");
    expect(rawText("  plain ")).toBe("plain");
    expect(rawText(null)).toBe("");
  });
});
