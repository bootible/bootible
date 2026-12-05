import { describe, expect, it } from "vitest";
import { explain, rawText, UAC_DECLINED } from "./errors";

describe("explain", () => {
  it("maps a declined admin prompt to a next step and keeps the raw text", () => {
    const e = explain("usb-write", "Start-Process : The operation was canceled by the user.");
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

  it("keeps the writer script's own Microsoft-download explanation", () => {
    const raw =
      "Couldn't get a download link from Microsoft: Sentinel. Wait and retry, or use a local ISO.";
    expect(explain("usb-write", raw)).toEqual({ message: raw });
  });

  it("tells a vanished drive apart from a blocked one", () => {
    expect(explain("usb-write", "Disk 3 is not in the removable-USB list above").message).toMatch(
      /no longer connected/,
    );
    expect(
      explain("save-files", { code: "EPERM", message: "operation not permitted" }).message,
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
    expect(
      explain("host-install", { code: "ENOENT", message: "spawn winget ENOENT" }).message,
    ).toMatch(/App Installer/);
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
