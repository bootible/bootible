// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { StatusMessage, statusLine } from "./StatusMessage";

const fire = (el: Element, t: string) => el.dispatchEvent(new Event(t, { bubbles: true }));

describe("StatusMessage", () => {
  it("renders a loading state with a default or custom message", () => {
    expect(StatusMessage({ kind: "loading" }).textContent).toContain("Loading…");
    expect(StatusMessage({ kind: "loading", message: "Scanning drives…" }).textContent).toContain(
      "Scanning drives…",
    );
  });

  it("renders an empty state with no retry button", () => {
    const root = StatusMessage({ kind: "empty", message: "No drives found." });
    expect(root.classList.contains("status-empty")).toBe(true);
    expect(root.textContent).toContain("No drives found.");
    expect(root.querySelector(".status-retry")).toBeNull();
  });

  it("renders an error with a Retry button that fires onRetry", () => {
    const onRetry = vi.fn();
    const root = StatusMessage({ kind: "error", message: "Couldn't load.", onRetry });
    expect(root.classList.contains("status-error")).toBe(true);
    const btn = root.querySelector(".status-retry");
    expect(btn).not.toBeNull();
    fire(btn as Element, "click");
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("a warning can carry the one action that resolves it", () => {
    const onAction = vi.fn();
    const root = StatusMessage({
      kind: "warning",
      message: "The username is missing.",
      actionLabel: "Go to Access",
      onAction,
    });
    const btn = root.querySelector<HTMLButtonElement>(".status-action");
    expect(btn?.textContent).toBe("Go to Access");
    expect(btn?.type).toBe("button");
    btn?.click();
    expect(onAction).toHaveBeenCalledOnce();
    // A warning with nothing to do about it has no button.
    expect(
      StatusMessage({ kind: "warning", message: "Heads up." }).querySelector("button"),
    ).toBeNull();
    expect(
      StatusMessage({ kind: "warning", message: "x", actionLabel: "Go" }).querySelector("button"),
    ).toBeNull();
  });

  it("a success can list what is still to do, with the page to do it on", () => {
    const onAction = vi.fn();
    const root = StatusMessage({
      kind: "success",
      message: "Sunshine: installed",
      steps: ["Open it.", "Choose a password."],
      actionLabel: "Open the setup page",
      onAction,
    });
    expect([...root.querySelectorAll("ol > li")].map((li) => li.textContent)).toEqual([
      "Open it.",
      "Choose a password.",
    ]);
    expect(root.querySelector(".status-text")?.textContent).toBe("Sunshine: installed");
    root.querySelector<HTMLButtonElement>(".status-action")?.click();
    expect(onAction).toHaveBeenCalledOnce();
    expect(StatusMessage({ kind: "success", message: "Copied." }).querySelector("ol")).toBeNull();
  });

  it("omits the Retry button on an error with no handler", () => {
    const root = StatusMessage({ kind: "error", message: "Fatal." });
    expect(root.querySelector(".status-retry")).toBeNull();
  });

  it("honours a custom retry label", () => {
    const root = StatusMessage({
      kind: "error",
      message: "x",
      retryLabel: "Try again",
      onRetry: () => {},
    });
    expect(root.querySelector(".status-retry")?.textContent).toBe("Try again");
  });
});

describe("StatusMessage: outcome kinds and announcements", () => {
  it("renders success, warning and info with an icon and text, never colour alone", () => {
    for (const kind of ["success", "warning", "info", "empty", "error"] as const) {
      const root = StatusMessage({ kind, message: "Something happened." });
      expect(root.classList.contains(`status-${kind}`)).toBe(true);
      expect(root.querySelector(".status-icon svg")).not.toBeNull();
      expect(root.querySelector(".status-text")?.textContent).toBe("Something happened.");
    }
  });

  it("uses a different icon for each outcome", () => {
    const iconOf = (kind: "success" | "warning" | "error" | "info") =>
      StatusMessage({ kind, message: "x" }).querySelector("svg")?.getAttribute("class");
    expect(
      new Set([iconOf("success"), iconOf("warning"), iconOf("error"), iconOf("info")]).size,
    ).toBe(4);
  });

  it("announces politely when live, and an error as an alert", () => {
    const ok = StatusMessage({ kind: "success", message: "Saved." }, { live: true });
    expect(ok.getAttribute("role")).toBe("status");
    expect(ok.getAttribute("aria-live")).toBe("polite");
    expect(StatusMessage({ kind: "error", message: "Failed." }).getAttribute("role")).toBe("alert");
    expect(StatusMessage({ kind: "loading" }).getAttribute("role")).toBe("status");
  });

  it("is silent when not live", () => {
    expect(StatusMessage({ kind: "success", message: "Saved." }).hasAttribute("role")).toBe(false);
    expect(
      StatusMessage({ kind: "error", message: "Failed." }, { live: false }).hasAttribute("role"),
    ).toBe(false);
  });
});

describe("statusLine", () => {
  it("makes the element a polite live region and shows one message at a time", () => {
    const p = document.createElement("p");
    const line = statusLine(p);
    expect(p.getAttribute("role")).toBe("status");
    expect(p.getAttribute("aria-live")).toBe("polite");
    line.set({ kind: "loading", message: "Copying…" });
    expect(p.textContent).toBe("Copying…");
    expect(p.dataset.state).toBe("loading");
    line.set({ kind: "success", message: "Copied." });
    expect(p.querySelectorAll(".status-msg")).toHaveLength(1);
    expect(p.textContent).toBe("Copied.");
    expect(p.querySelector(".status-success svg")).not.toBeNull();
    // The line is the live region: the message inside must not be a second one.
    expect(p.querySelector("[role]")).toBeNull();
  });

  it("clears with null, clear() or an empty message", () => {
    const p = document.createElement("p");
    const line = statusLine(p);
    line.set({ kind: "error", message: "Nope." });
    line.set(null);
    expect(p.childElementCount).toBe(0);
    expect(p.dataset.state).toBeUndefined();
    line.set({ kind: "info", message: "Hi." });
    line.clear();
    expect(p.childElementCount).toBe(0);
    line.set({ kind: "info", message: "" });
    expect(p.childElementCount).toBe(0);
  });
});
