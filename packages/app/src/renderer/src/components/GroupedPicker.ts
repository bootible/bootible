import { el } from "../lib/dom";
import { Field } from "./Field";
import { type AsyncStatus, StatusMessage } from "./StatusMessage";

export interface PickerItem {
  id: string;
  label: string;
  /** Secondary line (winget id / short description). */
  sublabel?: string;
  checked: boolean;
  /** Optional pre-built icon/logo node (the ROG app logos; the Deck passes none). */
  icon?: HTMLElement;
  /** A short tag beside the name, e.g. "Recommended". */
  tag?: string;
  /** Extra text the search matches (description, tags, author). */
  keywords?: string;
  /** More about the item, shown in a "Details" disclosure under its row. Built
   *  the first time it is opened, so a long list doesn't load every image. */
  detail?: () => HTMLElement;
}

export interface PickerGroup {
  id: string;
  label: string;
  /** A footnote shown under the group's items. */
  note?: string;
  /** Start expanded. */
  open?: boolean;
  /** Controls shown above the group's items (e.g. "Select recommended"). */
  actions?: HTMLElement[];
  items: readonly PickerItem[];
}

export interface GroupedPickerOptions {
  /** Grouped mode: collapsible groups, each with a select-all header. */
  groups?: readonly PickerGroup[];
  /** Flat mode: one ungrouped list. Used when `groups` is omitted. */
  items?: readonly PickerItem[];
  /** A single item's checkbox was toggled. `groupId` is "" in flat mode. */
  onToggleItem(groupId: string, itemId: string, on: boolean): void;
  /** A group's select-all header was toggled. */
  onToggleGroup?(groupId: string, on: boolean): void;
  /** A group was expanded/collapsed (e.g. to persist open state across re-mounts). */
  onToggleOpen?(groupId: string, open: boolean): void;
  /** Add a search box that filters items across every group. */
  search?: { label: string; placeholder?: string };
  /** The list is still loading, failed to load, or came back empty: shown in
   *  place of the list (ui-ux standard §4.4). */
  status?: AsyncStatus;
  /** Shown when there are no items at all. */
  emptyMessage?: string;
  /** Show a live "N selected" line. Pass a function to word it. */
  selectedCount?: boolean | ((n: number) => string);
}

interface Entry {
  node: HTMLElement;
  check: HTMLInputElement;
  hay: string;
}

interface GroupView {
  /** The group as laid out: its select-all checkbox, then its disclosure. */
  row: HTMLElement;
  details: HTMLDetailsElement;
  entries: Entry[];
  /** The open state the user chose (a search opens groups without changing it). */
  userOpen: boolean;
}

/**
 * The shared checkbox picker for apps, emulators, plugins, removals and the
 * like, on every device. Grouped mode gives each group a select-all header with
 * a live "n / total" count and indeterminate state; flat mode is one list. Both
 * can have a search box, a live selected count, a per-item "Details" disclosure
 * and the loading / error-with-retry / empty states. State is kept in sync
 * INTERNALLY, so the call site never re-renders on a toggle (which would lose
 * the user's expand/collapse and search) and only hears about it via callbacks.
 */
