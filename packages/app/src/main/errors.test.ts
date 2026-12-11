import { describe, expect, it } from "vitest";
import {
  explain,
  isPortTaken,
  portTakenMessage,
  rawText,
  UAC_DECLINED,
  WINDOWS_DOWNLOAD_PAGE,
} from "./errors";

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
