import { EventEmitter } from "node:events";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deckProvisionMediaPlan, type UsbProgress } from "@bootible/core";
import type { BrowserWindow, WebContents } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real glue (the progress file, the cancel flag, the launcher process, the job
// list and the window's close guard) run against a slow stand-in for the elevated
// writer. The stand-in keeps the real writer's contract: it appends lines to the
// progress file, looks for the cancel flag at its safe points, and stops without
// a line when it finds it. Nothing here touches a drive or asks for permission.

interface Step {
  pct: number;
  message: string;
}

const STEPS: Step[] = [
  { pct: 10, message: "Checking the drive" },
  { pct: 30, message: "Downloading Windows" },
  { pct: 50, message: "Erasing the USB drive" },
  { pct: 70, message: "Copying Windows to the USB drive." },
  { pct: 90, message: "Finishing" },
];
/** The step at which the stand-in erases the drive, as the app is told. */
const ERASE_FROM = 50;
const STEP_MS = 60;

const world = vi.hoisted(() => ({
  root: "",
  /** Stay on this step, as a long copy does, until the cancel flag is seen. */
  holdAt: null as number | null,
  /** False leaves the Windows permission prompt unanswered. */
  promptAnswered: true,
  answerPrompt: null as (() => void) | null,
  /** Every percentage the stand-in wrote, in order. */
  wrote: [] as number[],
  launcherKilled: false,
  testOver: false,
  dialogAnswers: [] as number[],
  dialogs: [] as { message: string; detail: string; buttons: string[] }[],
  /** What a Mac write handed to osascript, and the job file it pointed at. */
  macLaunch: null as { args: string[]; job: Record<string, unknown>; mode: number } | null,
  linuxLaunch: null as {
    command: string;
    args: string[];
    env: Record<string, string | undefined>;
    job: Record<string, unknown>;
  } | null,
}));

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The stand-in for the elevated runner and the writer script it calls. */
async function slowWriter(base: string, exit: (code: number) => void): Promise<void> {
  const line = async (pct: number, message: string, status: string): Promise<void> => {
    if (world.testOver) return;
    world.wrote.push(pct);
    await appendFile(`${base}.ndjson`, `${JSON.stringify({ pct, message, status })}\r\n`);
  };
  // A test that has ended takes its folder away; stop as if cancelled.
  const cancelled = (): boolean => world.testOver || existsSync(`${base}.cancel`);

  if (!world.promptAnswered) {
    await new Promise<void>((resolve) => {
      world.answerPrompt = resolve;
    });
  }
  if (cancelled()) {
    await line(0, "Cancelled before anything was written.", "cancelled");
    exit(0);
    return;
  }
  await line(1, "Permission granted. Starting", "running");
  for (const step of STEPS) {
    await pause(STEP_MS);
    if (cancelled()) {
      exit(0);
      return;
    }
    await line(step.pct, step.message, "running");
    while (world.holdAt === step.pct) {
      await pause(20);
      if (cancelled()) {
        exit(0);
        return;
      }
    }
  }
  await line(100, "Done. The USB drive is ready.", "done");
  exit(0);
}

vi.mock("node:child_process", () => ({
  spawn: (
    command: string,
    args: string[],
    options?: { env?: Record<string, string | undefined> },
  ) => {
    // A Linux write: the app's own binary runs the runner on a job file, as the user.
    const linuxJob = /linux-writer-runner\.js$/.test(args[0] ?? "")
      ? /^(.+)\.job\.json$/.exec(args[1] ?? "")
      : null;
    if (linuxJob?.[1]) {
      world.linuxLaunch = {
        command,
        args,
        env: options?.env ?? {},
        job: JSON.parse(readFileSync(`${linuxJob[1]}.job.json`, "utf8")),
      };
    }
    // A Mac write: osascript runs the runner on a job file, named in the command.
    const jobFile =
      command === "osascript" ? /'([^']+)\.job\.json'$/.exec(args.at(-2) ?? "") : linuxJob;
    if (command === "osascript" && jobFile?.[1]) {
      const path = `${jobFile[1]}.job.json`;
      world.macLaunch = {
        args,
        job: JSON.parse(readFileSync(path, "utf8")),
        mode: statSync(path).mode & 0o777,
      };
    }
    const runner = jobFile?.[1] ?? /-File "(.+)\.ps1"/.exec(args[args.length - 1] ?? "")?.[1];
    if (!runner) throw new Error("The launcher command names no runner script.");
    const child = new EventEmitter() as EventEmitter & { stderr: EventEmitter; kill(): void };
    child.stderr = new EventEmitter();
    let exited = false;
    const exit = (code: number | null): void => {
      if (exited) return;
      exited = true;
      child.emit("exit", code);
    };
    // Stopping the launcher does not close a permission prompt that is still open.
    child.kill = () => {
      world.launcherKilled = true;
      exit(null);
    };
    void slowWriter(runner, exit);
    return child;
  },
}));

