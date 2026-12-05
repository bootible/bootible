import type { MediaReceipt } from "../components/MediaBuilder";
import { el, fill } from "./dom";

// The done screen: what was saved, as a receipt, and the file or folder it
// went to. Filled by whichever flow finished; it is only ever a success.

let artifact = "";

/** The file or folder the last finished flow produced, "" for none. */
export function artifactPath(): string {
  return artifact;
}

/** Fill the done screen from a receipt (call before showing it). */
export function showDone(receipt: MediaReceipt): void {
  artifact = receipt.artifactPath ?? "";
  fill("done-eyebrow", receipt.eyebrow);
  fill("done-title", receipt.title);
  fill("done-sub", receipt.sub);
  const host = document.querySelector<HTMLElement>('.view[data-view="done"] .receipt');
  host?.replaceChildren(
    ...receipt.rows.map(([key, value]) => {
      const row = el("div", "rline");
      row.append(el("span", "mark"), el("span", "rkey", key), el("span", "rval", value));
      return row;
    }),
  );
  const open = document.querySelector<HTMLElement>('[data-action="open-artifact"]');
  if (open) open.hidden = artifact === "";
}
