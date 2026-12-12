/**
 * One place that turns a raw failure (a PowerShell exception, a Node errno, adb or
 * winget output) into copy for the user: what went wrong and what to do next. The
 * raw text is kept in `detail` for a "Show details" disclosure, never shown as the
 * message. No Electron imports, so it runs under vitest.
 */
import type { ErrorLink, UserError } from "@bootible/core";

/** What was being done when it failed; picks the fallback copy. */
export type ErrorContext =
  | "usb-write"
  | "deck-write"
  | "format"
  | "disk-list"
  | "host-install"
  | "adb"
  | "adb-install"
  | "download"
  | "save-files"
  | "discovery";

const FALLBACK: Record<ErrorContext, string> = {
  "usb-write":
    "Writing the USB drive failed. Check the drive is still plugged in, then press Write again.",
  "deck-write":
    "Writing the USB drive failed. Check the drive is still plugged in, then press Write again.",
  format:
    "Formatting the drive failed. Close anything using it, check it isn't write-protected, then try again.",
  "disk-list": "Couldn't read the connected drives. Press Retry.",
  "host-install":
    "Installing on this PC failed. You can install it yourself later; it doesn't affect your device.",
  adb: "ADB couldn't talk to the device. Unplug it, plug it back in, then check again.",
  "adb-install": "Couldn't set up ADB on this PC. Check your connection and try again.",
  download: "The download failed. Check your connection and try again.",
  "save-files": "Couldn't save the files there. Choose a different folder or drive and try again.",
  discovery:
    "Couldn't listen for your device on the network. Close other copies of bootible, then try again. You can still reach the device by its address.",
};

/** A listening port that another program already holds. */
const PORT_TAKEN = /EADDRINUSE|address already in use|bind EACCES/i;

/** Whether a failure to listen means another program holds the port. */
export function isPortTaken(error: unknown): boolean {
  return PORT_TAKEN.test(rawText(error));
}

/** What to say when the port bootible listens on for devices is taken: by the
 *  named program when Windows could say which, otherwise in general. */
export function portTakenMessage(program: string | null): string {
  return program
    ? `${program} is using the network port bootible listens on for your device. Close ${program}, then press Retry.`
    : "Another program is already listening for devices on this PC (often a second copy of bootible). Close it, then try again.";
}

interface Rule {
  test: RegExp;
  /** Only for these contexts; all when omitted. */
  only?: ErrorContext[];
  message: string | ((raw: string) => string);
  /** A page that is the next step, shown as a button. */
  link?: ErrorLink;
}

/** Microsoft's own page for downloading Windows 11, opened from the error below. */
export const WINDOWS_DOWNLOAD_PAGE: ErrorLink = {
  label: "Open Microsoft's download page",
  url: "https://www.microsoft.com/software-download/windows11",
};

const USE_LOCAL_ISO =
  "download the Windows 11 disk image (ISO) from Microsoft's page yourself, then choose it with “Use a local ISO instead…”";

/** The message shown when Windows' admin prompt was answered No. */
export const UAC_DECLINED =
  "Windows permission was declined, so nothing was written. Press Write again and choose Yes.";

/** The macOS password prompt was cancelled. */
export const MAC_PASSWORD_DECLINED =
  "The macOS password prompt was cancelled, so nothing was written. Press Write again and enter your Mac's password.";

