import { el } from "../lib/dom";
import { uid } from "./Field";

export interface TabSpec {
  id: string;
  label: string;
  /** The panel this tab shows. The component adds the tabpanel role and wiring. */
  panel: HTMLElement;
}

export interface TabsOptions {
  tabs: readonly TabSpec[];
  /** The id of the tab shown first. Defaults to the first tab. */
  selected?: string;
  onChange?(id: string): void;
  /** An accessible name for the tab list, e.g. "How to build". */
  label?: string;
  /** Why the tabs can't be switched right now (a write is running). While set,
   *  the other tabs are disabled and the reason is shown under the list. */
  disabledReason?: string;
}

export interface TabsHandle {
  root: HTMLElement;
  /** The tab list alone, for a caller that places the panels itself. */
  tablist: HTMLElement;
  selected(): string;
  select(id: string): void;
  /** Lock (a reason) or unlock (null) switching tabs. */
  setDisabledReason(reason: string | null): void;
}

/**
 * Tabs following the WAI-ARIA pattern: `tablist` / `tab` / `tabpanel` roles,
 * `aria-selected`, a roving tabindex (Tab enters the list once, on the selected
 * tab), Left/Right/Home/End to move, and activation on focus. There is no
 * native tabs element, so this is the one hand-built copy every screen shares.
 */
export function Tabs(o: TabsOptions): TabsHandle {
  const root = el("div", "tabs");
  const tablist = el("div", "tabs-list");
  tablist.setAttribute("role", "tablist");
  if (o.label) tablist.setAttribute("aria-label", o.label);
  const reasonEl = el("p", "tabs-reason");
  reasonEl.id = uid("tabs-reason");
  reasonEl.hidden = true;
  const base = uid("tabs");

  let current = o.tabs.find((t) => t.id === o.selected)?.id ?? o.tabs[0]?.id ?? "";
  let locked = false;

  const select = (id: string, notify: boolean): void => {
    if (locked || id === current || !o.tabs.some((t) => t.id === id)) return;
    current = id;
    render();
    if (notify) o.onChange?.(id);
  };

  const buttons = o.tabs.map((tab) => {
    const btn = el("button", "tabs-tab", tab.label);
    btn.type = "button";
    btn.id = `${base}-tab-${tab.id}`;
    btn.dataset.tab = tab.id;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-controls", `${base}-panel-${tab.id}`);
    tab.panel.id = `${base}-panel-${tab.id}`;
    tab.panel.classList.add("tabs-panel");
    tab.panel.setAttribute("role", "tabpanel");
    tab.panel.setAttribute("aria-labelledby", btn.id);
    tab.panel.tabIndex = 0;
    btn.addEventListener("click", () => select(tab.id, true));
    return btn;
  });

  function render(): void {
    o.tabs.forEach((tab, i) => {
      const btn = buttons[i];
      if (!btn) return;
      const on = tab.id === current;
      btn.setAttribute("aria-selected", String(on));
      btn.tabIndex = on ? 0 : -1;
      btn.disabled = locked && !on;
      tab.panel.hidden = !on;
    });
  }

  tablist.addEventListener("keydown", (event) => {
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0 || locked) return;
    const last = buttons.length - 1;
    let to: number;
    if (event.key === "ArrowRight") to = at === last ? 0 : at + 1;
    else if (event.key === "ArrowLeft") to = at === 0 ? last : at - 1;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = last;
    else return;
    event.preventDefault();
    const target = o.tabs[to];
    if (!target) return;
    // Activation follows focus: the panels are cheap to show.
    select(target.id, true);
    buttons[to]?.focus();
  });

  const setDisabledReason = (reason: string | null): void => {
    locked = Boolean(reason);
    reasonEl.textContent = reason ?? "";
    reasonEl.hidden = !locked;
    if (locked) tablist.setAttribute("aria-describedby", reasonEl.id);
    else tablist.removeAttribute("aria-describedby");
    render();
  };

  tablist.append(...buttons);
  root.append(tablist, reasonEl, ...o.tabs.map((t) => t.panel));
  setDisabledReason(o.disabledReason ?? null);

  return {
    root,
    tablist,
    selected: () => current,
    select: (id) => select(id, false),
    setDisabledReason,
  };
}
