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
  /** Items that add to this one, as tick boxes under its row. They are shown
   *  while this item is ticked, and unticking it unticks them. */
  children?: readonly PickerItem[];
  /** What this item needs from the person (a file to choose, a setting of its
   *  own), under its row while it is ticked. */
  extra?: readonly HTMLElement[];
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
  /** Further items of the group, each run under a heading of its own. */
  more?: readonly { label: string; items: readonly PickerItem[] }[];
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
  /** The entries of the item's children: counted with it, shown and hidden with it. */
  kids: Entry[];
  /** Show or hide what sits under the row, after its box was changed by code. */
  sync(): void;
}

interface GroupView {
  /** The group as laid out: its select-all checkbox, then its disclosure. */
  row: HTMLElement;
  details: HTMLDetailsElement;
  entries: Entry[];
  /** The group's rows as laid out (children are inside their parent's row). */
  tops: Entry[];
  /** The headings of the group's labelled runs, each with the rows under it. */
  runs: { head: HTMLElement; tops: Entry[] }[];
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
  const empty = (g: PickerGroup): boolean =>
    g.items.length === 0 && (g.more ?? []).every((run) => run.items.length === 0);
  if (groups.every(empty) && flatItems.length === 0) {
    root.append(
      StatusMessage({ kind: "empty", message: o.emptyMessage ?? "Nothing to choose from." }),
    );
    return root;
  }

  // Every tick box, for the selected count; and the rows a search shows or hides.
  const all: Entry[] = [];
  const tops: Entry[] = [];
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
      const shown = tops.filter((e) => !e.node.hidden).length;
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
    const kids: Entry[] = [];
    const under = el("div", "picker-under");
    const sync = (): void => {
      under.hidden = !cb.checked;
    };
    cb.addEventListener("change", () => {
      o.onToggleItem(groupId, it.id, cb.checked);
      // What adds to an item goes with it.
      for (const kid of kids) {
        if (cb.checked || !kid.check.checked) continue;
        kid.check.checked = false;
        o.onToggleItem(groupId, kid.check.dataset.item ?? "", false);
        kid.sync();
      }
      sync();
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
    const hasUnder = Boolean(it.extra?.length || it.children?.length);
    if (build || hasUnder) node = el("div", "picker-item");
    if (build) {
      const more = el("details", "picker-detail");
      const sum = el("summary", "picker-detail-sum", "Details");
      sum.append(el("span", "visually-hidden", ` for ${it.label}`));
      const body = el("div", "picker-detail-body");
      more.addEventListener("toggle", () => {
        if (more.open && body.childElementCount === 0) body.append(build());
      });
      more.append(sum, body);
      node.append(row, more);
    } else if (hasUnder) {
      node.append(row);
    }
    if (hasUnder) {
      under.setAttribute("role", "group");
      under.setAttribute("aria-label", `With ${it.label}`);
      under.append(...(it.extra ?? []));
      for (const child of it.children ?? []) {
        const kid = itemNode(groupId, child, onChanged);
        kids.push(kid);
        under.append(kid.node);
      }
      sync();
      node.append(under);
    }
    const entry: Entry = {
      node,
      check: cb,
      // A search for a child's name finds the row it sits under.
      hay: [
        `${it.label} ${it.sublabel ?? ""} ${it.keywords ?? ""}`.toLowerCase(),
        ...kids.map((kid) => kid.hay),
      ].join(" "),
      kids,
      sync,
    };
    all.push(entry);
    return entry;
  };

  const groupNode = (group: PickerGroup): HTMLElement => {
    const details = el("details", "app-group");
    details.dataset.group = group.id;
    details.open = Boolean(group.open);
    const row = el("div", "app-group-row");
    const view: GroupView = {
      row,
      details,
      entries: [],
      tops: [],
      runs: [],
      userOpen: details.open,
    };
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
    const add = (it: PickerItem): Entry => {
      const entry = itemNode(group.id, it, refreshHead);
      view.entries.push(entry, ...entry.kids);
      view.tops.push(entry);
      tops.push(entry);
      items.append(entry.node);
      return entry;
    };
    for (const it of group.items) add(it);
    for (const run of group.more ?? []) {
      if (run.items.length === 0) continue;
      const head = el("p", "picker-run", run.label);
      items.append(head);
      view.runs.push({ head, tops: run.items.map(add) });
    }

    gcb.addEventListener("change", () => {
      for (const e of view.entries) e.check.checked = gcb.checked;
      for (const e of view.entries) e.sync();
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
    for (const it of flatItems) {
      const entry = itemNode("", it, () => {});
      tops.push(entry);
      flat.append(entry.node);
    }
    list.append(flat);
  }

  const noMatches = el("div", "picker-empty");
  noMatches.hidden = true;

  const applyQuery = (next: string): void => {
    query = next.trim();
    const q = query.toLowerCase();
    for (const e of tops) e.node.hidden = q !== "" && !e.hay.includes(q);
    for (const v of views) {
      for (const run of v.runs) run.head.hidden = run.tops.every((e) => e.node.hidden);
      const any = v.tops.some((e) => !e.node.hidden);
      v.details.hidden = !any;
      v.row.hidden = !any;
      v.details.open = q === "" ? v.userOpen : any;
    }
    const none = q !== "" && tops.every((e) => e.node.hidden);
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