vi.mock("electron", () => ({
  app: { getPath: (name: string) => join(world.root, name) },
  dialog: {
    showMessageBox: async (
      _win: unknown,
      options: { message: string; detail: string; buttons: string[] },
    ) => {
      world.dialogs.push({
        message: options.message,
        detail: options.detail,
        buttons: options.buttons,
      });
      return { response: world.dialogAnswers.shift() ?? 0 };
    },
  },
  Notification: { isSupported: () => false },
  powerSaveBlocker: { start: () => 1, stop: () => {} },
}));

const { cancelActiveWrite, continueActiveWrite, registerWriteCancel, runElevatedWriter, runsDir } =
  await import("./elevated-writer");
const { attachJobShell } = await import("./job-shell");
const { createJobRegistry } = await import("./jobs");

/** Wait for something the write does in its own time. */
async function until(what: string, test: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (test()) return;
    await pause(25);
  }
  throw new Error(`Waited 10 seconds and this never happened: ${what}`);
}

interface Window extends EventEmitter {
  destroyed: boolean;
  close(): void;
}

/** A window that closes the way Electron's does: "close" can be refused. */
function fakeWindow(): Window {
  const win = new EventEmitter() as Window;
  win.destroyed = false;
  Object.assign(win, {
    isDestroyed: () => win.destroyed,
    isFocused: () => true,
    setProgressBar: () => {},
    flashFrame: () => {},
  });
  win.close = () => {
    let refused = false;
    win.emit("close", {
      preventDefault: () => {
        refused = true;
      },
    });
    if (refused) return;
    win.destroyed = true;
    win.emit("closed");
  };
  return win;
}

/** Start a write the way usb.ts does: a job in the list, cancellable from the
 *  window's close guard and from the renderer's Cancel button. */
async function startWrite(host: "windows" | "mac" | "linux" = "windows") {
  const registry = createJobRegistry();
  const events: UsbProgress[] = [];
  const win = fakeWindow();
  attachJobShell(win as unknown as BrowserWindow, registry);
  const sender = {
    isDestroyed: () => win.destroyed,
    send: (_channel: string, event: UsbProgress) => events.push(event),
  } as unknown as WebContents;

  let cancel: () => Promise<unknown> = async () => {};
  const begun = registry.begin({
    kind: "usb-write",
    label: "Writing the USB drive",
    cancel: () => cancel(),
    quitNote: "The USB drive will be left half-written.",
  });
  if (!begun.ok) throw new Error(begun.reason);
  const ended: { outcome: string; summary?: string }[] = [];
  registry.subscribe((event) => {
    if (event.type === "ended") ended.push({ outcome: event.outcome, summary: event.summary });
  });

  const staged = join(world.root, "staged-bundle");
  await mkdir(staged, { recursive: true });
  await writeFile(join(staged, "answers.xml"), "holds the account password");

  const run = await runElevatedWriter({
    sender,
    writer: "windows-install",
    context: "usb-write",
    eraseFromPct: ERASE_FROM,
    ...(host === "mac"
      ? { mac: { disk: "/dev/disk9", plan: deckProvisionMediaPlan({ hostname: "deck" }) } }
      : host === "linux"
        ? {
            mac: {
              disk: "/dev/sdb",
              diskseq: 14,
              plan: deckProvisionMediaPlan({ hostname: "deck" }),
            },
            unix: "linux" as const,
          }
        : { call: "'prepare-usb.ps1' -DiskNumber 9" }),
    job: begun.job,
    kind: "usb-write",
    label: "Writing the USB drive",
    disk: { number: 9, name: "Stand-in USB drive", sizeGb: 32 },
    cleanup: [staged],
  });
  cancel = run.cancel;
  registerWriteCancel(begun.job, run.cancel);

  const reached = (pct: number): Promise<void> =>
    until(`the app showing ${pct}%`, () => events.some((e) => e.pct === pct));
  const over = (): Promise<void> => until("the write ending", () => ended.length > 0);
  const last = (): UsbProgress | undefined => events[events.length - 1];
  return { registry, events, win, run, ended, staged, reached, over, last };
}

const left = async (folder: string): Promise<string[]> =>
  existsSync(folder) ? readdir(folder) : [];

beforeEach(async () => {
  world.root = await mkdtemp(join(tmpdir(), "bootible-slow-writer-"));
  await mkdir(join(world.root, "temp"), { recursive: true });
  await mkdir(join(world.root, "userData"), { recursive: true });
  world.holdAt = null;
  world.promptAnswered = true;
  world.answerPrompt = null;
  world.wrote = [];
  world.launcherKilled = false;
  world.testOver = false;
  world.dialogAnswers = [];
  world.dialogs = [];
  world.macLaunch = null;
  world.linuxLaunch = null;
});

