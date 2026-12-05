// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { artifactPath, showDone } from "./done";

beforeEach(() => {
  document.body.innerHTML =
    '<main class="view" data-view="done"><p data-field="done-eyebrow"></p>' +
    '<h1 data-field="done-title"></h1><p data-field="done-sub"></p>' +
    '<aside class="receipt"><div class="rline">stale</div></aside>' +
    '<button data-action="open-artifact"></button></main>';
});

describe("showDone", () => {
  it("replaces the receipt with this flow's rows and remembers what to open", () => {
    showDone({
      eyebrow: "Exported",
      title: "Setup folder saved",
      sub: "Copy it to a Deck.",
      rows: [
        ["device", "Steam Deck"],
        ["saved", "C:\\out"],
      ],
      artifactPath: "C:\\out",
    });
    expect(document.querySelector("[data-field=done-title]")?.textContent).toBe(
      "Setup folder saved",
    );
    const rows = [...document.querySelectorAll(".receipt .rline")].map((r) => r.textContent);
    expect(rows).toEqual(["deviceSteam Deck", "savedC:\\out"]);
    expect(artifactPath()).toBe("C:\\out");
    expect(document.querySelector<HTMLElement>("[data-action=open-artifact]")?.hidden).toBe(false);
  });

  it("hides Open files and forgets the last path when there is nothing to open", () => {
    showDone({ eyebrow: "", title: "Done", sub: "", rows: [], artifactPath: "C:\\old" });
    showDone({ eyebrow: "", title: "Done", sub: "", rows: [] });
    expect(artifactPath()).toBe("");
    expect(document.querySelector<HTMLElement>("[data-action=open-artifact]")?.hidden).toBe(true);
  });
});