export function GroupedPicker(o: GroupedPickerOptions): HTMLElement {
  const root = el("div", "grouped-picker");
  if (o.status) {
    root.append(StatusMessage(o.status));
    return root;
  }
  const groups = o.groups ?? [];
  const flatItems = o.groups ? [] : (o.items ?? []);
  if (groups.every((g) => g.items.length === 0) && flatItems.length === 0) {
    root.append(
      StatusMessage({ kind: "empty", message: o.emptyMessage ?? "Nothing to choose from." }),
    );
    return root;
  }

  const all: Entry[] = [];
  const views: GroupView[] = [];
  let query = "";

  // ── the live line: matches while searching, and the selected count ──
  const statusEl = el("p", "picker-status");
  statusEl.setAttribute("role", "status");
  statusEl.setAttribute("aria-live", "polite");
  const countText = (n: number): string =>
    typeof o.selectedCount === "function" ? o.selectedCount(n) : `${n} selected`;
  const refreshStatus = (): void => {
    const parts: string[] = [];
    if (query) {
      const shown = all.filter((e) => !e.node.hidden).length;
      parts.push(
        shown === 0 ? `No matches for “${query}”` : `${shown} ${shown === 1 ? "match" : "matches"}`,
      );
    }
    if (o.selectedCount) parts.push(countText(all.filter((e) => e.check.checked).length));
    statusEl.textContent = parts.join(" · ");
    statusEl.hidden = parts.length === 0;
  };

  const itemNode = (groupId: string, it: PickerItem, onChanged: () => void): Entry => {
    const row = el("label", "app-row");
    const cb = el("input", "app-check");
    cb.type = "checkbox";
    cb.dataset.item = it.id;
    cb.checked = it.checked;
    cb.addEventListener("change", () => {
      o.onToggleItem(groupId, it.id, cb.checked);
      onChanged();
      refreshStatus();
    });
    row.append(cb);
    if (it.icon) row.append(it.icon);
    const meta = el("span", "app-meta");
    const name = el("span", "app-name", it.label);
    if (it.tag) name.append(el("span", "row-tag", it.tag));
    meta.append(name);
    if (it.sublabel) meta.append(el("span", "app-id", it.sublabel));
    row.append(meta);

    let node: HTMLElement = row;
    const build = it.detail;
    if (build) {
      node = el("div", "picker-item");
      const more = el("details", "picker-detail");
      const sum = el("summary", "picker-detail-sum", "Details");
      sum.append(el("span", "visually-hidden", ` for ${it.label}`));
      const body = el("div", "picker-detail-body");
      more.addEventListener("toggle", () => {
        if (more.open && body.childElementCount === 0) body.append(build());
      });
      more.append(sum, body);
      node.append(row, more);
    }
    const entry: Entry = {
      node,
      check: cb,
      hay: `${it.label} ${it.sublabel ?? ""} ${it.keywords ?? ""}`.toLowerCase(),
    };
    all.push(entry);
    return entry;
  };

  const groupNode = (group: PickerGroup): HTMLElement => {
    const details = el("details", "app-group");
    details.dataset.group = group.id;
    details.open = Boolean(group.open);
    const row = el("div", "app-group-row");
    const view: GroupView = { row, details, entries: [], userOpen: details.open };
    details.addEventListener("toggle", () => {
      // A search opens matching groups itself; that isn't the user's choice.
      if (query || details.open === view.userOpen) return;
      view.userOpen = details.open;
      o.onToggleOpen?.(group.id, details.open);
    });

    const gcb = el("input", "app-group-check");
    gcb.type = "checkbox";
    // Not data-group: that names the disclosure, which comes after this in the page.
    gcb.dataset.groupCheck = group.id;
    gcb.setAttribute("aria-label", `Select all ${group.label}`);
    const countEl = el("span", "app-group-count", "");

    const refreshHead = (): void => {
      const checks = view.entries.map((e) => e.check);
      const n = checks.filter((c) => c.checked).length;
      gcb.checked = n > 0 && n === checks.length;
      gcb.indeterminate = n > 0 && n < checks.length;
      countEl.textContent = `${n} / ${checks.length}`;
      countEl.classList.toggle("on", n > 0);
    };

    const items = el("div", "app-items");
    if (group.actions?.length) {
      const actions = el("div", "picker-actions");
      actions.append(...group.actions);
      items.append(actions);
    }
    for (const it of group.items) {
      const entry = itemNode(group.id, it, refreshHead);
      view.entries.push(entry);
      items.append(entry.node);
    }

    gcb.addEventListener("change", () => {
      for (const e of view.entries) e.check.checked = gcb.checked;
      o.onToggleGroup?.(group.id, gcb.checked);
      refreshHead();
      refreshStatus();
    });

    if (group.note) items.append(el("p", "app-note", group.note));

    const summary = el("summary", "app-group-sum");
    summary.append(el("span", "app-group-name", group.label), countEl);
    details.append(summary, items);
    // The checkbox sits beside the disclosure, not inside its <summary>: a control
    // inside another control is not reliably offered to a screen reader.
    // The label is the box's target: it grows to 44px for a finger or a
    // controller while the box itself stays the size of every other tick box.
    const pick = el("label", "app-group-pick");
    pick.append(gcb);
    row.append(pick, details);
    refreshHead();
    views.push(view);
    return row;
  };

  const list = el("div", "picker-list");
  if (o.groups) {
    list.append(...groups.map(groupNode));
  } else {
    const flat = el("div", "app-items picker-flat");
    for (const it of flatItems) flat.append(itemNode("", it, () => {}).node);
    list.append(flat);
  }

  const noMatches = el("div", "picker-empty");
  noMatches.hidden = true;

  const applyQuery = (next: string): void => {
    query = next.trim();
    const q = query.toLowerCase();
    for (const e of all) e.node.hidden = q !== "" && !e.hay.includes(q);
    for (const v of views) {
      const any = v.entries.some((e) => !e.node.hidden);
      v.details.hidden = !any;
      v.row.hidden = !any;
      v.details.open = q === "" ? v.userOpen : any;
    }
    const none = q !== "" && all.every((e) => e.node.hidden);
    noMatches.hidden = !none;
    list.hidden = none;
    noMatches.replaceChildren(
      ...(none
        ? [StatusMessage({ kind: "empty", message: `No matches for “${query}”` }, { live: false })]
        : []),
    );
    refreshStatus();
  };

  if (o.search) {
    const input = el("input", "form-control picker-search");
    input.type = "search";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.dataset.field = "search";
    if (o.search.placeholder) input.placeholder = o.search.placeholder;
    input.addEventListener("input", () => applyQuery(input.value));
    root.append(Field({ label: o.search.label, control: input }).root);
  }
  root.append(statusEl, list, noMatches);
  refreshStatus();
  return root;
}