describe("a write on a Mac", () => {
  it("asks for the Mac's password once, runs the bundled writer as root and watches it to the end", async () => {
    const write = await startWrite("mac");
    await write.over();

    expect(write.ended).toEqual([{ outcome: "done", summary: "Done. The USB drive is ready." }]);
    const launch = world.macLaunch;
    if (!launch) throw new Error("The Mac write never started osascript.");
    expect(launch.args).toContain(
      "do shell script (item 1 of argv) with prompt (item 2 of argv) with administrator privileges",
    );
    expect(launch.args.at(-2)).toMatch(
      /^ELECTRON_RUN_AS_NODE=1 '.+' '.+mac-writer-runner\.js' '.+\.job\.json'$/,
    );
    expect(launch.job).toMatchObject({
      disk: "/dev/disk9",
      eraseFromPct: ERASE_FROM,
      plan: { media: "deck-provision-usb" },
    });
    expect(String(launch.job.progressFile)).toMatch(/\.ndjson$/);
    expect(String(launch.job.cancelFile)).toMatch(/\.cancel$/);
    // The job holds the setup's secrets, so only this user may read it.
    if (process.platform !== "win32") expect(launch.mode).toBe(0o600);
    // Nothing is left behind, the job file included. The files go after the end.
    await until("the run's files being removed", () => readdirSync(runsDir()).length === 0);
    await until("the job and progress files being removed", () =>
      readdirSync(join(world.root, "temp")).every((f) => !f.startsWith("bootible-run-")),
    );
  });
});

describe("a write on Linux", () => {
  it("starts the Linux runner as the user in Node mode, never through the Mac's prompt", async () => {
    const write = await startWrite("linux");
    await write.over();

    expect(write.ended).toEqual([{ outcome: "done", summary: "Done. The USB drive is ready." }]);
    expect(world.macLaunch).toBeNull();
    const launch = world.linuxLaunch;
    if (!launch) throw new Error("The Linux write never started its runner.");
    expect(launch.command).toBe(process.execPath);
    expect(launch.args[0]).toMatch(/linux-writer-runner\.js$/);
    expect(launch.env.ELECTRON_RUN_AS_NODE).toBe("1");
    expect(launch.job).toMatchObject({
      disk: "/dev/sdb",
      diskseq: 14,
      eraseFromPct: ERASE_FROM,
      plan: { media: "deck-provision-usb" },
    });
    await until("the run's files being removed", () => readdirSync(runsDir()).length === 0);
  });

  it("goes on to the password only when told to, and only once", async () => {
    world.holdAt = 30;
    const write = await startWrite("linux");
    await write.reached(30);
    const goFile = String(world.linuxLaunch?.job.goFile);
    expect(goFile).toMatch(/\.go$/);

    // Nothing is waiting yet, so a press does nothing.
    await continueActiveWrite();
    expect(existsSync(goFile)).toBe(false);

    const waiting = { pct: 30, message: "Ready to write", status: "waiting" };
    await appendFile(String(world.linuxLaunch?.job.progressFile), `${JSON.stringify(waiting)}\n`);
    await until("the app saying it waits", () => write.last()?.status === "waiting");
    await continueActiveWrite();
    expect(existsSync(goFile)).toBe(true);
    await rm(goFile);
    await continueActiveWrite();
    expect(existsSync(goFile)).toBe(false);

    world.holdAt = null;
    await write.over();
  });
});

