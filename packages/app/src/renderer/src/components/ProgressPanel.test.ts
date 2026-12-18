// @vitest-environment jsdom
import type { UsbProgress } from "@bootible/core";
import { describe, expect, it, vi } from "vitest";
import { ProgressPanel, splitCount } from "./ProgressPanel";

const click = (node: Element | null) => node?.dispatchEvent(new Event("click", { bubbles: true }));
const ev = (status: UsbProgress["status"], pct: number, message: string, detail?: string) => ({
  status,
  pct,
  message,
  ...(detail ? { detail } : {}),
});

function mount() {
  const onCancel = vi.fn();
  const onRetry = vi.fn();
  const onContinue = vi.fn();
  const panel = ProgressPanel({ onCancel, onRetry, onContinue, label: "Writing the USB drive" });
  document.body.replaceChildren(panel.root);
  const q = <T extends HTMLElement>(sel: string) => panel.root.querySelector<T>(sel) as T;
  return {
    panel,
    onCancel,
    onRetry,
    onContinue,
    go: () => panel.root.querySelector<HTMLButtonElement>(".media-progress-continue"),
    spinner: q<HTMLElement>(".status-spinner"),
    msg: q<HTMLElement>(".media-progress-msg"),
    bar: q<HTMLProgressElement>("progress"),
    pct: q<HTMLElement>(".media-progress-pct"),
    count: q<HTMLElement>(".media-progress-count"),
    note: q<HTMLElement>(".media-progress-note"),
    details: q<HTMLDetailsElement>("details"),
    cancel: q<HTMLButtonElement>(".media-progress-cancel"),
    retry: q<HTMLButtonElement>(".media-progress-retry"),
  };
}

