// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { PickerRow } from "./PickerRow";

describe("PickerRow", () => {
  it("names the list and its count on a real button, with an arrow icon", () => {
    const onOpen = vi.fn();
    const row = PickerRow({ label: "Emulators", desc: "Per-system emulators.", count: 2, onOpen });
    const btn = row.querySelector("button") as HTMLButtonElement;
    expect(btn.type).toBe("button");
    expect(btn.textContent).toBe("Choose emulators (2)");
    expect(btn.querySelector(".icon-arrow-right")).not.toBeNull();
    btn.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("updates its count in place", () => {
    const row = PickerRow({ label: "Apps", desc: "", count: 0, onOpen: () => {} });
    row.setCount(5);
    expect(row.querySelector("button")?.textContent).toBe("Choose apps (5)");
  });
});
