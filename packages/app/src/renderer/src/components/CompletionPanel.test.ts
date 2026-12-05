// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { CompletionPanel } from "./CompletionPanel";
import { StatusMessage } from "./StatusMessage";

afterEach(() => document.body.replaceChildren());

describe("CompletionPanel", () => {
  it("is hidden until shown, then holds the title, next steps and focus", () => {
    const panel = CompletionPanel();
    document.body.append(panel.root);
    expect(panel.shown).toBe(false);
    panel.show({ title: "USB ready", nextSteps: "Eject the drive." });
    expect(panel.shown).toBe(true);
    const title = panel.root.querySelector(".media-complete-title") as HTMLElement;
    expect(title.textContent).toBe("USB ready");
    expect(panel.root.querySelector(".media-complete-next")?.textContent).toBe("Eject the drive.");
    expect(document.activeElement).toBe(title);
    expect(panel.root.dataset.tone).toBe("success");
    // The outcome is an icon as well as a colour.
    expect(title.querySelector("svg.icon-check")).not.toBeNull();
  });

  it("shows what was done, skipped and failed as read-out rows", () => {
    const panel = CompletionPanel();
    panel.show({
      title: "Setup finished",
      nextSteps: "Unplug it.",
      facts: [
        ["done", "4"],
        ["skipped", "1"],
        ["failed", "0"],
      ],
    });
    const rows = [...panel.root.querySelectorAll("dt")].map(
      (dt) => `${dt.textContent}: ${dt.nextElementSibling?.textContent}`,
    );
    expect(rows).toEqual(["done: 4", "skipped: 1", "failed: 0"]);
    // The next result starts clean.
    panel.show({ title: "USB ready", nextSteps: "Eject." });
    expect(panel.root.querySelector("dt")).toBeNull();
  });

  it("an unclean ending is marked as needing attention, never as a success", () => {
    const panel = CompletionPanel();
    panel.show({ title: "Setup stopped", nextSteps: "Carry on later.", tone: "attention" });
    expect(panel.root.dataset.tone).toBe("attention");
    expect(panel.root.querySelector(".media-complete-title svg.icon-warning")).not.toBeNull();
    expect(panel.root.querySelector(".media-complete-title svg.icon-check")).toBeNull();
  });

  it("holds the caller's extra block, and drops it when hidden", () => {
    const panel = CompletionPanel();
    panel.show({
      title: "Done",
      nextSteps: "",
      extra: StatusMessage({ kind: "info", message: "x" }),
    });
    expect(panel.root.querySelector(".media-complete-extra .status-info")).not.toBeNull();
    panel.hide();
    expect(panel.shown).toBe(false);
    expect(panel.root.querySelector(".media-complete-extra")?.childElementCount).toBe(0);
  });
});
