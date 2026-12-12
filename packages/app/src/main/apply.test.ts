import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ApplyProgress,
  allyExecutor,
  CHANNELS,
  formatProgressLine,
  type UsbBuildRequest,
} from "@bootible/core";
import type { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The real applyDevice (the script it writes, the hidden launcher it starts, the
// log it reads and the job it registers) against a stand-in for the elevated
// PowerShell. Nothing runs on this computer and nothing asks for permission.

type Behaviour = "done" | "declined" | "stopped";

const world = vi.hoisted(() => ({
  root: "",
  device: { id: "rog-ally", name: "ROG Ally", provisioning_models: ["on-device"] } as unknown,
  confirm: 1,
  behaviour: "done" as Behaviour,
  launches: [] as { command: string; args: string[]; options: Record<string, unknown> }[],
  /** The setup script as the launcher would have run it. */
  bootstrap: "",
}));

vi.mock("electron", () => ({
  app: { getPath: (name: string) => join(world.root, name) },
  dialog: {
    showMessageBox: vi.fn(async () => ({ response: world.confirm })),
    showSaveDialog: vi.fn(),
  },
}));

vi.mock("./registry", () => ({
  loadDeviceEntry: () => world.device,
  profileFor: (device: unknown) => (device ? { executor: allyExecutor } : null),
  targetDevice: () => world.device,
}));

vi.mock("node:child_process", () => ({
  spawn: (command: string, args: string[], options: Record<string, unknown>) => {
    world.launches.push({ command, args, options });
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
    const runnerPath = /-File "([^"]+)"/.exec(args.at(-1) ?? "")?.[1] ?? "";
    void (async () => {
      // As a real process: it ends after spawn has returned.
      await new Promise((r) => setTimeout(r, 10));
      const runner = readFileSync(runnerPath, "utf8");
      const log = /\$bootibleRunLog = '([^']+)'/.exec(runner)?.[1] ?? "";
      const bootstrap = /& '([^']+)' \*>&1/.exec(runner)?.[1] ?? "";
      world.bootstrap = readFileSync(bootstrap, "utf8");
      const line = (text: string) => appendFile(log, `${text}\r\n`);
      if (world.behaviour === "declined") {
        child.stderr.emit("data", Buffer.from("The operation was canceled by the user."));
        child.emit("exit", 1);
        return;
      }
      await line(formatProgressLine({ type: "started" }));
      await line(
        formatProgressLine({
          type: "step",
          step: { id: "prepare", label: "Get ready", status: "running" },
        }),
      );
      await line("[2026-12-13T09:00:00] winget ready");
      await line(
        formatProgressLine({
          type: "step",
          step: { id: "prepare", label: "Get ready", status: "ok" },
        }),
      );
      if (world.behaviour === "done")
        await line(formatProgressLine({ type: "end", status: "done" }));
      child.emit("exit", 0);
    })();
    return child;
  },
}));

const { applyDevice } = await import("./apply");
const { jobs } = await import("./jobs");

const req = { baseId: "full-rog", modules: [] } as unknown as UsbBuildRequest;

function window() {
  const sent: ApplyProgress[] = [];
  const win = {
    webContents: {
      isDestroyed: () => false,
      send: (channel: string, event: ApplyProgress) => {
        if (channel === CHANNELS.deviceApplyProgress) sent.push(event);
      },
    },
  } as unknown as BrowserWindow;
  return { win, sent };
}

beforeEach(async () => {
  world.root = await mkdtemp(join(tmpdir(), "bootible-apply-test-"));
  world.device = { id: "rog-ally", name: "ROG Ally", provisioning_models: ["on-device"] };
  world.confirm = 1;
  world.behaviour = "done";
  world.launches = [];
  world.bootstrap = "";
});

