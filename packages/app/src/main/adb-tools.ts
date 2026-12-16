/**
 * Where ADB is on each system, and how Google's copy is fetched and unpacked
 * there. No Electron here, so every system's answer is tested on any system.
 */
import { posix, win32 } from "node:path";
import type { AdbStatus } from "@bootible/core";
import type { HostOs } from "./errors";

/** Google's own platform-tools download for each system (the SDK Platform Tools
 *  release page links these exact addresses). */
const DOWNLOADS: Readonly<Record<HostOs, string>> = {
  windows: "https://dl.google.com/android/repository/platform-tools-latest-windows.zip",
  mac: "https://dl.google.com/android/repository/platform-tools-latest-darwin.zip",
  linux: "https://dl.google.com/android/repository/platform-tools-latest-linux.zip",
};

/** The download for this computer, or null where Google has none: its Linux copy
 *  runs only on Intel and AMD. The Mac copy runs on Apple and Intel chips. */
export function platformToolsUrl(os: HostOs, arch: string): string | null {
  return os === "linux" && arch !== "x64" ? null : DOWNLOADS[os];
}

export interface AdbPlaces {
  os: HostOs;
  env: Readonly<Record<string, string | undefined>>;
  home: string;
  /** bootible's own data folder. */
  userData: string;
}

/** The files ADB can be, in the order they are tried: bootible's own copy, an
 *  Android SDK, then where package managers put it. An app opened from the Dock
 *  or a menu doesn't get the PATH a terminal has, so Homebrew's folders are named. */
export function adbFiles(p: AdbPlaces): { path: string; origin: AdbStatus["origin"] }[] {
  const { join } = p.os === "windows" ? win32 : posix;
  const name = p.os === "windows" ? "adb.exe" : "adb";
  const usualSdk: Record<HostOs, string | undefined> = {
    windows: p.env.LOCALAPPDATA && join(p.env.LOCALAPPDATA, "Android", "Sdk"),
    mac: join(p.home, "Library", "Android", "sdk"),
    linux: join(p.home, "Android", "Sdk"),
  };
  const sdks = [p.env.ANDROID_HOME, p.env.ANDROID_SDK_ROOT, usualSdk[p.os]];
  const installed = p.os === "mac" ? ["/opt/homebrew/bin/adb", "/usr/local/bin/adb"] : [];
  return [
    { path: join(p.userData, "platform-tools", name), origin: "bootible" },
    ...sdks
      .filter((sdk): sdk is string => Boolean(sdk))
      .map((sdk) => ({ path: join(sdk, "platform-tools", name), origin: "sdk" as const })),
    ...installed.map((path) => ({ path, origin: "path" as const })),
  ];
}

/** The commands that can unpack a zip here, tried in order until one works. Each
 *  is the system's own; SteamOS has Python but not always unzip. */
export function unzipCommands(
  os: HostOs,
  zip: string,
  into: string,
  env: AdbPlaces["env"],
): { file: string; args: string[] }[] {
  if (os === "windows") {
    const tar = win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
    return [{ file: tar, args: ["-xf", zip, "-C", into] }];
  }
  if (os === "mac") return [{ file: "/usr/bin/ditto", args: ["-x", "-k", zip, into] }];
  return [
    { file: "unzip", args: ["-q", "-o", zip, "-d", into] },
    { file: "python3", args: ["-m", "zipfile", "-e", zip, into] },
  ];
}
