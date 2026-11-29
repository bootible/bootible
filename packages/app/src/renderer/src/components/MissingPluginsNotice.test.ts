// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { MissingPluginsNotice } from "./MissingPluginsNotice";

describe("MissingPluginsNotice", () => {
  it("names every missing plugin and says it won't install", () => {
    const root = MissingPluginsNotice(["Gone One", "Renamed"], () => {});
    expect(root.textContent).toContain("2 saved plugins aren't in the Decky store any more");
    expect(root.textContent).toContain("they won't install: Gone One, Renamed.");
    expect(root.querySelector(".missing-plugins-remove")?.textContent).toBe("Remove them");
  });

  it("reads right for a single plugin", () => {
    const root = MissingPluginsNotice(["Gone One"], () => {});
    expect(root.textContent).toContain(
      "1 saved plugin isn't in the Decky store any more, so it won't install: Gone One.",
    );
    expect(root.querySelector(".missing-plugins-remove")?.textContent).toBe("Remove it");
  });

  it("removes them and then takes itself away", () => {
    const onRemove = vi.fn();
    const host = document.createElement("div");
    const root = MissingPluginsNotice(["Gone One"], onRemove);
    host.append(root);
    (root.querySelector(".missing-plugins-remove") as HTMLButtonElement).click();
    expect(onRemove).toHaveBeenCalledOnce();
    expect(host.contains(root)).toBe(false);
  });
});
