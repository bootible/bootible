// Every download bootible has kept on this computer, on the first screen. Each is
// several GB, and the step that uses one sits deep in one device's setup, so this
// is where to get the space back.
import type { KeptItem, KeptRef } from "@bootible/core";
import { DELETE_FAILED, keptSummary } from "../components/KeptDownload";
import { StatusMessage } from "../components/StatusMessage";
import { el } from "../lib/dom";

export interface KeptDownloadsApi {
  keptDownloads(): Promise<KeptItem[]>;
  removeKeptDownload(ref: KeptRef): Promise<boolean>;
  showKeptDownload(ref: KeptRef): Promise<void>;
}

/** Show what is kept in `host`, or hide it when there is nothing. */
export async function showKeptDownloads(host: HTMLElement, api: KeptDownloadsApi): Promise<void> {
  let items: KeptItem[] = [];
  try {
    items = await api.keptDownloads();
  } catch {
    // Can't tell what is kept: nothing to offer.
  }
  if (items.length === 0) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  const title = el("h2", "kept-downloads-title", "Downloads on this computer");
  title.id = "kept-downloads-title";
  title.tabIndex = -1;
  const problem = el("div");
  const list = el("ul", "kept-downloads-list");
  list.append(...items.map((item) => row(item, api, problem, () => void removed(host, api))));
  host.replaceChildren(
    title,
    el(
      "p",
      "form-hint",
      "bootible keeps these so the next USB drive needs no download. Delete any you don't need to get the space back.",
    ),
    list,
    problem,
  );
  host.hidden = false;
}

/** One was deleted: show the rest, and keep keyboard focus on the page. */
async function removed(host: HTMLElement, api: KeptDownloadsApi): Promise<void> {
  await showKeptDownloads(host, api);
  const next =
    host.querySelector<HTMLElement>("#kept-downloads-title") ??
    document.querySelector<HTMLElement>(".platform-list button");
  next?.focus();
}

function row(
  item: KeptItem,
  api: KeptDownloadsApi,
  problem: HTMLElement,
  onRemoved: () => void,
): HTMLElement {
  const root = el("li", "kept-downloads-row");
  const text = el("div");
  text.append(
    el("p", "kept-downloads-name", item.label),
    el("p", "kept-downloads-size", keptSummary(item)),
  );
  const button = (label: string): HTMLButtonElement => {
    const node = el("button", "btn-ghost", label);
    node.type = "button";
    node.setAttribute("aria-label", `${label}: ${item.label}`);
    return node;
  };
  const show = button("Show in folder");
  show.addEventListener("click", () => void api.showKeptDownload(item.ref).catch(() => {}));
  const remove = button("Delete");
  remove.addEventListener("click", () => {
    remove.disabled = true;
    void api
      .removeKeptDownload(item.ref)
      .catch(() => false)
      .then((ok) => {
        if (ok) {
          onRemoved();
          return;
        }
        remove.disabled = false;
        problem.replaceChildren(StatusMessage({ kind: "error", message: DELETE_FAILED }));
      });
  });
  const actions = el("div", "media-actions");
  actions.append(show, remove);
  root.append(text, actions);
  return root;
}
