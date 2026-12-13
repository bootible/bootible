// The build settings the app's own updates rest on (src/main/app-update.ts).
// A change here can quietly stop every device updating, or let one install an
// update nobody signed, so they are pinned.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const app = join(__dirname, "../..");
const config = parse(readFileSync(join(app, "electron-builder.yml"), "utf8"));
const sign = createRequire(import.meta.url)(join(app, "build/sign.cjs")) as {
  SUBJECT: string;
  isOurs(file: string): boolean;
};

describe("electron-builder.yml", () => {
  it("looks for updates in bootible's GitHub releases", () => {
    expect(config.publish).toEqual({ provider: "github", owner: "bootible", repo: "bootible" });
  });

  it("builds a per-user Windows installer, without an admin prompt", () => {
    expect(config.win.target).toBe("nsis");
    expect(config.nsis.perMachine).toBe(false);
    expect(config.nsis.oneClick).toBe(true);
    expect(config.nsis.artifactName).toMatch(/^\$\{productName\}-setup-\$\{version\}\.\$\{ext\}$/);
  });

  it("names the certificate updates must be signed with, and keeps the check on", () => {
    expect(config.win.signtoolOptions.publisherName).toBe(sign.SUBJECT);
    expect(config.win.verifyUpdateCodeSignature).not.toBe(false);
  });

  it("keeps the Linux build an AppImage, the one Linux format that updates itself", () => {
    expect(config.linux.target).toBe("AppImage");
  });
});

describe("the sign hook", () => {
  it.each([
    "bootible.exe",
    "/build/dist/bootible-setup-2.0.0-alpha.2.exe",
    "/build/dist/bootible-setup-2.0.0-alpha.2.__uninstaller.exe",
  ])("signs %s", (file) => {
    expect(sign.isOurs(file)).toBe(true);
  });

  it.each([
    "/tmp/elevate.exe",
    "bootible-setup-2.0.0.exe.blockmap",
    "other.exe",
  ])("leaves %s alone", (file) => {
    expect(sign.isOurs(file)).toBe(false);
  });
});
