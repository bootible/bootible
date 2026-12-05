// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { ToggleRow } from "./ToggleRow";

const box = (row: HTMLElement): HTMLInputElement => {
  const cb = row.querySelector<HTMLInputElement>("input[type=checkbox]");
  if (!cb) throw new Error("no checkbox");
  return cb;
};

describe("ToggleRow", () => {
  it("always wraps the checkbox, name and description in a label (finding 11)", () => {
    for (const onChange of [undefined, vi.fn()]) {
      const row = ToggleRow({
        label: "Debloat",
        desc: "Removes trialware.",
        checked: true,
        onChange,
      });
      const label = row.querySelector("label");
      expect(label).not.toBeNull();
      expect(label?.contains(box(row))).toBe(true);
      expect(label?.textContent).toContain("Debloat");
      expect(label?.textContent).toContain("Removes trialware.");
    }
  });

  it("clicking the text ticks the box", () => {
    const onChange = vi.fn();
    const row = ToggleRow({ label: "Debloat", checked: false, onChange });
    document.body.append(row);
    row.querySelector<HTMLElement>(".option-name")?.click();
    expect(box(row).checked).toBe(true);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(row.classList.contains("is-off")).toBe(false);
    row.remove();
  });

  it("carries data attributes for delegated handlers", () => {
    const row = ToggleRow({ label: "X", checked: true, data: { moduleId: "apps", kind: "base" } });
    expect(box(row).dataset.moduleId).toBe("apps");
    expect(box(row).dataset.kind).toBe("base");
  });

  it("shows the changes line", () => {
    const row = ToggleRow({ label: "X", checked: true, changes: "sets 3 registry keys" });
    expect(row.querySelector(".option-changes")?.textContent).toBe("sets 3 registry keys");
  });

  it("a disabled row stays in place with its reason on its own line, read with the box", () => {
    const onChange = vi.fn();
    const row = ToggleRow({
      label: "Windows Remote Desktop",
      desc: "The full desktop from another machine.",
      checked: false,
      disabled: true,
      reason: "Needs Windows Pro.",
      onChange,
    });
    const cb = box(row);
    expect(cb.disabled).toBe(true);
    expect(row.classList.contains("is-disabled")).toBe(true);
    const reason = row.querySelector(".toggle-row-reason");
    expect(reason?.textContent).toBe("Needs Windows Pro.");
    expect(cb.getAttribute("aria-describedby")).toBe(reason?.id);
    // Its own line: not folded into the description.
    expect(row.querySelector(".option-desc")?.textContent).toBe(
      "The full desktop from another machine.",
    );
    document.body.append(row);
    cb.click();
    expect(onChange).not.toHaveBeenCalled();
    row.remove();
  });

  it("keeps extras outside the label so a button there doesn't tick the box", () => {
    const btn = document.createElement("button");
    btn.type = "button";
    const onChange = vi.fn();
    const row = ToggleRow({ label: "Apps", checked: true, extra: [btn], onChange });
    expect(row.querySelector("label")?.contains(btn)).toBe(false);
    document.body.append(row);
    btn.click();
    expect(onChange).not.toHaveBeenCalled();
    row.remove();
  });
});
