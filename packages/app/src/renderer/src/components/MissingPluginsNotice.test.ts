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

  it("is a warning with an icon, not colour alone", () => {
    const root = MissingPluginsNotice(["Gone One"], () => {});
    expect(root.querySelector(".icon-warning")).not.toBeNull();
  });

  it("hands focus to the next control before it goes, so focus isn't lost", () => {
    const before = document.createElement("button");
    const search = document.createElement("input");
    const root = MissingPluginsNotice(["Gone One"], () => {});
    document.body.append(before, root, search);
    const remove = root.querySelector(".missing-plugins-remove") as HTMLButtonElement;
    remove.focus();
    remove.click();
    expect(document.activeElement).toBe(search);
    document.body.replaceChildren();
  });

  it("falls back to the control before it when nothing follows", () => {
    const before = document.createElement("button");
    const root = MissingPluginsNotice(["Gone One"], () => {});
    document.body.append(before, root);
    (root.querySelector(".missing-plugins-remove") as HTMLButtonElement).click();
    expect(document.activeElement).toBe(before);
    document.body.replaceChildren();
  });
});
