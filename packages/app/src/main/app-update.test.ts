import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppUpdateState } from "@bootible/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUSY_REASON,
  CHECK_EVERY_MS,
  describeUpdateError,
  NO_UPDATE,
  startAppUpdates,
  type Updater,
  updatesEnabled,
} from "./app-update";
import { createJobRegistry } from "./jobs";

class FakeUpdater extends EventEmitter implements Updater {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  allowPrerelease = false;
  logger: Updater["logger"] = null;
  checks = 0;
  result: Promise<unknown> = Promise.resolve(null);
  checkForUpdates = vi.fn(() => {
    this.checks++;
    return this.result;
  });
  quitAndInstall = vi.fn();
}

function setup(result: Promise<unknown> = Promise.resolve(null)) {
  const updater = new FakeUpdater();
  updater.result = result;
  const jobs = createJobRegistry();
  const published: AppUpdateState[] = [];
  const quitListeners: (() => void)[] = [];
  const log = vi.fn();
  const updates = startAppUpdates({
    updater,
    jobs,
    publish: (state) => published.push(state),
    onWillQuit: (listener) => quitListeners.push(listener),
    log,
  });
  const quit = () => {
    for (const listener of quitListeners) listener();
  };
  return { updater, jobs, published, updates, log, quit };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("updatesEnabled", () => {
  it("never updates a dev run or a test", () => {
    expect(updatesEnabled({ isPackaged: false, platform: "win32" })).toBe(false);
    expect(updatesEnabled({ isPackaged: false, platform: "linux", appImage: "/a.AppImage" })).toBe(
      false,
    );
  });

  it("updates a packaged Windows build", () => {
    expect(updatesEnabled({ isPackaged: true, platform: "win32" })).toBe(true);
  });

  it("updates on Linux only when running as an AppImage", () => {
    expect(updatesEnabled({ isPackaged: true, platform: "linux", appImage: "/a.AppImage" })).toBe(
      true,
    );
    expect(updatesEnabled({ isPackaged: true, platform: "linux" })).toBe(false);
  });

  it("is off on macOS until the app is signed for Apple", () => {
    expect(updatesEnabled({ isPackaged: true, platform: "darwin" })).toBe(false);
  });
});

describe("startAppUpdates", () => {
  it("downloads in the background, installs on quit, and takes pre-releases", () => {
    const { updater, updates } = setup();
    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(updater.allowPrerelease).toBe(true);
    updates.stop();
  });

  it("looks at start-up and again every few hours", () => {
    vi.useFakeTimers();
    const { updater, updates } = setup();
    expect(updater.checks).toBe(1);
    vi.advanceTimersByTime(CHECK_EVERY_MS);
    expect(updater.checks).toBe(2);
    updates.stop();
  });

  it("stops looking once an update is downloaded", () => {
    vi.useFakeTimers();
    const { updater, updates } = setup();
    updater.emit("update-downloaded", { version: "2.1.0" });
    vi.advanceTimersByTime(CHECK_EVERY_MS);
    expect(updater.checks).toBe(1);
    updates.stop();
  });

  it("treats a failed look as no update, and only logs it", async () => {
    const { updater, updates, published, log } = setup(
      Promise.reject(
        Object.assign(new Error("Cannot find latest.yml in the latest release artifacts"), {
          code: "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND",
        }),
      ),
    );
    updater.emit("error", new Error("net::ERR_INTERNET_DISCONNECTED"));
    await new Promise((r) => setTimeout(r, 0));
    expect(updates.state()).toEqual({ status: "none" });
    expect(published).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      "no update found: Cannot find latest.yml in the latest release artifacts",
    );
    expect(log).toHaveBeenCalledWith("no update found: net::ERR_INTERNET_DISCONNECTED");
    updates.stop();
  });

  it("offers the restart once the update is downloaded", () => {
    const { updater, updates, published } = setup();
    updater.emit("update-downloaded", { version: "2.1.0" });
    expect(published).toEqual([{ status: "ready", version: "2.1.0", busy: false }]);
    expect(updates.restart()).toEqual({ ok: true });
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
    updates.stop();
  });

  it("refuses the restart when nothing has been downloaded", () => {
    const { updater, updates } = setup();
    expect(updates.restart()).toEqual(NO_UPDATE);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    updates.stop();
  });

  it("never restarts while a job runs, and says so to the window", () => {
    const { updater, updates, published, jobs } = setup();
    updater.emit("update-downloaded", { version: "2.1.0" });
    const begun = jobs.begin({ kind: "usb-write", label: "Writing the USB drive" });
    if (!begun.ok) throw new Error("job refused");
    expect(published.at(-1)).toEqual({ status: "ready", version: "2.1.0", busy: true });
    expect(updates.restart()).toEqual({ ok: false, reason: BUSY_REASON });
    expect(updater.quitAndInstall).not.toHaveBeenCalled();

    begun.job.progress(50);
    expect(published).toHaveLength(2);

    begun.job.end("done");
    expect(published.at(-1)).toEqual({ status: "ready", version: "2.1.0", busy: false });
    expect(updates.restart()).toEqual({ ok: true });
    updates.stop();
  });

  it("does not install on quit when the person quits with a job still running", () => {
    const { updater, updates, jobs, quit } = setup();
    updater.emit("update-downloaded", { version: "2.1.0" });
    const begun = jobs.begin({ kind: "device-apply", label: "Setting up the device" });
    if (!begun.ok) throw new Error("job refused");
    quit();
    expect(updater.autoInstallOnAppQuit).toBe(false);
    begun.job.end("done");
    quit();
    expect(updater.autoInstallOnAppQuit).toBe(true);
    updates.stop();
  });
});

describe("describeUpdateError", () => {
  it("names a wrongly signed installer as refused", () => {
    const error = Object.assign(
      new Error("New version 2.1.0 is not signed by the application owner"),
      {
        code: "ERR_UPDATER_INVALID_SIGNATURE",
      },
    );
    expect(describeUpdateError(error)).toMatch(/^update refused: the installer is not signed/);
  });

  it("keeps only the first line of anything else", () => {
    expect(describeUpdateError(new Error("HttpError: 403\nrate limit exceeded"))).toBe(
      "no update found: HttpError: 403",
    );
  });
});

// electron-updater checks each downloaded installer with Windows' own
// Get-AuthenticodeSignature against the publisher name electron-builder writes
// into app-update.yml. These run that same check on files that must fail it.
describe.runIf(process.platform === "win32")("the installer signature check", () => {
  const PUBLISHER = "CN=Open Source Developer Gavin McFall";
  const logger = { info: () => {}, warn: () => {}, error: () => {} };

  async function verify(file: string): Promise<string | null> {
    const { verifySignature } = await import(
      "electron-updater/out/windowsExecutableCodeSignatureVerifier"
    );
    return verifySignature([PUBLISHER], file, logger);
  }

  it("refuses an unsigned installer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-update-"));
    const file = join(dir, "bootible-setup-9.9.9.exe");
    writeFileSync(file, "MZ not really an installer");
    expect(await verify(file)).toMatch(/publisherNames: CN=Open Source Developer Gavin McFall/);
  }, 30_000);

  it("refuses an installer signed by someone else", async () => {
    // Node itself, signed by the OpenJS Foundation: valid, but not bootible's.
    expect(await verify(process.execPath)).toMatch(/OpenJS Foundation/);
  }, 30_000);
});
