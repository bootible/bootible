// @vitest-environment jsdom
import type { DeviceVerifyResult } from "@bootible/core";
import { describe, expect, it } from "vitest";
import { VerifyReport } from "./VerifyReport";

const mixed: DeviceVerifyResult = {
  reachable: true,
  output: "",
  alias: "couch-ally",
  checks: [
    { status: "pass", id: "hostname", label: "Computer name", detail: "" },
    { status: "fail", id: "ssh", label: "SSH server", detail: "service is stopped" },
    { status: "skip", id: "rdp", label: "Remote Desktop", detail: "Windows Home" },
  ],
  summary: { pass: 1, fail: 1, skip: 1, total: 3 },
};

describe("VerifyReport", () => {
  it("shows the settings to open when the system may be blocking the network", () => {
    const root = VerifyReport({
      reachable: false,
      output: "No route to host",
      error: { message: "Check Local Network.", link: { label: "Open settings", url: "x-a:b" } },
    });
    expect(root.querySelector(".status-text")?.textContent).toBe("Check Local Network.");
    expect(root.querySelector("a")?.textContent).toBe("Open settings");
    expect(root.querySelector("details")?.textContent).toContain("No route to host");
  });

  it("marks each check with an icon and a word, never a glyph or colour alone", () => {
    const root = VerifyReport(mixed);
    const marks = [...root.querySelectorAll(".vr-check")].map((li) => ({
      status: li.className,
      word: li.querySelector(".vr-word")?.textContent,
      icon: li.querySelector(".vr-mark svg")?.getAttribute("class"),
    }));
    expect(marks).toEqual([
      { status: "vr-check vr-fail", word: "Failed", icon: "icon icon-x" },
      { status: "vr-check vr-skip", word: "Skipped", icon: "icon icon-minus" },
      { status: "vr-check vr-pass", word: "Passed", icon: "icon icon-check" },
    ]);
    expect(root.textContent).not.toMatch(/[✓✗⚠]/);
  });

  it("gives the verdict an icon and says how many failed", () => {
    const verdict = VerifyReport(mixed).querySelector(".vr-verdict");
    expect(verdict?.textContent).toBe("1 of 3 checks failed");
    expect(verdict?.classList.contains("fail")).toBe(true);
    expect(verdict?.querySelector(".icon-x")).not.toBeNull();
  });

  it("says all passed, counting the ones that don't apply", () => {
    const verdict = VerifyReport({
      reachable: true,
      output: "",
      checks: [
        { status: "pass", id: "a", label: "A", detail: "" },
        { status: "skip", id: "b", label: "B", detail: "" },
      ],
      summary: { pass: 1, fail: 0, skip: 1, total: 2 },
    }).querySelector(".vr-verdict");
    expect(verdict?.textContent).toBe("All 1 checks passed (1 not applicable)");
    expect(verdict?.querySelector(".icon-check")).not.toBeNull();
  });

  it("lists failures and skips first, with passes folded away", () => {
    const root = VerifyReport(mixed);
    expect(root.querySelector(":scope > .vr-list")?.querySelectorAll("li")).toHaveLength(2);
    const passed = root.querySelector<HTMLDetailsElement>("details.vr-passed");
    expect(passed?.open).toBe(false);
    expect(passed?.querySelector("summary")?.textContent).toBe("1 passed");
    expect(root.querySelector(".vr-fail .vr-detail")?.textContent).toBe("service is stopped");
  });

  it("shows the ssh alias as a command", () => {
    const alias = VerifyReport(mixed).querySelector(".watch-alias");
    expect(alias?.querySelector("code")?.textContent).toBe("ssh couch-ally");
    expect(alias?.querySelector("svg")).not.toBeNull();
  });

  it("an unreachable device gets a plain message; the raw ssh text is behind a disclosure", () => {
    const root = VerifyReport({
      reachable: false,
      output: "ssh: connect to host 10.0.0.5 port 22: Connection timed out",
    });
    const message = root.querySelector(".status-error .status-text");
    expect(message?.textContent).toContain("Couldn't reach the device.");
    expect(message?.textContent).not.toContain("port 22");
    const raw = root.querySelector<HTMLDetailsElement>("details.vr-raw");
    expect(raw?.open).toBe(false);
    expect(raw?.querySelector("pre")?.textContent).toContain("Connection timed out");
  });

  it("without a deep verify it shows the note and the receipt", () => {
    const root = VerifyReport({
      reachable: true,
      output: "receipt text",
      checksNote: "This build has no manifest to check against.",
    });
    expect(root.querySelector(".vr-note")?.textContent).toBe(
      "This build has no manifest to check against.",
    );
    expect(root.querySelector("pre.watch-result.ok")?.textContent).toBe("receipt text");
  });
});
