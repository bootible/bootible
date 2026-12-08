import { describe, expect, it, vi } from "vitest";
import {
  busyReason,
  createJobRegistry,
  describeActiveJobs,
  type JobEvent,
  notificationText,
  taskbarProgress,
  waitForIdle,
} from "./jobs";

describe("notificationText", () => {
  const job = { label: "Writing the USB drive (SanDisk 32 GB)" };

  it("says what finished and points back to the app", () => {
    expect(notificationText(job, "done", "ignored")).toEqual({
      title: "bootible has finished",
      body: "Writing the USB drive (SanDisk 32 GB) is done. Open bootible for the next step.",
    });
  });

  it("carries the mapped failure message, or a fallback", () => {
    expect(notificationText(job, "failed", "Windows permission was declined.")?.body).toBe(
      "Writing the USB drive (SanDisk 32 GB) failed. Windows permission was declined.",
    );
    expect(notificationText(job, "failed")?.body).toMatch(/Open bootible to see what went wrong/);
  });

  it("stays quiet for a cancel", () => {
    expect(notificationText(job, "cancelled")).toBeNull();
  });
});

describe("job registry", () => {
  it("tracks a job from begin to end and tells subscribers", () => {
    const reg = createJobRegistry();
    const events: JobEvent["type"][] = [];
    const counts: number[] = [];
    reg.subscribe((e, active) => {
      events.push(e.type);
      counts.push(active.length);
    });
    const r = reg.begin({ kind: "usb-write", label: "Writing the USB drive (SanDisk 32 GB)" });
    if (!r.ok) throw new Error("refused");
    expect(reg.active().map((j) => j.label)).toEqual(["Writing the USB drive (SanDisk 32 GB)"]);
    r.job.progress(40);
    expect(reg.active()[0]?.pct).toBe(40);
    r.job.relabel("Writing the USB drive (Kingston 64 GB)");
    expect(reg.active()[0]?.label).toBe("Writing the USB drive (Kingston 64 GB)");
    r.job.end("done");
    expect(reg.active()).toEqual([]);
    expect(events).toEqual(["started", "progress", "progress", "ended"]);
    expect(counts).toEqual([1, 1, 1, 0]);
  });

  it("refuses a second disk job and names the one running", () => {
    const reg = createJobRegistry();
    const first = reg.begin({ kind: "usb-write", label: "Writing the USB drive (SanDisk 32 GB)" });
    expect(first.ok).toBe(true);
    for (const kind of ["usb-write", "deck-provision", "deck-reimage", "usb-format"] as const) {
      const second = reg.begin({ kind, label: "Another write" });
      expect(second).toEqual({
        ok: false,
        reason: busyReason({ label: "Writing the USB drive (SanDisk 32 GB)" }),
      });
    }
    expect(reg.active()).toHaveLength(1);
  });

  it("lets a non-disk job run beside a disk job, and a new disk job after the first ends", () => {
    const reg = createJobRegistry();
    const write = reg.begin({ kind: "deck-reimage", label: "Writing SteamOS" });
    const host = reg.begin({ kind: "host-install", label: "Installing Sunshine on this PC" });
    expect(write.ok && host.ok).toBe(true);
    expect(reg.active()).toHaveLength(2);
    if (write.ok) write.job.end("failed");
    expect(reg.begin({ kind: "usb-write", label: "Next" }).ok).toBe(true);
  });

  it("ends once: later end and progress calls are ignored", () => {
    const reg = createJobRegistry();
    const seen = vi.fn();
    const r = reg.begin({ kind: "android-apply", label: "Setting up the AYN Thor" });
    if (!r.ok) throw new Error("refused");
    reg.subscribe(seen);
    r.job.end("cancelled", "stopped");
    r.job.end("done");
    r.job.progress(90);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0]?.[0]).toMatchObject({ type: "ended", outcome: "cancelled" });
    expect(r.job.ended).toBe(true);
  });

  it("clamps progress and skips repeats", () => {
    const reg = createJobRegistry();
    const r = reg.begin({ kind: "usb-write", label: "x" });
    if (!r.ok) throw new Error("refused");
    const seen = vi.fn();
    reg.subscribe(seen);
    r.job.progress(150);
    r.job.progress(150);
    r.job.progress(Number.NaN);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(reg.active()[0]?.pct).toBe(100);
  });

  it("cancelAll asks every stoppable job to stop and leaves the rest alone", async () => {
    const reg = createJobRegistry();
    const cancel = vi.fn();
    reg.begin({ kind: "usb-write", label: "a", cancel });
    reg.begin({ kind: "host-install", label: "b" });
    reg.begin({
      kind: "android-apply",
      label: "c",
      cancel: () => Promise.reject(new Error("can't stop")),
    });
    await reg.cancelAll(); // one job failing to stop doesn't block the others
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(reg.active()).toHaveLength(3); // a job only leaves when it ends itself
  });

  it("unsubscribes", () => {
    const reg = createJobRegistry();
    const seen = vi.fn();
    const off = reg.subscribe(seen);
    off();
    reg.begin({ kind: "usb-write", label: "x" });
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("describeActiveJobs", () => {
  it("names each job, its progress and what quitting does", () => {
    expect(
      describeActiveJobs([
        {
          label: "Writing the USB drive (SanDisk 32 GB)",
          pct: 41.6,
          quitNote: "It will stop at the next safe point.",
        },
        { label: "Installing Sunshine on this PC" },
      ]),
    ).toBe(
      "• Writing the USB drive (SanDisk 32 GB) (42%)\n   It will stop at the next safe point.\n• Installing Sunshine on this PC",
    );
  });
});

describe("taskbarProgress", () => {
  it("is null with no jobs, indeterminate with unmeasured jobs, else the first known fraction", () => {
    expect(taskbarProgress([])).toBeNull();
    expect(taskbarProgress([{}])).toBe("indeterminate");
    expect(taskbarProgress([{}, { pct: 25 }])).toBe(0.25);
    expect(taskbarProgress([{ pct: 0 }])).toBe(0);
  });
});

describe("waitForIdle", () => {
  const spec = { kind: "usb-write", label: "Writing the USB drive" } as const;

  it("is true at once when nothing is running", async () => {
    expect(await waitForIdle(createJobRegistry(), 1000)).toBe(true);
  });

  it("is true as soon as the last job ends", async () => {
    vi.useFakeTimers();
    const registry = createJobRegistry();
    const begun = registry.begin(spec);
    if (!begun.ok) throw new Error("not begun");
    const waiting = waitForIdle(registry, 30_000);
    await vi.advanceTimersByTimeAsync(5000);
    begun.job.end("cancelled");
    expect(await waiting).toBe(true);
    vi.useRealTimers();
  });

  it("is false when a job is still running after the wait", async () => {
    vi.useFakeTimers();
    const registry = createJobRegistry();
    registry.begin(spec);
    const waiting = waitForIdle(registry, 30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await waiting).toBe(false);
    vi.useRealTimers();
  });
});
