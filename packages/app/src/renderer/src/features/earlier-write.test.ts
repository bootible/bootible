// @vitest-environment jsdom
import type { EarlierWrite } from "@bootible/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type EarlierWriteApi, earlierWriteView, watchEarlierWrite } from "./earlier-write";

const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

const running: EarlierWrite = {
  label: "Writing the SteamOS USB drive (Test Stick 32 GB)",
  pct: 54.6,
  status: "running",
  message: "Flashing recovery image",
};

function mount(states: (EarlierWrite | null)[]) {
  const host = document.createElement("div");
  host.hidden = true;
  document.body.append(host);
  let i = 0;
  const api: EarlierWriteApi = {
    earlierWrite: vi.fn(async () => states[Math.min(i++, states.length - 1)] ?? null),
    dismissEarlierWrite: vi.fn(async () => {}),
    cancelWrite: vi.fn(async () => ({ ok: true, message: "Stopping." })),
    continueWrite: vi.fn(async () => {}),
  };
  watchEarlierWrite(host, api);
  return { host, api };
}

describe("earlierWriteView", () => {
  it("says a running write is still running, how far, and offers to stop it", () => {
    const view = earlierWriteView(running);
    expect(view.text).toBe(
      "Writing the SteamOS USB drive (Test Stick 32 GB) was still running when bootible was closed, and it is still running (55%). Leave the USB drive plugged in.",
    );
    expect(view.action).toBe("stop");
    expect(view.kind).toBe("warning");
  });

  it("treats a stalled write as still running", () => {
    expect(earlierWriteView({ ...running, status: "stalled" }).action).toBe("stop");
  });

  it("says why the password is needed when the write waits for it, with Continue", async () => {
    const waiting: EarlierWrite = { ...running, status: "waiting", message: "Ready to write" };
    const { host, api } = mount([waiting]);
    await flush();
    expect(host.textContent).toContain("needs your password");
    const button = host.querySelector("button");
    expect(button?.textContent).toBe("Continue");
    button?.click();
    expect(api.continueWrite).toHaveBeenCalledTimes(1);
  });

  it("shows the stopping message with no button while it stops", () => {
    const view = earlierWriteView({ ...running, status: "cancelling", message: "Stopping." });
    expect(view.text).toContain("Stopping.");
    expect(view.action).toBeNull();
  });

  it.each([
    ["done", "success", "finished after bootible was closed"],
    ["error", "error", "failed after bootible was closed"],
    ["cancelled", "info", "What happened."],
  ] as const)("holds a %s result until it is dismissed", (status, kind, words) => {
    const view = earlierWriteView({ ...running, status, message: "What happened." });
    expect(view.kind).toBe(kind);
    expect(view.text).toContain(words);
    expect(view.text).toContain("What happened.");
    expect(view.action).toBe("dismiss");
  });
});

describe("watchEarlierWrite", () => {
  it("stays hidden when there is no earlier write", async () => {
    const { host } = mount([null]);
    await flush();
    expect(host.hidden).toBe(true);
    expect(host.childElementCount).toBe(0);
  });

  it("shows a running write with a Stop button, as a polite status", async () => {
    const { host } = mount([running]);
    await flush();
    expect(host.hidden).toBe(false);
    expect(host.getAttribute("role")).toBe("status");
    expect(host.textContent).toContain("it is still running (55%)");
    expect(host.querySelector("button")?.textContent).toBe("Stop the write");
  });

  it("asks the write to stop when Stop is pressed, then shows what comes back", async () => {
    const stopping: EarlierWrite = { ...running, status: "cancelling", message: "Stopping." };
    const { host, api } = mount([running, stopping]);
    await flush();
    host.querySelector("button")?.click();
    await flush();
    await flush();
    expect(api.cancelWrite).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("Stopping.");
    expect(host.querySelector("button")).toBeNull();
  });

  it("holds the result, and hides once it is dismissed", async () => {
    const done: EarlierWrite = { ...running, pct: 100, status: "done", message: "USB ready." };
    const { host, api } = mount([done, null]);
    await flush();
    expect(host.textContent).toContain("USB ready.");
    host.querySelector("button")?.click();
    await flush();
    await flush();
    expect(api.dismissEarlierWrite).toHaveBeenCalledOnce();
    expect(host.hidden).toBe(true);
  });

  it("keeps checking while the write runs, and stops once it is over", async () => {
    vi.useFakeTimers();
    const done: EarlierWrite = { ...running, pct: 100, status: "done", message: "USB ready." };
    const { host, api } = mount([running, running, done]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(host.textContent).toContain("USB ready.");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.earlierWrite).toHaveBeenCalledTimes(3);
  });

  it("shows nothing when the check itself fails", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    watchEarlierWrite(host, {
      earlierWrite: async () => {
        throw new Error("no");
      },
      dismissEarlierWrite: async () => {},
      cancelWrite: async () => ({ ok: false, message: "" }),
      continueWrite: async () => {},
    });
    await flush();
    expect(host.hidden).toBe(true);
  });
});
