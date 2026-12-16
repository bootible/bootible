import { describe, expect, it } from "vitest";
import { adbFiles, platformToolsUrl, unzipCommands } from "./adb-tools";

describe("platformToolsUrl", () => {
  it("is Google's copy for the system bootible runs on", () => {
    expect(platformToolsUrl("windows", "x64")).toMatch(/-windows\.zip$/);
    expect(platformToolsUrl("mac", "arm64")).toMatch(/-darwin\.zip$/);
    expect(platformToolsUrl("mac", "x64")).toMatch(/-darwin\.zip$/);
    expect(platformToolsUrl("linux", "x64")).toMatch(/-linux\.zip$/);
  });

  it("is null on Arm Linux, which Google's copy doesn't run on", () => {
    expect(platformToolsUrl("linux", "arm64")).toBeNull();
  });
});

describe("adbFiles", () => {
  it("looks in bootible's folder, then the SDK, for adb.exe on Windows", () => {
    const files = adbFiles({
      os: "windows",
      env: { LOCALAPPDATA: "C:\\Users\\sam\\AppData\\Local" },
      home: "C:\\Users\\sam",
      userData: "C:\\data",
    });
    expect(files).toEqual([
      { path: "C:\\data\\platform-tools\\adb.exe", origin: "bootible" },
      {
        path: "C:\\Users\\sam\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe",
        origin: "sdk",
      },
    ]);
  });

  it("looks for plain adb on a Mac, and in Homebrew's folders", () => {
    const paths = adbFiles({ os: "mac", env: {}, home: "/Users/sam", userData: "/data" }).map(
      (f) => f.path,
    );
    expect(paths).toEqual([
      "/data/platform-tools/adb",
      "/Users/sam/Library/Android/sdk/platform-tools/adb",
      "/opt/homebrew/bin/adb",
      "/usr/local/bin/adb",
    ]);
  });

  it("uses the SDK the person named before the usual one on Linux", () => {
    const paths = adbFiles({
      os: "linux",
      env: { ANDROID_HOME: "/opt/sdk" },
      home: "/home/sam",
      userData: "/data",
    }).map((f) => f.path);
    expect(paths).toEqual([
      "/data/platform-tools/adb",
      "/opt/sdk/platform-tools/adb",
      "/home/sam/Android/Sdk/platform-tools/adb",
    ]);
  });
});

describe("unzipCommands", () => {
  const files = (os: "windows" | "mac" | "linux") =>
    unzipCommands(os, "a.zip", "out", { SystemRoot: "D:\\Windows" }).map((c) => c.file);

  it("uses each system's own tool", () => {
    expect(files("windows")).toEqual(["D:\\Windows\\System32\\tar.exe"]);
    expect(files("mac")).toEqual(["/usr/bin/ditto"]);
    expect(files("linux")).toEqual(["unzip", "python3"]);
  });
});
