// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ICON_NAMES, icon, withIcon } from "./icons";

describe("icon", () => {
  it("draws every icon as a 24×24 currentColor line drawing", () => {
    expect(ICON_NAMES).toEqual(
      expect.arrayContaining([
        "arrow-right",
        "arrow-left",
        "check",
        "x",
        "minus",
        "warning",
        "info",
        "eye",
        "eye-off",
        "eject",
        "refresh",
        "chevron-down",
        "chevron-right",
        "external-link",
        "usb",
        "search",
        "copy",
        "trash",
      ]),
    );
    for (const name of ICON_NAMES) {
      const svg = icon(name);
      expect(svg.tagName.toLowerCase()).toBe("svg");
      expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
      expect(svg.getAttribute("stroke")).toBe("currentColor");
      expect(svg.getAttribute("stroke-width")).toBe("2");
      expect(svg.getAttribute("stroke-linecap")).toBe("round");
      expect(svg.getAttribute("stroke-linejoin")).toBe("round");
      expect(svg.querySelectorAll("path").length).toBeGreaterThan(0);
    }
  });

  it("is decorative unless it is given a label", () => {
    const plain = icon("check");
    expect(plain.getAttribute("aria-hidden")).toBe("true");
    expect(plain.hasAttribute("aria-label")).toBe(false);
    const named = icon("warning", { label: "Warning" });
    expect(named.hasAttribute("aria-hidden")).toBe(false);
    expect(named.getAttribute("role")).toBe("img");
    expect(named.getAttribute("aria-label")).toBe("Warning");
  });

  it("withIcon puts the icon before or after the label", () => {
    const before = document.createElement("button");
    before.textContent = "Refresh";
    withIcon(before, "refresh");
    expect(before.firstElementChild?.classList.contains("icon-refresh")).toBe(true);
    const after = document.createElement("button");
    after.textContent = "Verify";
    withIcon(after, "arrow-right", "after");
    expect(after.lastElementChild?.classList.contains("icon-arrow-right")).toBe(true);
    expect(after.textContent).toBe("Verify");
  });
});