// Order matters: the first match wins, so the specific shapes come first.
const RULES: Rule[] = [
  {
    test: /cancell?ed by the user|operation was cancell?ed|\b1223\b/i,
    only: ["usb-write", "deck-write", "format"],
    message: UAC_DECLINED,
  },
  {
    // Microsoft turning automated downloads away: its Sentinel check, or the
    // 715-123130 "unable to complete your request" page. Trying again soon gets
    // the same answer, so the next step is Microsoft's page, not a retry.
    test: /^Couldn't get a download link from Microsoft.*(Sentinel|715-123130|unable to complete your request)/is,
    message: `Microsoft refused to give bootible a download link for Windows 11. It does this to downloads made by a program, and it can keep refusing for a while. To carry on now, ${USE_LOCAL_ISO}.`,
    link: WINDOWS_DOWNLOAD_PAGE,
  },
  {
    test: /^Couldn't get a download link from Microsoft/,
    message: `Microsoft didn't give bootible a download link for Windows 11 in this language. Choose a different Windows language and try again, or ${USE_LOCAL_ISO}.`,
    link: WINDOWS_DOWNLOAD_PAGE,
  },
  {
    test: /download did not complete|BitsTransfer|0x80200/i,
    message:
      "The download stopped before it finished. Check your internet connection, then press Write again.",
  },
  {
    test: /not in the removable-USB list|No removable USB disk found|No USB disks found|No MSFT_Disk objects found|is \w+, not USB/i,
    message:
      "That USB drive is no longer connected. Plug it back in, press Refresh and choose it again.",
  },
  {
    test: /512-byte sectors/i,
    message:
      "This USB drive can't hold the SteamOS image (it doesn't use 512-byte sectors). Use a different USB drive.",
  },
  {
    test: /ENOSPC|not enough space|insufficient disk space|disk is full/i,
    message:
      "There isn't enough free space. Use a larger drive, or free some space, then try again.",
  },
  {
    test: /write[- ]protect|media is write protected|EROFS/i,
    message: "The drive is write-protected. Unlock it (or use another drive) and try again.",
  },
  {
    // Ahead of the drive rule below. Windows answers EACCES, not EADDRINUSE,
    // when another program holds the port for itself, and that is not a blocked
    // drive (a game held the port on a real PC, 12 Dec 2026).
    test: PORT_TAKEN,
    only: ["discovery"],
    message: portTakenMessage(null),
  },
  {
    test: /EBUSY|being used by another process|in use by another|EPERM|EACCES|access (is|to the path .* is) denied|UnauthorizedAccess/i,
    message:
      "Windows blocked access to the drive or folder. Close any Explorer windows or apps using it, then try again.",
  },
  {
    test: /ENOENT|cannot find (the )?(path|drive)|device is not ready|no such file/i,
    only: ["usb-write", "deck-write", "format", "save-files"],
    message:
      "The drive or folder is no longer there. Plug it back in, press Refresh and choose it again.",
  },
  {
    test: /ENOENT|is not recognized|cannot find the file/i,
    only: ["host-install"],
    message:
      "winget isn't available on this PC. Install “App Installer” from the Microsoft Store, then try again.",
  },
  {
    test: /Download failed \(404\)/,
    message: "The download wasn't found. It may have moved; try again later.",
  },
  {
    test: /Download failed \(\d+\)/,
    message: "The download server returned an error. Try again in a few minutes.",
  },
  {
    test: /fetch failed|ENOTFOUND|ETIMEDOUT|ECONNRE|EAI_AGAIN|remote name could not be resolved|Unable to connect to the remote server/i,
    message: "Couldn't reach the internet. Check your connection, then try again.",
  },
  {
    test: /unauthorized/i,
    only: ["adb"],
    message:
      "The device hasn't allowed this PC yet. Unlock it and accept the “Allow USB debugging” prompt, then check again.",
  },
  {
    test: /no permissions|offline/i,
    only: ["adb"],
    message:
      "The device is connected but not responding. Unplug it, plug it back in, then check again.",
  },
];

/** Raw text out of whatever was thrown or printed. */
export function rawText(error: unknown): string {
  if (typeof error === "string") return error.trim();
  if (error && typeof error === "object") {
    const e = error as { stderr?: unknown; message?: unknown; code?: unknown };
    const stderr = typeof e.stderr === "string" ? e.stderr.trim() : "";
    const message = typeof e.message === "string" ? e.message.trim() : "";
    const code = typeof e.code === "string" ? e.code : "";
    return [code && !message.includes(code) ? code : "", message, stderr]
      .filter(Boolean)
      .join(": ");
  }
  return "";
}

/** Map a failure to user copy with a next step, keeping the raw text as `detail`. */
export function explain(context: ErrorContext, error: unknown): UserError {
  const raw = rawText(error);
  const rule = RULES.find((r) => (!r.only || r.only.includes(context)) && r.test.test(raw));
  const message = rule
    ? typeof rule.message === "string"
      ? rule.message
      : rule.message(raw)
    : FALLBACK[context];
  return {
    message,
    ...(raw && raw !== message ? { detail: raw } : {}),
    ...(rule?.link ? { link: rule.link } : {}),
  };
}
