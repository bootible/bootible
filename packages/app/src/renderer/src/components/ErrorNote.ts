import type { UserError } from "@bootible/core";
import { el } from "../lib/dom";
import { StatusMessage } from "./StatusMessage";

/**
 * A failure as main reports it (UserError): the message that says what went
 * wrong and what to do, with the raw system text behind a "Show details"
 * disclosure, never as the message itself. An error that sends the user to a
 * web page gets that page as a button.
 */
export function ErrorNote(error: UserError, onRetry?: () => void): HTMLElement {
  const root = StatusMessage({ kind: "error", message: error.message, onRetry });
  if (error.detail) {
    const details = el("details", "media-progress-details");
    details.append(
      el("summary", "", "Show details"),
      el("pre", "media-progress-raw", error.detail),
    );
    root.append(details);
  }
  if (error.link) {
    const link = el("a", "btn-ghost media-progress-link", error.link.label);
    link.href = error.link.url;
    link.target = "_blank";
    link.rel = "noreferrer";
    root.append(link);
  }
  return root;
}
