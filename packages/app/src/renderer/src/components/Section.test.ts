// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Section } from "./Section";

describe("Section", () => {
  it("titles the section with an h2 and names the region by it (finding 76)", () => {
    const row = document.createElement("div");
    const sec = Section("Network", [row], 2);
    expect(sec.tagName).toBe("SECTION");
    const h2 = sec.querySelector("h2");
    expect(h2?.textContent).toBe("Network · 2");
    const labelledBy = sec.getAttribute("aria-labelledby") ?? "";
    expect(sec.querySelector(`#${labelledBy}`)?.textContent).toBe("Network");
    expect(sec.querySelector(".section-rows")?.contains(row)).toBe(true);
  });

  it("omits the count when there is none, and keeps ids unique", () => {
    const a = Section("A", []);
    const b = Section("B", []);
    expect(a.querySelector(".section-count")).toBeNull();
    expect(a.getAttribute("aria-labelledby")).not.toBe(b.getAttribute("aria-labelledby"));
  });
});
