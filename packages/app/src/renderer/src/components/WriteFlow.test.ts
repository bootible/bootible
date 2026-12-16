// @vitest-environment jsdom
import type { UsbProgress, UserError, WriteStartResult } from "@bootible/core";
import { describe, expect, it, vi } from "vitest";
import type { DiskRow } from "./DiskPicker";
import { WriteFlow } from "./WriteFlow";

const flush = () => new Promise((r) => setTimeout(r, 0));
const click = (node: Element | null | undefined) =>
  node?.dispatchEvent(new Event("click", { bubbles: true }));

const sandisk: DiskRow = {
  number: 3,
  name: "SanDisk Ultra",
  sizeGb: 28.7,
  letters: "E:",
  label: "",
};
const kingston: DiskRow = {
  number: 4,
  name: "Kingston DT",
  sizeGb: 57.8,
  letters: "F:",
  label: "",
};

function mount(over: { blocked?: () => string; startResult?: WriteStartResult } = {}) {
  let disks: DiskRow[] = [sandisk, kingston];
  let resolveStart: (r: WriteStartResult) => void = () => {};
  const start = vi.fn(
    () =>
      new Promise<WriteStartResult>((resolve) => {
        resolveStart = resolve;
        if (over.startResult) resolve(over.startResult);
      }),
  );
  const cancel = vi.fn(async () => ({ ok: true }));
  let ejectResult: { ok: boolean; error?: UserError } = { ok: true };
  const eject = vi.fn(async () => ejectResult);
  const flow = WriteFlow({
    writer: "windows-install",
    mode: "number",
    fetchDisks: async () => disks,
    blocked: over.blocked,
    start,
    cancel,
    eject,
    startMessage: "Waiting for Windows permission. Choose Yes on the prompt.",
    nextSteps: "Plug it into the ROG Ally X and boot from it.",
    completionExtra: () => {
      const b = document.createElement("button");
      b.className = "find-device";
      b.textContent = "Find my device";
      return b;
    },
  });
  document.body.replaceChildren(flow.root);
  const q = <T extends HTMLElement>(sel: string) => flow.root.querySelector<T>(sel) as T;
  const ui = {
    disks: () => [...flow.root.querySelectorAll<HTMLInputElement>(".disk-radio")],
    confirm: q<HTMLInputElement>(".media-confirm input"),
    confirmText: q<HTMLElement>(".media-confirm-text"),
    why: q<HTMLElement>(".media-blocked"),
    write: q<HTMLButtonElement>(".btn-primary"),
    eject: () =>
      q<HTMLButtonElement>(".media-actions .btn-ghost, .media-complete-actions .btn-ghost"),
    ejectStatus: q<HTMLElement>(".media-eject-status"),
    panel: q<HTMLElement>(".media-progress"),
    msg: q<HTMLElement>(".media-progress-msg"),
    bar: q<HTMLProgressElement>(".media-progress-meter"),
    complete: q<HTMLElement>(".media-complete"),
  };
  const tick = (checked: boolean) => {
    ui.confirm.checked = checked;
    ui.confirm.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const progress = (
    status: UsbProgress["status"],
    pct: number,
    message: string,
    extra: Partial<UsbProgress> = {},
  ) => flow.onProgress({ status, pct, message, writer: "windows-install", ...extra });
  /** Pick the first disk, confirm, and press Write. */
  const begin = async () => {
    await flow.enter();
    ui.disks()[0]?.click();
    tick(true);
    click(ui.write);
    await flush();
  };
  return {
    flow,
    ui,
    start,
    cancel,
    eject,
    tick,
    progress,
    begin,
    resolveStart: (r: WriteStartResult) => resolveStart(r),
    setDisks: (next: DiskRow[]) => {
      disks = next;
    },
    setEject: (r: { ok: boolean; error?: UserError }) => {
      ejectResult = r;
    },
  };
}

describe("WriteFlow: before the write", () => {
  it("has nothing to write or eject until a drive is chosen, and says why", async () => {
    const m = mount();
    await m.flow.enter();
    expect(m.ui.write.disabled).toBe(true);
    expect(m.ui.eject().disabled).toBe(true);
    expect(m.ui.confirm.disabled).toBe(true);
    expect(m.ui.why.textContent).toBe("Choose a USB drive first.");
  });

  it("names the chosen drive in the erase confirmation and states the consequence", async () => {
    const m = mount();
    await m.flow.enter();
    m.ui.disks()[0]?.click();
    expect(m.ui.confirmText.textContent).toBe(
      "I understand everything on SanDisk Ultra, 28.7 GB, E: will be erased. This can't be undone.",
    );
    expect(m.ui.confirmText.querySelector("strong")?.textContent).toBe(
      "SanDisk Ultra, 28.7 GB, E:",
    );
    expect(m.ui.write.disabled).toBe(true);
    expect(m.ui.why.textContent).toBe("Tick the box to confirm the erase.");
    expect(m.ui.eject().disabled).toBe(false);
    m.tick(true);
    expect(m.ui.write.disabled).toBe(false);
    expect(m.ui.why.hidden).toBe(true);
  });

  it("unticks the confirmation and renames the drive when another is chosen", async () => {
    const m = mount();
    await m.flow.enter();
    m.ui.disks()[0]?.click();
    m.tick(true);
    m.ui.disks()[1]?.click();
    expect(m.ui.confirm.checked).toBe(false);
    expect(m.ui.write.disabled).toBe(true);
    expect(m.ui.confirmText.textContent).toContain("Kingston DT, 57.8 GB, F:");
  });

  it("Refresh with the chosen drive gone clears it, unticks and disables Write", async () => {
    const m = mount();
    await m.flow.enter();
    m.ui.disks()[0]?.click();
    m.tick(true);
    m.setDisks([kingston]);
    await m.flow.refresh();
    expect(m.ui.confirm.checked).toBe(false);
    expect(m.ui.confirm.disabled).toBe(true);
    expect(m.ui.write.disabled).toBe(true);
    expect(m.ui.eject().disabled).toBe(true);
  });

  it("stays blocked for an outside reason, shown in place", async () => {
    let reason = "Choose a Windows language first.";
    const m = mount({ blocked: () => reason });
    await m.flow.enter();
    m.ui.disks()[0]?.click();
    m.tick(true);
    expect(m.ui.write.disabled).toBe(true);
    expect(m.ui.why.textContent).toBe("Choose a Windows language first.");
    reason = "";
    m.flow.sync();
    expect(m.ui.write.disabled).toBe(false);
  });
});

describe("WriteFlow: during the write", () => {
  it("starts on the confirmed drive and locks the controls", async () => {
    const m = mount();
    await m.begin();
    expect(m.start).toHaveBeenCalledWith(sandisk, "3", true);
    expect(m.flow.running).toBe(true);
    expect(m.ui.panel.hidden).toBe(false);
    expect(m.ui.msg.textContent).toMatch(/Waiting for Windows permission/);
    expect(m.ui.write.disabled).toBe(true);
    expect(m.ui.confirm.disabled).toBe(true);
    expect(m.ui.eject().disabled).toBe(true);
    expect(m.ui.disks().every((d) => d.disabled)).toBe(true);
    click(m.ui.write);
    expect(m.start).toHaveBeenCalledTimes(1);
  });

  it("hands keyboard focus from the disabled Write button to the progress", async () => {
    const m = mount();
    await m.flow.enter();
    m.ui.disks()[0]?.click();
    m.tick(true);
    m.ui.write.focus();
    click(m.ui.write);
    await flush();
    expect(m.ui.write.disabled).toBe(true);
    expect(document.activeElement).toBe(m.ui.bar);
  });

  it("hands keyboard focus to the erase box when a write is cancelled", async () => {
    const m = mount();
    await m.begin();
    m.resolveStart({ started: true });
    m.progress("running", 10, "Copying");
    const cancel = m.flow.root.querySelector<HTMLButtonElement>(".media-progress-cancel");
    cancel?.focus();
    click(cancel);
    m.progress("cancelled", 10, "Cancelled. The USB drive was not changed.");
    expect(m.ui.confirm.checked).toBe(false);
    expect(document.activeElement).toBe(m.ui.confirm);
  });

  it("moves keyboard focus from the progress to the USB ready title", async () => {
    const m = mount();
    await m.begin();
    m.resolveStart({ started: true });
    m.progress("running", 90, "Copying");
    m.ui.bar.focus();
    m.progress("done", 100, "");
    expect(m.ui.panel.hidden).toBe(true);
    expect(document.activeElement).toBe(m.ui.complete.querySelector("h2"));
  });

  it("ignores progress meant for another writer", async () => {
    const m = mount();
    await m.begin();
    m.flow.onProgress({
      status: "running",
      pct: 80,
      message: "Deck stuff",
      writer: "deck-reimage",
    });
    expect(m.ui.msg.textContent).not.toBe("Deck stuff");
  });

  it("Cancel asks main to stop", async () => {
    const m = mount();
    await m.begin();
    m.resolveStart({ started: true });
    m.progress("running", 10, "Downloading");
    click(m.flow.root.querySelector(".media-progress-cancel"));
    expect(m.cancel).toHaveBeenCalledTimes(1);
  });

  it("entering the view again does not reset a running write", async () => {
    const m = mount();
    await m.begin();
    m.progress("running", 30, "Downloading");
    await m.flow.enter();
    expect(m.flow.running).toBe(true);
    expect(m.ui.panel.hidden).toBe(false);
    expect(m.ui.msg.textContent).toBe("Downloading");
  });
});

describe("WriteFlow: after the write", () => {
  it("a failure keeps main's message and gives the controls back, unticked", async () => {
    const m = mount();
    await m.begin();
    m.resolveStart({ started: true });
    m.progress("error", 0, "Windows permission was declined, so nothing was written.", {
      detail: "canceled by the user",
    });
    expect(m.flow.running).toBe(false);
    expect(m.ui.msg.textContent).toBe("Windows permission was declined, so nothing was written.");
    expect(m.ui.confirm.checked).toBe(false);
    expect(m.ui.confirm.disabled).toBe(false);
    expect(m.ui.write.disabled).toBe(true);
    expect(m.ui.disks().every((d) => !d.disabled)).toBe(true);
    // Retry: tick again and Write is live again, with no app restart.
    m.tick(true);
    expect(m.ui.write.disabled).toBe(false);
    click(m.ui.write);
    await flush();
    expect(m.start).toHaveBeenCalledTimes(2);
  });

  it("clears a failure with Dismiss, which starts nothing: the erase is confirmed again", async () => {
    const m = mount();
    await m.begin();
    m.resolveStart({ started: true });
    m.progress("error", 0, "The password prompt was closed, so nothing was written.");
    const dismiss = m.flow.root.querySelector<HTMLButtonElement>(".media-progress-retry");
    expect(dismiss?.textContent).toBe("Dismiss");
    click(dismiss as HTMLButtonElement);
    await flush();
    expect(m.flow.root.querySelector<HTMLElement>(".media-progress")?.hidden).toBe(true);
    expect(m.start).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(m.ui.confirm);
  });

  it("shows main's specific reason when the write never started (finding 25)", async () => {
    const m = mount({
      startResult: { started: false, error: { message: "That USB drive is no longer connected." } },
    });
    await m.begin();
    expect(m.ui.msg.textContent).toBe("That USB drive is no longer connected.");
    expect(m.flow.running).toBe(false);
  });

  it("falls back to the generic line only when main gave no reason", async () => {
    const m = mount({ startResult: { started: false } });
    await m.begin();
    expect(m.ui.msg.textContent).toBe("Couldn't start the write. Press Write again.");
  });

  it("a cancelled write gives the controls back too", async () => {
    const m = mount();
    await m.begin();
    m.progress("cancelled", 12, "Cancelled. The USB drive was not changed.");
    expect(m.flow.running).toBe(false);
    expect(m.ui.msg.textContent).toBe("Cancelled. The USB drive was not changed.");
    expect(m.ui.confirm.checked).toBe(false);
    expect(m.ui.confirm.disabled).toBe(false);
  });

  it("success shows the completion block: USB ready, next steps, Eject, find my device", async () => {
    const m = mount();
    await m.begin();
    expect(m.ui.complete.hidden).toBe(true);
    expect(m.flow.root.querySelector(".find-device")).toBeNull(); // not before a write
    m.progress("done", 100, "Done.");
    expect(m.ui.complete.hidden).toBe(false);
    expect(m.ui.complete.querySelector("h2")?.textContent).toBe("USB ready");
    expect(m.ui.complete.textContent).toContain("Plug it into the ROG Ally X and boot from it.");
    expect(m.ui.complete.querySelector(".find-device")).not.toBeNull();
    expect(m.ui.complete.querySelector(".media-complete-actions .btn-ghost")?.textContent).toBe(
      "Eject",
    );
    const ejects = [...m.flow.root.querySelectorAll("button")].filter(
      (b) => b.textContent === "Eject",
    );
    expect(ejects).toHaveLength(1); // one Eject, not two
    expect(m.ui.panel.hidden).toBe(true);
    // Ready for another stick: unticked, Write waits for a fresh confirmation.
    expect(m.ui.confirm.checked).toBe(false);
    expect(m.ui.write.disabled).toBe(true);
    expect(m.ui.eject().disabled).toBe(false);
  });

  it("Eject reports in its own status line, and a failure says what to do", async () => {
    const m = mount();
    await m.flow.enter();
    m.ui.disks()[0]?.click();
    m.setEject({ ok: false });
    click(m.ui.eject());
    expect(m.ui.ejectStatus.textContent).toBe("Ejecting…");
    await flush();
    expect(m.eject).toHaveBeenCalledWith(sandisk, "3");
    expect(m.ui.ejectStatus.textContent).toMatch(/Couldn't eject\. Close any windows/);
    m.setEject({ ok: true });
    m.setDisks([kingston]); // the ejected drive leaves the list
    click(m.ui.eject());
    await flush();
    await flush();
    expect(m.ui.ejectStatus.textContent).toBe("Ejected. It is safe to unplug the drive.");
    expect(m.ui.eject().disabled).toBe(true);
  });

  it("entering the view resets a finished block", async () => {
    const m = mount();
    await m.begin();
    m.progress("done", 100, "Done.");
    await m.flow.enter();
    expect(m.ui.complete.hidden).toBe(true);
    expect(m.ui.panel.hidden).toBe(true);
    expect(m.ui.confirm.checked).toBe(false);
    expect(m.flow.root.querySelector(".media-actions .btn-ghost")).not.toBeNull();
  });
});
