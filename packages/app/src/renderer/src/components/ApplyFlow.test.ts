// @vitest-environment jsdom
import type { ApplyDeviceResult, ApplyProgress } from "@bootible/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ApplyApi, ApplyFlow, type ApplyFlowOptions } from "./ApplyFlow";

const flush = () => new Promise((r) => setTimeout(r, 0));

const PLAN: ApplyProgress = {
  type: "plan",
  steps: [
    { id: "prepare", label: "Get ready" },
    { id: "module:power", label: "Power & thermals" },
    { id: "module:ssh-key", label: "SSH access" },
    { id: "apps", label: "Install your apps" },
  ],
  logPath: "C:\\Users\\me\\AppData\\Roaming\\bootible\\logs\\apply.log",
};

/** A stand-in for main: events are sent by the test, and the run ends when the
 *  test says so. Like main, a run with a log sends "end" after its result. */
function fakeApi() {
  let listener: ((e: ApplyProgress) => void) | null = null;
  let end: ((r: ApplyDeviceResult) => void) | null = null;
  const api: ApplyApi = {
    apply: vi.fn(
      () =>
        new Promise<ApplyDeviceResult>((resolve) => {
          end = resolve;
        }),
    ),
    onProgress: vi.fn((cb) => {
      listener = cb;
      return () => {
        listener = null;
      };
    }),
    openPath: vi.fn(async () => ""),
  };
  return {
    api,
    send: (e: ApplyProgress) => listener?.(e),
    finish: async (r: ApplyDeviceResult) => {
      end?.(r);
      await flush();
      if (r.logPath) listener?.({ type: "end" });
      await flush();
    },
    /** Only the result: main's last events never arrive. */
    result: (r: ApplyDeviceResult) => end?.(r),
    get listening() {
      return listener !== null;
    },
  };
}

function mount(over: Partial<ApplyFlowOptions> = {}) {
  const fake = fakeApi();
  const onRunningChange = vi.fn();
  const flow = ApplyFlow({
    api: () => fake.api,
    actionLabel: "Apply now",
    deviceName: () => "ROG Ally",
    waitingMessage: () => "Waiting for Windows permission. Choose Yes.",
    onRunningChange,
    ...over,
  });
  document.body.replaceChildren(flow.root);
  const $ = <T extends Element = HTMLElement>(css: string) => flow.root.querySelector<T>(css);
  const row = (id: string) => $(`[data-step="${id}"]`) as HTMLElement;
  const press = async () => {
    $<HTMLButtonElement>(".btn-primary")?.click();
    await flush();
  };
  return { flow, fake, onRunningChange, $, row, press };
}

afterEach(() => document.body.replaceChildren());

