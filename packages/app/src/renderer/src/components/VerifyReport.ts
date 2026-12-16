import type { DeviceVerifyResult, VerifyCheck } from "@bootible/core";
import { el } from "../lib/dom";
import { type IconName, icon } from "../lib/icons";
import { ErrorNote } from "./ErrorNote";
import { StatusMessage } from "./StatusMessage";

/** Each outcome is an icon and a word, so it never rests on colour or a glyph. */
const MARK: Record<VerifyCheck["status"], { icon: IconName; word: string }> = {
  pass: { icon: "check", word: "Passed" },
  fail: { icon: "x", word: "Failed" },
  skip: { icon: "minus", word: "Skipped" },
};

function checkRow(c: VerifyCheck): HTMLElement {
  const li = el("li", `vr-check vr-${c.status}`);
  const mark = el("span", "vr-mark");
  mark.append(icon(MARK[c.status].icon), el("span", "vr-word", MARK[c.status].word));
  li.append(mark, el("span", "vr-label", c.label));
  if (c.detail) li.append(el("span", "vr-detail muted", c.detail));
  return li;
}

/**
 * A Verify result as a person reads it: a one-line verdict, then every failed
 * check with its reason, then the skipped ones, with the passes folded away.
 * Without a deep verify (an older build with no manifest) it shows the receipt.
 */
export function VerifyReport(result: DeviceVerifyResult): HTMLElement {
  const root = el("div", "verify-report");
  if (!result.reachable && result.error) {
    root.append(ErrorNote({ ...result.error, detail: result.output }));
    return root;
  }
  if (!result.reachable) {
    root.append(
      StatusMessage({
        kind: "error",
        message:
          "Couldn't reach the device. Check it is on, on this network, and that the address and account name are right.",
      }),
    );
    if (result.output) {
      // The raw ssh text is kept for diagnosis, never shown as the message.
      const more = el("details", "vr-raw");
      more.append(el("summary", "", "Show details"), el("pre", "watch-result fail", result.output));
      root.append(more);
    }
    return root;
  }
  if (result.alias) {
    const alias = el("div", "watch-alias");
    alias.append(
      icon("check"),
      "Reachable. From now on you can run ",
      el("code", "", `ssh ${result.alias}`),
      ".",
    );
    root.append(alias);
  }

  const checks = result.checks ?? [];
  const s = result.summary;
  if (!s || checks.length === 0) {
    if (result.checksNote) root.append(el("p", "vr-note muted", result.checksNote));
    root.append(
      el("pre", "watch-result ok", result.output || "Connected, but it returned no receipt yet."),
    );
    return root;
  }

  const verdict = el("p", `vr-verdict ${s.fail ? "fail" : "ok"}`);
  verdict.append(
    icon(s.fail ? "x" : "check"),
    s.fail
      ? `${s.fail} of ${s.total} checks failed`
      : `All ${s.pass} checks passed${s.skip ? ` (${s.skip} not applicable)` : ""}`,
  );
  root.append(verdict);
  const failed = checks.filter((c) => c.status === "fail");
  const skipped = checks.filter((c) => c.status === "skip");
  const passed = checks.filter((c) => c.status === "pass");
  if (failed.length || skipped.length) {
    const list = el("ul", "vr-list");
    list.append(...failed.map(checkRow), ...skipped.map(checkRow));
    root.append(list);
  }
  if (passed.length) {
    const more = el("details", "vr-passed");
    more.append(el("summary", "", `${passed.length} passed`));
    const list = el("ul", "vr-list");
    list.append(...passed.map(checkRow));
    more.append(list);
    root.append(more);
  }
  return root;
}
