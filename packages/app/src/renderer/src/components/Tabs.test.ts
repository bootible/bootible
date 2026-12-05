// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tabs, type TabsOptions } from "./Tabs";

function mount(extra: Partial<TabsOptions> = {}) {
  const panel = (id: string): HTMLElement => {
    const p = document.createElement("div");
    p.textContent = id;
    return p;
  };
  const specs = [
    { id: "usb", label: "Write USB", panel: panel("usb") },
    { id: "export", label: "Export", panel: panel("export") },
    { id: "device", label: "Run on device", panel: panel("device") },
  ];
  const onChange = vi.fn();
  const tabs = Tabs({ label: "How to build", tabs: specs, onChange, ...extra });
  document.body.append(tabs.root);
  const btns = [...tabs.root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const key = (k: string) =>
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  return { tabs, panels: specs.map((s) => s.panel), btns, onChange, key };
}

afterEach(() => document.body.replaceChildren());

describe("Tabs", () => {
  it("uses the tablist / tab / tabpanel roles and wires each tab to its panel", () => {
    const { tabs, btns, panels } = mount();
    const list = tabs.root.querySelector('[role="tablist"]');
    expect(list?.getAttribute("aria-label")).toBe("How to build");
    expect(btns).toHaveLength(3);
    btns.forEach((b, i) => {
      const panel = panels[i] as HTMLElement;
      expect(panel.getAttribute("role")).toBe("tabpanel");
      expect(b.getAttribute("aria-controls")).toBe(panel.id);
      expect(panel.getAttribute("aria-labelledby")).toBe(b.id);
    });
  });

  it("selects the first tab by default: aria-selected, roving tabindex, one panel shown", () => {
    const { btns, panels } = mount();
    expect(btns.map((b) => b.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    expect(btns.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    expect(panels.map((p) => p.hidden)).toEqual([false, true, true]);
  });

  it("honours the selected option", () => {
    const { tabs, panels } = mount({ selected: "export" });
    expect(tabs.selected()).toBe("export");
    expect(panels.map((p) => p.hidden)).toEqual([true, false, true]);
  });

  it("a click selects the tab and reports it", () => {
    const { btns, panels, onChange, tabs } = mount();
    btns[2]?.click();
    expect(tabs.selected()).toBe("device");
    expect(onChange).toHaveBeenCalledWith("device");
    expect(panels.map((p) => p.hidden)).toEqual([true, true, false]);
    expect(btns.map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
  });

  it("Right and Left move focus and activate, wrapping at the ends", () => {
    const { btns, key, tabs, onChange } = mount();
    btns[0]?.focus();
    key("ArrowRight");
    expect(document.activeElement).toBe(btns[1]);
    expect(tabs.selected()).toBe("export");
    key("ArrowLeft");
    key("ArrowLeft");
    expect(document.activeElement).toBe(btns[2]);
    expect(tabs.selected()).toBe("device");
    key("ArrowRight");
    expect(document.activeElement).toBe(btns[0]);
    expect(onChange).toHaveBeenLastCalledWith("usb");
  });

  it("Home and End jump to the first and last tab", () => {
    const { btns, key, tabs } = mount();
    btns[0]?.focus();
    key("End");
    expect(tabs.selected()).toBe("device");
    expect(document.activeElement).toBe(btns[2]);
    key("Home");
    expect(tabs.selected()).toBe("usb");
    expect(document.activeElement).toBe(btns[0]);
  });

  it("select() changes the tab without reporting it", () => {
    const { tabs, onChange } = mount();
    tabs.select("export");
    expect(tabs.selected()).toBe("export");
    expect(onChange).not.toHaveBeenCalled();
    tabs.select("nope");
    expect(tabs.selected()).toBe("export");
  });

  it("locks the other tabs with a visible reason, and unlocks", () => {
    const { tabs, btns, onChange } = mount({ disabledReason: "A write is running." });
    const reason = tabs.root.querySelector<HTMLElement>(".tabs-reason");
    expect(reason?.hidden).toBe(false);
    expect(reason?.textContent).toBe("A write is running.");
    expect(tabs.tablist.getAttribute("aria-describedby")).toBe(reason?.id);
    expect(btns.map((b) => b.disabled)).toEqual([false, true, true]);
    btns[1]?.click();
    expect(onChange).not.toHaveBeenCalled();
    tabs.setDisabledReason(null);
    expect(reason?.hidden).toBe(true);
    expect(btns.map((b) => b.disabled)).toEqual([false, false, false]);
    btns[1]?.click();
    expect(tabs.selected()).toBe("export");
  });
});
