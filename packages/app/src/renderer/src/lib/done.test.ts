// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { artifactPath, showDone } from "./done";

beforeEach(() => {
  document.body.innerHTML =
    '<main class="view" data-view="done"><p data-field="done-eyebrow"></p>' +
    '<h1 data-field="done-title"></h1><p data-field="done-sub"></p>' +
    '<div class="done-command" hidden></div>' +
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

describe("a command to run on the device", () => {
  const command = { label: "The command to run in Konsole", text: "bash ~/Downloads/x.sh" };
  const done = (c?: typeof command) =>
    showDone({ eyebrow: "", title: "Done", sub: "", rows: [], command: c });
  const host = () => document.querySelector<HTMLElement>(".done-command") as HTMLElement;
  const button = () => host().querySelector<HTMLButtonElement>("button") as HTMLButtonElement;
  const status = () => host().querySelector('[role="status"]')?.textContent;
  const clipboard = (writeText: (text: string) => Promise<void>) =>
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is a named block that takes focus, with a Copy command button", () => {
    done(command);
    expect(host().hidden).toBe(false);
    const block = host().querySelector("pre") as HTMLElement;
    expect(block.querySelector("code")?.textContent).toBe("bash ~/Downloads/x.sh");
    expect(block.getAttribute("aria-label")).toBe("The command to run in Konsole");
    expect(block.tabIndex).toBe(0);
    expect(button().textContent).toBe("Copy command");
    expect(button().type).toBe("button");
  });

  it("copies the command, says so, then offers to copy again", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => {});
    clipboard(writeText);
    done(command);
    button().click();
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenCalledWith("bash ~/Downloads/x.sh");
    expect(button().textContent).toBe("Copied");
    expect(status()).toBe("Copied.");
    await vi.advanceTimersByTimeAsync(1500);
    expect(button().textContent).toBe("Copy command");
    expect(status()).toBe("");
  });

  it("says what to do when the browser will not copy", async () => {
    clipboard(async () => {
      throw new Error("denied");
    });
    done(command);
    button().click();
    await new Promise((r) => setTimeout(r, 0));
    expect(status()).toBe("Couldn't copy. Select the command and copy it yourself.");
    expect(button().textContent).toBe("Copy command");
  });

  it("a flow with no command shows none, and clears the last one", () => {
    done(command);
    done();
    expect(host().hidden).toBe(true);
    expect(host().children).toHaveLength(0);
  });
});
