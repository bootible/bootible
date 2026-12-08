import type { MediaCommand, MediaReceipt } from "../components/MediaBuilder";
import { el, fill } from "./dom";

// The done screen: what was saved, as a receipt, and the file or folder it
// went to. Filled by whichever flow finished; it is only ever a success.

let artifact = "";

/** The file or folder the last finished flow produced, "" for none. */
export function artifactPath(): string {
  return artifact;
}

const COPIED_FOR_MS = 1500;

/** The command as a block that can be selected, with a button that copies it. */
function commandBlock(command: MediaCommand): HTMLElement[] {
  const block = el("pre", "command-lines");
  block.tabIndex = 0;
  block.setAttribute("aria-label", command.label);
  block.append(el("code", "", command.text));

  const status = el("p", "command-status");
  status.setAttribute("role", "status");

  const copy = el("button", "btn-ghost", "Copy command") as HTMLButtonElement;
  copy.type = "button";
  copy.dataset.action = "copy-command";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(command.text);
      copy.textContent = "Copied";
      status.textContent = "Copied.";
      setTimeout(() => {
        copy.textContent = "Copy command";
        status.textContent = "";
      }, COPIED_FOR_MS);
    } catch {
      status.textContent = "Couldn't copy. Select the command and copy it yourself.";
    }
  });
  return [block, copy, status];
}

/** Fill the done screen from a receipt (call before showing it). */
export function showDone(receipt: MediaReceipt): void {
  artifact = receipt.artifactPath ?? "";
  fill("done-eyebrow", receipt.eyebrow);
  fill("done-title", receipt.title);
  fill("done-sub", receipt.sub);
  const command = document.querySelector<HTMLElement>('.view[data-view="done"] .done-command');
  if (command) {
    command.replaceChildren(...(receipt.command ? commandBlock(receipt.command) : []));
    command.hidden = !receipt.command;
  }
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