describe("applyDevice", () => {
  it("runs the setup hidden: no console window, elevated once, the window stays hidden", async () => {
    const { win } = window();
    await applyDevice(win, req);
    expect(world.launches).toHaveLength(1);
    const [launch] = world.launches;
    expect(launch?.command).toBe("powershell");
    expect(launch?.options.windowsHide).toBe(true);
    // stdout isn't read (the elevated setup can't write to it); stderr is.
    expect(launch?.options.stdio).toEqual(["ignore", "ignore", "pipe"]);
    const command = launch?.args.at(-1) ?? "";
    expect(command).toContain("-Verb RunAs");
    expect(command).toContain("-WindowStyle Hidden");
    expect(command).toContain("-Wait");
    expect(command).not.toContain("-NoExit");
  });

  it("lists the steps first, then reports them as they run, and ends done", async () => {
    const { win, sent } = window();
    const result = await applyDevice(win, req);
    expect(result.status).toBe("done");
    const plan = sent[0];
    expect(plan?.type).toBe("plan");
    if (plan?.type !== "plan") return;
    expect(plan.steps[0]).toEqual({ id: "prepare", label: "Get ready" });
    expect(plan.steps.at(-1)).toEqual({
      id: "restore-after",
      label: "Restore point after changes",
    });
    expect(plan.logPath).toBe(result.logPath);
    expect(sent.slice(1).map((e) => e.type)).toEqual(["started", "step", "step", "log", "end"]);
    expect(sent).toContainEqual({ type: "log", lines: ["[2026-12-13T09:00:00] winget ready"] });
    // The setup the launcher ran is the one with progress lines in it.
    expect(world.bootstrap).toContain("Start-BootibleStep 'prepare' 'Get ready'");
  });

  it("keeps the log for support, and removes the scripts (they hold the choices)", async () => {
    const { win } = window();
    const result = await applyDevice(win, req);
    expect(result.logPath?.startsWith(join(world.root, "logs"))).toBe(true);
    expect(readFileSync(result.logPath ?? "", "utf8")).toContain("winget ready");
    await new Promise((r) => setTimeout(r, 50));
    const temp = join(world.root, "temp", "bootible-apply");
    const left = existsSync(temp) ? (await import("node:fs")).readdirSync(temp) : [];
    expect(left).toEqual([]);
  });

  it("a declined permission prompt says so, and nothing ran", async () => {
    world.behaviour = "declined";
    const { win, sent } = window();
    const result = await applyDevice(win, req);
    expect(result.status).toBe("declined");
    expect(result.message).toContain("Windows permission was declined");
    expect(result.detail).toContain("canceled by the user");
    expect(sent.map((e) => e.type)).toEqual(["plan", "end"]);
  });

  it("a setup that stopped part-way is a failure, not done", async () => {
    world.behaviour = "stopped";
    const { win } = window();
    const result = await applyDevice(win, req);
    expect(result.status).toBe("failed");
    expect(result.message).toContain("stopped before it finished");
  });

  it("is registered as a job while it runs, so closing the window asks first", async () => {
    const seen: string[] = [];
    const off = jobs.subscribe((event) => seen.push(`${event.type}:${event.job.kind}`));
    const { win } = window();
    await applyDevice(win, req);
    off();
    expect(seen).toEqual(["started:device-apply", "ended:device-apply"]);
  });

  it("runs one setup at a time", async () => {
    const { win } = window();
    const first = applyDevice(win, req);
    await new Promise((r) => setTimeout(r, 20));
    expect(await applyDevice(win, req)).toMatchObject({ status: "busy" });
    expect((await first).status).toBe("done");
    expect(world.launches).toHaveLength(1);
  });

  it("changes nothing on a PC that isn't a recognised handheld, or when the confirm is cancelled", async () => {
    const { win } = window();
    world.device = null;
    expect(await applyDevice(win, req)).toEqual({ status: "blocked" });
    world.device = { id: "rog-ally", name: "ROG Ally", provisioning_models: ["on-device"] };
    world.confirm = 0;
    expect(await applyDevice(win, req)).toEqual({ status: "cancelled" });
    expect(world.launches).toEqual([]);
  });
});
