// A download bootible has kept on this computer (the Windows ISO, the SteamOS
// image): says where it is, and offers to show it or delete it. The image step
// it sits in says what that means for the write.
import type { KeptDownload, KeptRef } from "@bootible/core";
import { el } from "../lib/dom";
import { StatusMessage } from "./StatusMessage";

export interface KeptDownloadApi {
  keptDownload(ref: KeptRef): Promise<KeptDownload | null>;
  removeKeptDownload(ref: KeptRef): Promise<boolean>;
  showKeptDownload(ref: KeptRef): Promise<void>;
}

/** "8 December 2026, 5.4 GB". */
export function keptSummary(kept: KeptDownload, locale?: string): string {
  const day = new Date(kept.savedAt).toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return `${day}, ${(kept.sizeBytes / 1024 ** 3).toFixed(1)} GB`;
}

export interface KeptDownloadRow {
  root: HTMLElement;
  /** Look up `ref` and show it if it is kept. Resolves to what was found, or to
   *  null when there is nothing kept or a later call has taken over. */
  load(ref: KeptRef | null): Promise<KeptDownload | null>;
}

export const DELETE_FAILED =
  "Couldn't delete the download. If a USB drive is being written, wait for that to finish. Otherwise close anything that has the file open, then try again.";

/**
 * @param onRemoved called after the download has been deleted, so the step can
 *   say it will download again and put focus somewhere that still exists.
 */
export function KeptDownloadRow(
  api: KeptDownloadApi | undefined,
  onRemoved: () => void,
): KeptDownloadRow {
  const root = el("div", "kept-download");
  root.hidden = true;
  const where = el("p", "form-hint kept-download-path");
  where.dataset.field = "kept-path";
  const show = el("button", "btn-ghost", "Show in folder");
  show.type = "button";
  show.dataset.action = "show-kept";
  const remove = el("button", "btn-ghost", "Delete the download");
  remove.type = "button";
  remove.dataset.action = "delete-kept";
  const actions = el("div", "media-actions");
  actions.append(show, remove);
  const problem = el("div", "kept-download-problem");
  root.append(where, actions, problem);

  let current: KeptRef | null = null;

  show.addEventListener("click", () => {
    if (current) void api?.showKeptDownload(current).catch(() => {});
  });
  remove.addEventListener("click", () => {
    const ref = current;
    if (!ref || !api) return;
    remove.disabled = true;
    void (async () => {
      let ok = false;
      try {
        ok = await api.removeKeptDownload(ref);
      } catch {}
      remove.disabled = false;
      if (!ok) {
        problem.replaceChildren(StatusMessage({ kind: "error", message: DELETE_FAILED }));
        return;
      }
      root.hidden = true;
      onRemoved();
    })();
  });

  return {
    root,
    async load(ref) {
      current = ref;
      problem.replaceChildren();
      let kept: KeptDownload | null = null;
      if (ref && api) {
        try {
          kept = await api.keptDownload(ref);
        } catch {
          // Can't tell: treated as not kept, and the write downloads it.
        }
      }
      if (current !== ref) return null;
      where.textContent = kept ? `Kept at ${kept.path}` : "";
      root.hidden = !kept;
      return kept;
    },
  };
}