afterEach(async () => {
  // Let a held stand-in go, so nothing is still writing into the folder.
  world.testOver = true;
  world.holdAt = null;
  world.answerPrompt?.();
  await pause(STEP_MS * 2);
  await rm(world.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("a slow write, left alone", () => {
  it("shows each step in order, ends as done and leaves nothing behind", async () => {
    const write = await startWrite();
    expect(await left(runsDir())).toHaveLength(1);
    await write.over();

    expect(write.ended).toEqual([{ outcome: "done", summary: "Done. The USB drive is ready." }]);
    const shown = write.events.map((e) => e.pct);
    expect(shown).toEqual([...shown].sort((a, b) => a - b));
    expect(write.last()).toMatchObject({ pct: 100, status: "done", writer: "windows-install" });
    expect(write.registry.active()).toEqual([]);

    await until("the run's files being removed", () => !existsSync(write.staged));
    expect(await left(runsDir())).toEqual([]);
    expect(await left(join(world.root, "temp"))).toEqual([]);
  }, 20_000);
});

describe("Cancel during a slow write", () => {
  it("before the erase: says the drive is untouched, and the writer never erases", async () => {
    world.holdAt = 30;
    const write = await startWrite();
    await write.reached(30);

    const answer = await write.run.cancel();
    expect(answer).toEqual({
      ok: true,
      message:
        "Stopping. This can take a few minutes. Nothing on the USB drive has been changed yet.",
    });
    expect(write.last()).toMatchObject({ pct: 30, status: "cancelling" });

    await write.over();
    expect(write.ended).toEqual([{ outcome: "cancelled", summary: "Stopped." }]);
    expect(write.last()).toMatchObject({ pct: 30, status: "cancelled", message: "Stopped." });
    expect(Math.max(...world.wrote)).toBeLessThan(ERASE_FROM);
    expect(write.registry.active()).toEqual([]);

    await until("the run's files being removed", () => !existsSync(write.staged));
    expect(await left(runsDir())).toEqual([]);
    expect(await left(join(world.root, "temp"))).toEqual([]);
  }, 20_000);

  it("after the erase: says the drive is no longer usable, and stops", async () => {
    world.holdAt = 70;
    const write = await startWrite();
    await write.reached(70);

    const answer = await cancelActiveWrite();
    expect(answer.ok).toBe(true);
    expect(answer.message).toContain("already been erased");
    expect(write.last()).toMatchObject({ pct: 70, status: "cancelling" });

    await write.over();
    expect(write.ended[0]?.outcome).toBe("cancelled");
    expect(world.wrote).not.toContain(90);
    expect(world.wrote).not.toContain(100);
    // Cancel has nothing left to stop.
    expect(await cancelActiveWrite()).toEqual({ ok: false, message: "Nothing is being written." });
  }, 20_000);

  it("at the Windows permission prompt: ends at once, and a later Yes writes nothing", async () => {
    world.promptAnswered = false;
    const write = await startWrite();
    await until("the stand-in waiting at the prompt", () => world.answerPrompt !== null);

    const answer = await write.run.cancel();
    expect(answer.ok).toBe(true);
    expect(answer.message).toContain("Nothing was written");
    expect(world.launcherKilled).toBe(true);
    await write.over();
    expect(write.ended[0]?.outcome).toBe("cancelled");

    // The flag stays, because the prompt is still open on the person's screen.
    await pause(1000);
    const flags = (await left(join(world.root, "temp"))).filter((f) => f.endsWith(".cancel"));
    expect(flags).toHaveLength(1);

    world.answerPrompt?.();
    await until("the stand-in finding the flag", () => world.wrote.length > 0);
    expect(world.wrote).toEqual([0]);
  }, 20_000);
});

describe("closing the app during a slow write", () => {
  it("asks first, names the write, and Keep running lets it finish", async () => {
    world.holdAt = 30;
    world.dialogAnswers = [0];
    const write = await startWrite();
    await write.reached(30);

    write.win.close();
    await until("the question being asked", () => world.dialogs.length === 1);
    expect(world.dialogs[0]).toMatchObject({
      message: "Writing the USB drive is still running.",
      buttons: ["Keep running", "Stop and quit"],
    });
    expect(world.dialogs[0]?.detail).toContain("Writing the USB drive (30%)");
    expect(world.dialogs[0]?.detail).toContain("The USB drive will be left half-written.");
    expect(write.win.destroyed).toBe(false);

    world.holdAt = null;
    await write.over();
    expect(write.ended[0]?.outcome).toBe("done");
    expect(write.win.destroyed).toBe(false);
    expect(world.wrote).toContain(100);
  }, 20_000);

  it("Stop and quit stops the write, and the window closes only once it has stopped", async () => {
    world.holdAt = 70;
    world.dialogAnswers = [1];
    const write = await startWrite();
    await write.reached(70);

    let runningAtClose: number | null = null;
    write.win.on("closed", () => {
      runningAtClose = write.registry.active().length;
    });
    write.win.close();
    expect(write.win.destroyed).toBe(false);

    await until("the window closing", () => write.win.destroyed);
    expect(runningAtClose).toBe(0);
    expect(write.ended).toEqual([{ outcome: "cancelled", summary: "Stopped." }]);
    expect(world.dialogs).toHaveLength(1);
    expect(world.wrote).not.toContain(90);
    expect(await left(runsDir())).toEqual([]);
  }, 20_000);

  it("a window that has gone does not stop the write or its tidying up", async () => {
    world.holdAt = 30;
    const write = await startWrite();
    await write.reached(30);

    // The window is torn down without the close guard (the process is ending).
    write.win.destroyed = true;
    const shownBefore = write.events.length;
    world.holdAt = null;
    await write.over();

    expect(write.ended[0]?.outcome).toBe("done");
    expect(write.events).toHaveLength(shownBefore);
    await until("the run's files being removed", () => !existsSync(write.staged));
    expect(await left(runsDir())).toEqual([]);
  }, 20_000);
});
