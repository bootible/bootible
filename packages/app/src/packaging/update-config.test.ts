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

// The Windows update test in CI builds its installers with these instead
// (.github/workflows/windows-journeys.yml). They must never reach a real build.
describe("the CI update test's build settings", () => {
  const { testBuildConfig } = createRequire(import.meta.url)(
    join(app, "../../test/update/builder.cjs"),
  ) as { testBuildConfig(env: Record<string, string>): Record<string, unknown> };
  const ci = {
    BOOTIBLE_CI_UPDATE_TEST: "1",
    BOOTIBLE_CI_FEED: "http://127.0.0.1:47321/",
    BOOTIBLE_CI_PUBLISHER: "CN=bootible CI test publisher",
    BOOTIBLE_CI_VERSION: "2.0.0-ci.1",
    BOOTIBLE_CI_OUT: "dist-ci",
  };

  it("refuse to load unless the CI job asks for them", () => {
    const { BOOTIBLE_CI_UPDATE_TEST: _, ...rest } = ci;
    expect(() => testBuildConfig(rest)).toThrow(/CI only/);
    expect(() => testBuildConfig({ ...ci, BOOTIBLE_CI_UPDATE_TEST: "true" })).toThrow(/CI only/);
  });

  it("look for updates only on the runner itself", () => {
    expect(testBuildConfig(ci).publish).toEqual({
      provider: "generic",
      url: "http://127.0.0.1:47321/",
    });
    expect(() => testBuildConfig({ ...ci, BOOTIBLE_CI_FEED: "https://example.com/" })).toThrow(
      /127\.0\.0\.1/,
    );
  });

  it("change only the version, output, feed, publisher and sign hook", () => {
    const test = testBuildConfig(ci) as typeof config;
    const { extraMetadata, directories, publish, win, ...rest } = test;
    const {
      directories: realDirectories,
      publish: realPublish,
      win: realWin,
      ...realRest
    } = config;
    expect(rest).toEqual(realRest);
    expect(extraMetadata).toEqual({ version: "2.0.0-ci.1" });
    expect(directories).toEqual({ ...realDirectories, output: "dist-ci" });
    expect(publish).not.toEqual(realPublish);
    expect(win).toEqual({
      ...realWin,
      signtoolOptions: {
        ...realWin.signtoolOptions,
        sign: join(app, "../../test/update/sign.cjs"),
        publisherName: "CN=bootible CI test publisher",
      },
    });
  });

  it("are not read by a normal build", () => {
    const scripts = JSON.stringify(
      JSON.parse(readFileSync(join(app, "package.json"), "utf8")).scripts,
    );
    expect(scripts).not.toMatch(/test\/update|builder\.cjs/);
    expect(readFileSync(join(app, "electron-builder.yml"), "utf8")).not.toMatch(/test\/update/);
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