describe("ProgressPanel", () => {
  it("starts hidden and idle", () => {
    const m = mount();
    expect(m.panel.root.hidden).toBe(true);
    expect(m.panel.state).toBe("idle");
  });

  it("is a real progress element with a polite live message", () => {
    const m = mount();
    expect(m.bar.tagName).toBe("PROGRESS");
    expect(m.bar.max).toBe(100);
    expect(m.bar.getAttribute("aria-label")).toBe("Writing the USB drive");
    expect(m.msg.getAttribute("aria-live")).toBe("polite");
  });

  it("shows a running step with its percentage and a Cancel button", () => {
    const m = mount();
    m.panel.update(ev("running", 42, "Resolving the WiFi driver..."));
    expect(m.panel.root.hidden).toBe(false);
    expect(m.panel.root.dataset.state).toBe("running");
    expect(m.msg.textContent).toBe("Resolving the WiFi driver...");
    expect(m.bar.value).toBe(42);
    expect(m.pct.textContent).toBe("42%");
    expect(m.cancel.hidden).toBe(false);
    expect(m.cancel.disabled).toBe(false);
    expect(m.retry.hidden).toBe(true);
    expect(m.note.textContent).toMatch(/Keep bootible open/);
  });

  it("is indeterminate until there is something to measure", () => {
    const m = mount();
    m.panel.update(ev("running", 0, "Waiting for Windows permission"));
    expect(m.bar.hasAttribute("value")).toBe(false);
    expect(m.pct.textContent).toBe("");
  });

  it("keeps a download's running count out of the announced line", () => {
    const m = mount();
    m.panel.update(ev("running", 10, "Downloading Windows 11 ISO -- 1.2 / 5.6 GB"));
    expect(m.msg.textContent).toBe("Downloading Windows 11 ISO");
    expect(m.count.textContent).toBe("1.2 / 5.6 GB");
    const before = m.msg.firstChild;
    m.panel.update(ev("running", 11, "Downloading Windows 11 ISO -- 1.4 / 5.6 GB"));
    expect(m.count.textContent).toBe("1.4 / 5.6 GB");
    expect(m.msg.firstChild).toBe(before); // the live region wasn't rewritten
  });

  it("shows activity while it works, and none once it has ended", () => {
    const m = mount();
    m.panel.update(ev("running", 39, "Unzipping the image: 2.1 of 7.9 GB"));
    expect(m.spinner.hidden).toBe(false);
    expect(m.msg.textContent).toBe("Unzipping the image");
    expect(m.count.textContent).toBe("2.1 of 7.9 GB");
    m.panel.update(ev("done", 100, "Done"));
    expect(m.spinner.hidden).toBe(true);
  });

  it("explains the password before it is asked for, and goes on only on Continue", () => {
    const m = mount();
    m.panel.update(ev("running", 45, "Unzipping the image"));
    expect(m.go()).toBeNull();
    m.panel.update(ev("waiting", 46, "Ready to write. Your password is needed next"));
    const go = m.go();
    expect(go?.textContent).toBe("Continue");
    expect(m.cancel.disabled).toBe(false);
    expect(m.spinner.hidden).toBe(true);
    expect(m.note.textContent).toContain("write-usb-drive.sh");
    expect(m.note.textContent).toContain("bootible never sees your password");
    click(go);
    click(go);
    expect(m.onContinue).toHaveBeenCalledTimes(1);
    expect(m.go()).toBeNull();
    expect(m.panel.state).toBe("running");
  });

  it("can be cancelled instead of giving the password", () => {
    const m = mount();
    m.panel.update(ev("waiting", 46, "Ready to write"));
    click(m.cancel);
    expect(m.onCancel).toHaveBeenCalledTimes(1);
    expect(m.go()).toBeNull();
  });

  it("shows no part-filled bar while it waits for Continue", () => {
    const m = mount();
    const row = m.bar.closest<HTMLElement>(".media-progress-bar");
    m.panel.update(ev("running", 45, "Unzipping the image"));
    expect(row?.hidden).toBe(false);
    m.panel.update(ev("waiting", 46, "Ready to write"));
    expect(row?.hidden).toBe(true);
    click(m.go());
    expect(row?.hidden).toBe(false);
  });

  it("shows a stalled warning but keeps the step and the Cancel button", () => {
    const m = mount();
    m.panel.update(ev("running", 55, "Copying Windows media"));
    m.panel.update(ev("stalled", 55, "No progress for 10 minutes. It is still running."));
    expect(m.panel.state).toBe("stalled");
    expect(m.msg.textContent).toBe("Copying Windows media");
    expect(m.note.textContent).toMatch(/No progress for 10 minutes/);
    expect(m.cancel.disabled).toBe(false);
    m.panel.update(ev("running", 88, "Staging the WiFi driver"));
    expect(m.panel.state).toBe("running");
  });

  it("Cancel calls back once, disables itself and says it is stopping", () => {
    const m = mount();
    m.panel.update(ev("running", 12, "Downloading"));
    click(m.cancel);
    click(m.cancel);
    expect(m.onCancel).toHaveBeenCalledTimes(1);
    expect(m.panel.state).toBe("cancelling");
    expect(m.cancel.disabled).toBe(true);
    expect(m.cancel.textContent).toBe("Stopping…");
    m.panel.update(
      ev("cancelling", 12, "Stopping. Nothing on the USB drive has been changed yet."),
    );
    expect(m.note.textContent).toMatch(/Nothing on the USB drive/);
  });

  it("a failure shows the message, the raw text behind a disclosure, and Try again", () => {
    const m = mount();
    m.panel.update(ev("running", 50, "Erasing"));
    m.panel.update(
      ev("error", 50, "Windows blocked access to the drive.", "Access to the path is denied."),
    );
    expect(m.panel.state).toBe("failed");
    expect(m.msg.textContent).toBe("Windows blocked access to the drive.");
    expect(m.details.hidden).toBe(false);
    expect(m.details.open).toBe(false);
    expect(m.details.querySelector("summary")?.textContent).toBe("Show details");
    expect(m.details.querySelector("pre")?.textContent).toBe("Access to the path is denied.");
    expect(m.cancel.hidden).toBe(true);
    expect(m.retry.hidden).toBe(false);
    click(m.retry);
    expect(m.onRetry).toHaveBeenCalledTimes(1);
  });

  it("hides the disclosure when there is no raw text", () => {
    const m = mount();
    m.panel.update(ev("error", 0, "Windows permission was declined, so nothing was written."));
    expect(m.details.hidden).toBe(true);
  });

  it("an error with a page to go to shows it as a link beside Try again", () => {
    const m = mount();
    const link = m.panel.root.querySelector<HTMLAnchorElement>(".media-progress-link");
    expect(link?.hidden).toBe(true);
    m.panel.update(ev("running", 3, "Asking Microsoft for a download link"));
    m.cancel.focus();
    m.panel.update({
      ...ev("error", 3, "Microsoft refused to give bootible a download link.", "Sentinel"),
      link: { label: "Open Microsoft's download page", url: "https://example.test/windows11" },
    });
    expect(link?.hidden).toBe(false);
    expect(link?.textContent).toBe("Open Microsoft's download page");
    expect(link?.getAttribute("href")).toBe("https://example.test/windows11");
    expect(link?.target).toBe("_blank");
    expect(m.retry.hidden).toBe(false);
    expect(document.activeElement).toBe(link);

    // The next failure has no page: the link goes, and so does where it pointed.
    m.panel.update(ev("error", 3, "It failed."));
    expect(link?.hidden).toBe(true);
    expect(link?.hasAttribute("href")).toBe(false);
    m.panel.update({
      ...ev("error", 3, "Refused again."),
      link: { label: "Open Microsoft's download page", url: "https://example.test/windows11" },
    });
    m.panel.reset();
    expect(link?.hidden).toBe(true);
  });

  it("offers to reopen bootible only beside a link whose change needs it", async () => {
    const onReopen = vi.fn(async () => "Something is still running.");
    const panel = ProgressPanel({ onRetry: vi.fn(), onReopen });
    const reopen = panel.root.querySelector<HTMLButtonElement>(".media-progress-reopen");
    const page = { label: "Open settings", url: "https://example.test/settings" };
    expect(reopen?.hidden).toBe(true);
    panel.update({ ...ev("error", 0, "Refused."), link: page });
    expect(reopen?.hidden).toBe(true);
    panel.update({ ...ev("error", 0, "Needs access."), link: { ...page, reopen: true } });
    expect(reopen?.hidden).toBe(false);
    expect(reopen?.textContent).toBe("Reopen bootible");

    reopen?.click();
    await Promise.resolve();
    expect(onReopen).toHaveBeenCalledOnce();
    expect(panel.root.querySelector(".media-progress-note")?.textContent).toBe(
      "Something is still running.",
    );

    panel.update(ev("running", 1, "Starting"));
    expect(reopen?.hidden).toBe(true);
  });

  it("moves focus from the vanished Cancel button to Try again", () => {
    const m = mount();
    m.panel.update(ev("running", 5, "Starting"));
    m.cancel.focus();
    m.panel.update(ev("error", 5, "It failed."));
    expect(document.activeElement).toBe(m.retry);
  });

  it("keeps focus in the panel through Cancel: the bar, then the closing message", () => {
    const m = mount();
    m.panel.update(ev("running", 5, "Copying"));
    m.cancel.focus();
    click(m.cancel);
    expect(document.activeElement).toBe(m.bar);
    expect(m.note.textContent).toBe("Stopping…");
    m.panel.update(ev("cancelled", 5, "Cancelled. The USB drive was not changed."));
    expect(document.activeElement).toBe(m.msg);
  });

  it("hands focus to the caller's next control once a cancelled write has stopped", () => {
    const again = document.createElement("input");
    const panel = ProgressPanel({ onCancel: vi.fn(), onRetry: vi.fn(), afterCancel: () => again });
    document.body.replaceChildren(panel.root, again);
    panel.update(ev("running", 5, "Copying"));
    const cancel = panel.root.querySelector<HTMLButtonElement>(".media-progress-cancel");
    cancel?.focus();
    click(cancel);
    panel.update(ev("cancelled", 5, "Cancelled. The USB drive was not changed."));
    expect(document.activeElement).toBe(again);
  });

  it("never puts focus on a live region", () => {
    const m = mount();
    expect(m.msg.getAttribute("aria-live")).toBe("polite");
    expect(m.note.getAttribute("aria-live")).toBe("polite");
    m.panel.update(ev("running", 5, "Copying"));
    m.panel.focus();
    m.cancel.focus();
    click(m.cancel);
    expect(document.activeElement).not.toBe(m.note);
    expect(document.activeElement).not.toBe(m.msg);
  });

  it("leaves focus alone when the person has moved it elsewhere", () => {
    const m = mount();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    m.panel.update(ev("running", 5, "Copying"));
    click(m.cancel);
    elsewhere.focus();
    m.panel.update(ev("cancelled", 5, "Cancelled. The USB drive was not changed."));
    expect(document.activeElement).toBe(elsewhere);
  });

  it("can take focus on its progress bar", () => {
    const m = mount();
    m.panel.update(ev("running", 0, "Waiting for Windows permission."));
    m.panel.focus();
    expect(document.activeElement).toBe(m.bar);
  });

  it("shows cancelled and done as closing messages with no buttons", () => {
    const m = mount();
    m.panel.update(ev("running", 5, "Starting"));
    m.panel.update(ev("cancelled", 5, "Cancelled. The USB drive was not changed."));
    expect(m.panel.state).toBe("cancelled");
    expect(m.msg.textContent).toBe("Cancelled. The USB drive was not changed.");
    expect(m.cancel.hidden).toBe(true);
    expect(m.retry.hidden).toBe(true);

    m.panel.update(ev("done", 100, "Done."));
    expect(m.panel.state).toBe("done");
    expect(m.bar.value).toBe(100);
    expect(m.cancel.hidden).toBe(true);
  });

  it("reset hides it and clears a previous failure", () => {
    const m = mount();
    m.panel.update(ev("error", 0, "It failed.", "raw"));
    m.panel.reset();
    expect(m.panel.root.hidden).toBe(true);
    expect(m.panel.state).toBe("idle");
    expect(m.msg.textContent).toBe("");
    expect(m.details.hidden).toBe(true);
    expect(m.retry.hidden).toBe(true);
  });
});

describe("splitCount", () => {
  it("splits a trailing GB count from the step and leaves other text alone", () => {
    expect(splitCount("Downloading image -- 0.5 / 2.9 GB")).toEqual({
      step: "Downloading image",
      count: "0.5 / 2.9 GB",
    });
    expect(splitCount("Flashing recovery image (2.9 GB) -- this takes a while")).toEqual({
      step: "Flashing recovery image (2.9 GB) -- this takes a while",
      count: "",
    });
  });
});
