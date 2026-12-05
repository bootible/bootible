// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { StepList } from "./StepList";

afterEach(() => document.body.replaceChildren());

const row = (list: HTMLElement, id: string) =>
  list.querySelector<HTMLElement>(`[data-step="${id}"]`) as HTMLElement;

describe("StepList", () => {
  it("shows each step's state as an icon and a word, with a plain reason", () => {
    const list = StepList("Setup steps");
    list.set([
      { id: "a", label: "Install RetroArch", status: "todo", reason: "Downloads the app." },
      { id: "b", label: "Firefox is installed", status: "already-done" },
    ]);
    expect(list.root.tagName).toBe("UL");
    expect(list.root.getAttribute("aria-label")).toBe("Setup steps");
    const a = row(list.root, "a");
    expect(a.querySelector(".step-mark svg")).not.toBeNull();
    expect(a.querySelector(".step-word")?.textContent).toBe("To do");
    expect(a.querySelector(".step-label")?.textContent).toBe("Install RetroArch");
    expect(a.querySelector(".step-reason")?.textContent).toBe("Downloads the app.");
    expect(row(list.root, "b").querySelector(".step-word")?.textContent).toBe("Already done");
    // No reason, no empty line for it.
    expect(row(list.root, "b").querySelector<HTMLElement>(".step-reason")?.hidden).toBe(true);
    expect(list.size).toBe(2);
  });

  it("keeps raw text behind Show details, never as the message", () => {
    const list = StepList("Setup steps");
    list.set([
      {
        id: "a",
        label: "Install RetroArch",
        status: "failed",
        reason: "This step failed.",
        detail: "adb: failed to install: INSTALL_FAILED_INSUFFICIENT_STORAGE",
      },
      { id: "b", label: "Install Dolphin", status: "ok" },
    ]);
    const a = row(list.root, "a");
    const details = a.querySelector("details") as HTMLDetailsElement;
    expect(details.hidden).toBe(false);
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe(
      "Show details for Install RetroArch",
    );
    expect(details.querySelector("pre")?.textContent).toContain("INSTALL_FAILED");
    expect(a.querySelector(".step-reason")?.textContent).toBe("This step failed.");
    expect(row(list.root, "b").querySelector("details")?.hidden).toBe(true);
  });

  it("updates a step in place: the same row, and focus stays where it was", () => {
    const list = StepList("Setup steps");
    document.body.append(list.root);
    list.set([
      { id: "a", label: "Install RetroArch", status: "todo", detail: "https://example.test/a.apk" },
      { id: "b", label: "Install Dolphin", status: "todo" },
    ]);
    const before = row(list.root, "a");
    const summary = before.querySelector("summary") as HTMLElement;
    summary.tabIndex = 0;
    summary.focus();
    const other = row(list.root, "b");

    list.update({ id: "b", label: "Install Dolphin", status: "running" });
    list.update({ id: "b", label: "Install Dolphin", status: "ok" });

    // Nothing was rebuilt: the rows are the same nodes and focus never moved.
    expect(row(list.root, "a")).toBe(before);
    expect(row(list.root, "b")).toBe(other);
    expect(document.activeElement).toBe(summary);
    expect(other.dataset.status).toBe("ok");
    expect(other.querySelector(".step-word")?.textContent).toBe("Done");
  });

  it("marks the running step as current, and only while it runs", () => {
    const list = StepList("Setup steps");
    list.set([{ id: "a", label: "Install RetroArch", status: "todo" }]);
    list.update({ id: "a", label: "Install RetroArch", status: "running" });
    expect(row(list.root, "a").getAttribute("aria-current")).toBe("step");
    list.update({ id: "a", label: "Install RetroArch", status: "ok" });
    expect(row(list.root, "a").hasAttribute("aria-current")).toBe(false);
  });

  it("adds a step it hasn't seen at the end, and counts by state", () => {
    const list = StepList("Setup steps");
    list.set([{ id: "a", label: "Install RetroArch", status: "ok" }]);
    list.update({ id: "z", label: "Undo: button layout", status: "failed" });
    expect([...list.root.children].map((li) => (li as HTMLElement).dataset.step)).toEqual([
      "a",
      "z",
    ]);
    expect(list.count("ok")).toBe(1);
    expect(list.count("failed")).toBe(1);
    expect(list.count("todo")).toBe(0);
  });

  it("set with the same steps repaints them in place", () => {
    const list = StepList("Setup steps");
    list.set([
      { id: "a", label: "Install RetroArch", status: "failed", reason: "It failed." },
      { id: "b", label: "Install Dolphin", status: "ok" },
    ]);
    const a = row(list.root, "a");
    list.set([
      { id: "a", label: "Install RetroArch", status: "todo" },
      { id: "b", label: "Install Dolphin", status: "todo" },
    ]);
    expect(row(list.root, "a")).toBe(a);
    expect(a.dataset.status).toBe("todo");
    expect(a.querySelector<HTMLElement>(".step-reason")?.hidden).toBe(true);
    expect(list.count("todo")).toBe(2);
  });

  it("set replaces everything, so a new run never shows the last one's rows", () => {
    const list = StepList("Setup steps");
    list.set([{ id: "a", label: "Install RetroArch", status: "failed" }]);
    list.set([{ id: "b", label: "Install Dolphin", status: "todo" }]);
    expect(list.root.querySelector('[data-step="a"]')).toBeNull();
    expect(list.size).toBe(1);
    list.set([]);
    expect(list.root.childElementCount).toBe(0);
  });

  it("closes and hides details when a step no longer has any", () => {
    const list = StepList("Setup steps");
    list.set([{ id: "a", label: "Install RetroArch", status: "todo", detail: "https://x.test" }]);
    const details = row(list.root, "a").querySelector("details") as HTMLDetailsElement;
    details.open = true;
    list.update({ id: "a", label: "Install RetroArch", status: "running" });
    expect(details.hidden).toBe(true);
    expect(details.open).toBe(false);
  });
});