describe("ApplyFlow", () => {
  it("is disabled in place, with the reason, where it can't run", async () => {
    const m = mount({ unavailable: async () => "bootible isn't running on a supported handheld." });
    await m.flow.enter();
    expect(m.$<HTMLButtonElement>(".btn-primary")?.disabled).toBe(true);
    expect(m.$(".media-unavailable")?.textContent).toContain("supported handheld");
    await m.press();
    expect(m.fake.api.apply).not.toHaveBeenCalled();
  });

  it("lists every step as waiting and says Windows asks for permission", async () => {
    const m = mount();
    await m.press();
    expect(m.onRunningChange).toHaveBeenCalledWith(true);
    expect(m.$<HTMLButtonElement>(".btn-primary")?.disabled).toBe(true);
    m.fake.send(PLAN);
    expect([...m.flow.root.querySelectorAll(".step-row")].map((r) => r.textContent)).toEqual([
      "To doGet readyShow details for Get ready",
      "To doPower & thermalsShow details for Power & thermals",
      "To doSSH accessShow details for SSH access",
      "To doInstall your appsShow details for Install your apps",
    ]);
    expect(m.$(".media-progress-msg")?.textContent).toBe(
      "Waiting for Windows permission. Choose Yes.",
    );
    // No console: the log is folded away in the app, and the file can be opened.
    expect(m.$<HTMLDetailsElement>(".apply-log-details")?.open).toBe(false);
    m.$<HTMLButtonElement>(".apply-log-open")?.click();
    expect(m.fake.api.openPath).toHaveBeenCalledWith(PLAN.logPath);
  });

  it("shows each step's state as it runs: running, done, skipped with the reason, failed with the reason", async () => {
    const m = mount();
    await m.press();
    m.fake.send(PLAN);
    m.fake.send({ type: "started" });
    m.fake.send({ type: "step", step: { id: "prepare", label: "Get ready", status: "running" } });
    expect(m.row("prepare").dataset.status).toBe("running");
    expect(m.row("prepare").getAttribute("aria-current")).toBe("step");
    expect(m.$(".media-progress-msg")?.textContent).toBe("Step 1 of 4: Get ready");
    m.fake.send({ type: "step", step: { id: "prepare", label: "Get ready", status: "ok" } });
    m.fake.send({
      type: "step",
      step: {
        id: "module:ssh-key",
        label: "SSH access",
        status: "skipped",
        detail: "no SSH public key provided",
      },
    });
    m.fake.send({
      type: "step",
      step: {
        id: "module:power",
        label: "Power & thermals",
        status: "failed",
        detail: "powercfg /x\nexit code 5",
      },
    });
    expect(m.row("prepare").dataset.status).toBe("ok");
    expect(m.row("module:ssh-key").dataset.status).toBe("skipped");
    expect(m.row("module:ssh-key").querySelector(".step-reason")?.textContent).toBe(
      "No SSH public key provided",
    );
    const failed = m.row("module:power");
    expect(failed.dataset.status).toBe("failed");
    // Plain words as the message; the raw text only behind "Show details".
    expect(failed.querySelector(".step-reason")?.textContent).toBe(
      "This step failed. The other steps carried on.",
    );
    expect(failed.querySelector(".media-progress-raw")?.textContent).toBe(
      "powercfg /x\nexit code 5",
    );
    expect((failed.querySelector(".media-progress-details") as HTMLElement).hidden).toBe(false);
    expect(m.$<HTMLProgressElement>(".media-progress-meter")?.value).toBe(75);
  });

  it("puts the setup's output in the log panel, not on screen as a console", async () => {
    const m = mount();
    await m.press();
    m.fake.send(PLAN);
    m.fake.send({ type: "log", lines: ["[09:00] winget ready", "ERROR: Access is denied."] });
    expect(m.$(".apply-log-text")?.textContent).toBe(
      "[09:00] winget ready\nERROR: Access is denied.",
    );
    expect(m.$<HTMLElement>(".apply-log")?.hidden).toBe(false);
    m.fake.send({ type: "log", lines: Array.from({ length: 600 }, (_, i) => `line ${i}`) });
    const kept = m.$(".apply-log-text")?.textContent?.split("\n") ?? [];
    expect(kept).toHaveLength(500);
    expect(kept.at(-1)).toBe("line 599");
  });

  it("ends in the completion panel when every step went through", async () => {
    const m = mount();
    await m.press();
    m.fake.send(PLAN);
    for (const id of ["prepare", "module:power", "apps"]) {
      m.fake.send({ type: "step", step: { id, label: id, status: "ok" } });
    }
    m.fake.send({
      type: "step",
      step: { id: "module:ssh-key", label: "SSH access", status: "skipped", detail: "no key" },
    });
    await m.fake.finish({ status: "done", logPath: PLAN.logPath });
    expect(m.onRunningChange).toHaveBeenLastCalledWith(false);
    expect(m.fake.listening).toBe(false);
    const complete = m.$(".media-complete") as HTMLElement;
    expect(complete.hidden).toBe(false);
    expect(complete.dataset.tone).toBe("success");
    expect(complete.querySelector(".media-complete-title")?.textContent).toBe(
      "Your ROG Ally is set up",
    );
    expect(complete.textContent).toContain("Restart your ROG Ally");
    expect(m.$<HTMLElement>(".media-progress")?.hidden).toBe(true);
    expect(m.$<HTMLButtonElement>(".btn-primary")?.disabled).toBe(false);
  });

  it("says plainly when some steps didn't work, and is not shown as a success", async () => {
    const m = mount();
    await m.press();
    m.fake.send(PLAN);
    m.fake.send({
      type: "step",
      step: {
        id: "module:power",
        label: "Power & thermals",
        status: "failed",
        detail: "exit code 5",
      },
    });
    await m.fake.finish({ status: "done", logPath: PLAN.logPath });
    const complete = m.$(".media-complete") as HTMLElement;
    expect(complete.dataset.tone).toBe("attention");
    expect(complete.querySelector(".media-complete-title")?.textContent).toBe(
      "Setup finished, 1 step didn't work",
    );
    expect(complete.textContent).toContain("show the full log");
  });

  it("counts steps that arrive after the result: it waits for the run's end", async () => {
    const m = mount();
    await m.press();
    m.fake.send(PLAN);
    m.fake.result({ status: "done", logPath: PLAN.logPath });
    await flush();
    expect(m.$<HTMLElement>(".media-complete")?.hidden).toBe(true);
    m.fake.send({
      type: "step",
      step: { id: "module:power", label: "Power & thermals", status: "failed", detail: "x" },
    });
    m.fake.send({ type: "end" });
    await flush();
    expect(m.$(".media-complete-title")?.textContent).toBe("Setup finished, 1 step didn't work");
    expect(m.fake.listening).toBe(false);
  });

  it("does not wait for ever when the run's end never arrives", async () => {
    const m = mount();
    await m.press();
    m.fake.send(PLAN);
    vi.useFakeTimers();
    try {
      m.fake.result({ status: "done", logPath: PLAN.logPath });
      await vi.advanceTimersByTimeAsync(2000);
    } finally {
      vi.useRealTimers();
    }
    await flush();
    expect(m.$(".media-complete-title")?.textContent).toBe("Your ROG Ally is set up");
    expect(m.onRunningChange).toHaveBeenLastCalledWith(false);
  });

  it("a setup that stopped part-way: a failure with the reason, the step it was in marked, Try again", async () => {
    const m = mount();
    await m.press();
    m.fake.send(PLAN);
    m.fake.send({ type: "step", step: { id: "prepare", label: "Get ready", status: "ok" } });
    m.fake.send({
      type: "step",
      step: { id: "module:power", label: "Power & thermals", status: "running" },
    });
    await m.fake.finish({
      status: "failed",
      message: "The setup stopped before it finished.",
      detail: "Out of memory",
      logPath: PLAN.logPath,
    });
    expect(m.$(".media-progress")?.getAttribute("data-state")).toBe("failed");
    expect(m.$(".media-progress-msg")?.textContent).toBe("The setup stopped before it finished.");
    expect(m.$(".media-progress > .media-progress-details .media-progress-raw")?.textContent).toBe(
      "Out of memory",
    );
    expect(m.row("module:power").dataset.status).toBe("failed");
    expect(m.row("module:power").querySelector(".step-reason")?.textContent).toBe(
      "The setup stopped during this step.",
    );
    // Steps it never reached stay waiting: they were not tried, so they did not fail.
    expect(m.row("apps").dataset.status).toBe("todo");
    expect((m.$(".media-complete") as HTMLElement).hidden).toBe(true);
    m.$<HTMLButtonElement>(".media-progress-retry")?.click();
    await flush();
    expect(m.fake.api.apply).toHaveBeenCalledTimes(2);
  });

  it("a declined permission prompt says what to do, and changes nothing", async () => {
    const m = mount();
    await m.press();
    m.fake.send(PLAN);
    await m.fake.finish({
      status: "declined",
      message:
        "Windows permission was declined, so nothing was changed. Press Apply now and choose Yes.",
    });
    expect(m.$(".media-progress-msg")?.textContent).toContain("Windows permission was declined");
    expect(m.row("prepare").dataset.status).toBe("todo");
  });

  it("a refused device is its own warning, never the completion panel; a cancelled confirm shows nothing", async () => {
    const m = mount();
    await m.press();
    await m.fake.finish({ status: "blocked" });
    const block = m.$(".media-state") as HTMLElement;
    expect(block.dataset.state).toBe("blocked");
    expect(block.querySelector(".icon-warning")).not.toBeNull();
    expect((m.$(".media-complete") as HTMLElement).hidden).toBe(true);

    await m.press();
    expect(m.$(".media-state")).toBeNull();
    await m.fake.finish({ status: "cancelled" });
    expect(m.$<HTMLElement>(".media-progress")?.hidden).toBe(true);
    expect((m.$(".media-complete") as HTMLElement).hidden).toBe(true);
  });

  it("outside the app, says it only works there", async () => {
    const m = mount({ api: () => undefined });
    await m.press();
    expect(m.$(".media-progress-msg")?.textContent).toBe(
      "Applying only works inside the bootible app.",
    );
    expect(m.onRunningChange).not.toHaveBeenCalled();
  });
});
