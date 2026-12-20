// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { GroupedPicker, type PickerGroup } from "./GroupedPicker";

const get = <T extends Element>(r: Element, s: string): T => {
  const found = r.querySelector<T>(s);
  if (!found) throw new Error(`element not found: ${s}`);
  return found;
};
const all = <T extends Element>(r: Element, s: string): T[] => [...r.querySelectorAll<T>(s)];
const fire = (el: Element, t: string) => el.dispatchEvent(new Event(t, { bubbles: true }));
/** A group's select-all checkbox: it sits beside the group's disclosure, not in it. */
const headCheck = (r: Element, group: string) =>
  get<HTMLInputElement>(r, `.app-group-check[data-group-check="${group}"]`);

const groups: PickerGroup[] = [
  {
    id: "media",
    label: "Media",
    open: true,
    items: [
      { id: "vlc", label: "VLC", sublabel: "org.videolan.VLC", checked: true },
      { id: "spotify", label: "Spotify", checked: false },
    ],
  },
  {
    id: "tools",
    label: "Tools",
    note: "Handy extras.",
    items: [{ id: "7zip", label: "7-Zip", checked: false }],
  },
];

describe("GroupedPicker", () => {
  it("renders a group per group and an item per item, respecting open state", () => {
    const root = GroupedPicker({ groups, onToggleItem: vi.fn(), onToggleGroup: vi.fn() });
    expect(all(root, "details.app-group")).toHaveLength(2);
    expect(all(root, ".app-row")).toHaveLength(3);
    expect(get<HTMLDetailsElement>(root, '[data-group="media"]').open).toBe(true);
    expect(get<HTMLDetailsElement>(root, '[data-group="tools"]').open).toBe(false);
  });

  it("shows the group count + indeterminate state from the items", () => {
    const root = GroupedPicker({ groups, onToggleItem: vi.fn(), onToggleGroup: vi.fn() });
    const media = get<HTMLDetailsElement>(root, '[data-group="media"]');
    expect(get(media, ".app-group-count").textContent).toBe("1 / 2");
    expect(headCheck(root, "media").indeterminate).toBe(true);
    expect(headCheck(root, "media").checked).toBe(false);
  });

  it("renders the sublabel, note and icon when provided", () => {
    const icon = document.createElement("img");
    const root = GroupedPicker({
      groups: [{ id: "g", label: "G", items: [{ id: "a", label: "A", checked: false, icon }] }],
      onToggleItem: vi.fn(),
      onToggleGroup: vi.fn(),
    });
    expect(get(root, ".app-row").contains(icon)).toBe(true);
    const withNote = GroupedPicker({ groups, onToggleItem: vi.fn(), onToggleGroup: vi.fn() });
    expect(get(withNote, '[data-group="tools"] .app-note').textContent).toBe("Handy extras.");
    expect(get(withNote, '[data-group="media"] .app-id').textContent).toBe("org.videolan.VLC");
  });

  it("emits onToggleItem and updates the group head without a re-render", () => {
    const onToggleItem = vi.fn();
    const root = GroupedPicker({ groups, onToggleItem, onToggleGroup: vi.fn() });
    const media = get<HTMLDetailsElement>(root, '[data-group="media"]');
    const spotify = get<HTMLInputElement>(media, '[data-item="spotify"]');
    spotify.checked = true;
    fire(spotify, "change");
    expect(onToggleItem).toHaveBeenCalledWith("media", "spotify", true);
    // Head now reflects 2/2 → checked, not indeterminate (self-maintained).
    expect(get(media, ".app-group-count").textContent).toBe("2 / 2");
    expect(headCheck(root, "media").checked).toBe(true);
    expect(headCheck(root, "media").indeterminate).toBe(false);
  });

  it("select-all ticks every item and emits onToggleGroup", () => {
    const onToggleGroup = vi.fn();
    const root = GroupedPicker({ groups, onToggleItem: vi.fn(), onToggleGroup });
    const media = get<HTMLDetailsElement>(root, '[data-group="media"]');
    const head = headCheck(root, "media");
    head.checked = true;
    fire(head, "change");
    expect(onToggleGroup).toHaveBeenCalledWith("media", true);
    expect(all<HTMLInputElement>(media, ".app-check").every((c) => c.checked)).toBe(true);
    expect(get(media, ".app-group-count").textContent).toBe("2 / 2");
  });

  it("reports expand/collapse via onToggleOpen", () => {
    const onToggleOpen = vi.fn();
    const root = GroupedPicker({
      groups,
      onToggleItem: vi.fn(),
      onToggleGroup: vi.fn(),
      onToggleOpen,
    });
    const tools = get<HTMLDetailsElement>(root, '[data-group="tools"]');
    tools.open = true;
    fire(tools, "toggle");
    expect(onToggleOpen).toHaveBeenCalledWith("tools", true);
  });
});

describe("GroupedPicker: names, counts and tags", () => {
  it("names each group's select-all checkbox (finding 76)", () => {
    const root = GroupedPicker({ groups, onToggleItem: vi.fn(), onToggleGroup: vi.fn() });
    expect(
      all<HTMLInputElement>(root, ".app-group-check").map((c) => c.getAttribute("aria-label")),
    ).toEqual(["Select all Media", "Select all Tools"]);
  });

  it("every item is a label, so its text ticks the box", () => {
    const onToggleItem = vi.fn();
    const root = GroupedPicker({ groups, onToggleItem });
    document.body.append(root);
    const row = get<HTMLElement>(root, '[data-item="spotify"]').closest("label");
    expect(row).not.toBeNull();
    get<HTMLElement>(row as Element, ".app-name").click();
    expect(onToggleItem).toHaveBeenCalledWith("media", "spotify", true);
    root.remove();
  });

  it("keeps a live selected count when asked", () => {
    const root = GroupedPicker({ groups, onToggleItem: vi.fn(), selectedCount: true });
    const status = get<HTMLElement>(root, ".picker-status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("1 selected");
    const spotify = get<HTMLInputElement>(root, '[data-item="spotify"]');
    spotify.checked = true;
    fire(spotify, "change");
    expect(status.textContent).toBe("2 selected");
    const head = headCheck(root, "media");
    head.checked = false;
    fire(head, "change");
    expect(status.textContent).toBe("0 selected");
  });

  it("words the count with the caller's function, and hides the line when unused", () => {
    const worded = GroupedPicker({
      groups,
      onToggleItem: vi.fn(),
      selectedCount: (n) => `${n} to remove`,
    });
    expect(get(worded, ".picker-status").textContent).toBe("1 to remove");
    const plain = GroupedPicker({ groups, onToggleItem: vi.fn() });
    expect(get<HTMLElement>(plain, ".picker-status").hidden).toBe(true);
  });

  it("shows an item tag and a group's actions", () => {
    const action = document.createElement("button");
    const root = GroupedPicker({
      groups: [
        {
          id: "g",
          label: "G",
          actions: [action],
          items: [{ id: "a", label: "A", checked: false, tag: "Recommended" }],
        },
      ],
      onToggleItem: vi.fn(),
    });
    expect(get(root, ".app-name .row-tag").textContent).toBe("Recommended");
    expect(get(root, ".picker-actions").contains(action)).toBe(true);
  });
});

describe("GroupedPicker: search", () => {
  const mount = (onToggleOpen = vi.fn()) => {
    const root = GroupedPicker({
      groups,
      onToggleItem: vi.fn(),
      onToggleOpen,
      search: { label: "Search apps", placeholder: "Name or id" },
      selectedCount: true,
    });
    const input = get<HTMLInputElement>(root, "[data-field=search]");
    const type = (text: string) => {
      input.value = text;
      fire(input, "input");
    };
    const hidden = (id: string) =>
      (get<HTMLInputElement>(root, `[data-item="${id}"]`).closest(".app-row") as HTMLElement)
        .hidden;
    return { root, input, type, hidden, onToggleOpen };
  };

  it("has a labelled search input", () => {
    const { root, input } = mount();
    expect(input.type).toBe("search");
    expect(get<HTMLLabelElement>(root, "label.form-field-label").htmlFor).toBe(input.id);
    expect(get(root, "label.form-field-label").textContent).toBe("Search apps");
  });

  it("filters items across groups by name and sublabel, opening the groups that match", () => {
    const { root, type, hidden } = mount();
    type("zip");
    expect(hidden("7zip")).toBe(false);
    expect(hidden("vlc")).toBe(true);
    expect(hidden("spotify")).toBe(true);
    expect(get<HTMLDetailsElement>(root, '[data-group="media"]').hidden).toBe(true);
    const tools = get<HTMLDetailsElement>(root, '[data-group="tools"]');
    expect(tools.hidden).toBe(false);
    expect(tools.open).toBe(true);
    type("VIDEOLAN");
    expect(hidden("vlc")).toBe(false);
    expect(hidden("7zip")).toBe(true);
  });

  it("announces the number of matches with the selected count", () => {
    const { root, type } = mount();
    type("spot");
    expect(get(root, ".picker-status").textContent).toBe("1 match · 1 selected");
    type("i"); // Spotify, org.videolan.VLC, 7-Zip
    expect(get(root, ".picker-status").textContent).toBe("3 matches · 1 selected");
  });

  it("shows “No matches” with the query when nothing matches", () => {
    const { root, type } = mount();
    type("zzz");
    expect(get(root, ".picker-empty .status-empty").textContent).toBe("No matches for “zzz”");
    expect(get(root, ".picker-status").textContent).toBe("No matches for “zzz” · 1 selected");
    expect(get<HTMLElement>(root, ".picker-list").hidden).toBe(true);
  });

  it("clearing the search restores every item and each group's own open state", () => {
    const { root, type, hidden, onToggleOpen } = mount();
    type("zip");
    const tools = get<HTMLDetailsElement>(root, '[data-group="tools"]');
    fire(tools, "toggle"); // the browser reports the search opening it
    type("");
    expect(hidden("vlc")).toBe(false);
    expect(get<HTMLDetailsElement>(root, '[data-group="media"]').hidden).toBe(false);
    expect(get<HTMLDetailsElement>(root, '[data-group="media"]').open).toBe(true);
    expect(tools.open).toBe(false);
    fire(tools, "toggle");
    // Opening for a search is not the user's choice: it is never persisted.
    expect(onToggleOpen).not.toHaveBeenCalled();
    expect(get<HTMLElement>(root, ".picker-empty").hidden).toBe(true);
  });

  it("matches an item's keywords", () => {
    const root = GroupedPicker({
      items: [
        { id: "a", label: "CSS Loader", checked: false, keywords: "themes styling" },
        { id: "b", label: "PowerTools", checked: false },
      ],
      onToggleItem: vi.fn(),
      search: { label: "Search plugins" },
    });
    const input = get<HTMLInputElement>(root, "[data-field=search]");
    input.value = "theme";
    fire(input, "input");
    expect(all<HTMLElement>(root, ".app-row").map((r) => r.hidden)).toEqual([false, true]);
  });
});

describe("GroupedPicker: flat mode and details", () => {
  it("renders one ungrouped list and reports toggles with an empty group id", () => {
    const onToggleItem = vi.fn();
    const root = GroupedPicker({
      items: [
        { id: "bw", label: "Bitwarden", checked: true },
        { id: "kp", label: "KeePassXC", checked: false },
      ],
      onToggleItem,
    });
    expect(root.querySelector("details.app-group")).toBeNull();
    expect(all(root, ".picker-flat .app-row")).toHaveLength(2);
    const kp = get<HTMLInputElement>(root, '[data-item="kp"]');
    kp.checked = true;
    fire(kp, "change");
    expect(onToggleItem).toHaveBeenCalledWith("", "kp", true);
  });

  it("puts an item's details in a native disclosure, built the first time it opens", () => {
    const build = vi.fn(() => {
      const p = document.createElement("p");
      p.textContent = "Loads custom themes.";
      return p;
    });
    const root = GroupedPicker({
      items: [{ id: "css", label: "CSS Loader", checked: false, detail: build }],
      onToggleItem: vi.fn(),
    });
    const more = get<HTMLDetailsElement>(root, "details.picker-detail");
    expect(get(more, "summary").textContent).toBe("Details for CSS Loader");
    expect(build).not.toHaveBeenCalled();
    more.open = true;
    fire(more, "toggle");
    expect(get(more, ".picker-detail-body").textContent).toBe("Loads custom themes.");
    more.open = false;
    fire(more, "toggle");
    more.open = true;
    fire(more, "toggle");
    expect(build).toHaveBeenCalledOnce();
    // The checkbox row is still a label of its own: the disclosure sits beside it.
    expect(get(root, ".picker-item > label.app-row")).not.toBeNull();
  });
});

describe("GroupedPicker: async states", () => {
  it("shows loading in place of the list", () => {
    const root = GroupedPicker({
      status: { kind: "loading", message: "Loading apps…" },
      onToggleItem: vi.fn(),
    });
    expect(get(root, ".status-loading").textContent).toBe("Loading apps…");
    expect(root.querySelector(".picker-list")).toBeNull();
  });

  it("shows an error with Retry, never an empty list", () => {
    const onRetry = vi.fn();
    const root = GroupedPicker({
      status: { kind: "error", message: "Couldn't load the app list.", onRetry },
      onToggleItem: vi.fn(),
    });
    expect(get(root, ".status-error").textContent).toContain("Couldn't load the app list.");
    get<HTMLButtonElement>(root, ".status-retry").click();
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("shows an empty state when there is nothing to choose from", () => {
    expect(
      get(GroupedPicker({ groups: [], onToggleItem: vi.fn() }), ".status-empty").textContent,
    ).toBe("Nothing to choose from.");
    expect(
      get(
        GroupedPicker({ items: [], emptyMessage: "No plugins.", onToggleItem: vi.fn() }),
        ".status-empty",
      ).textContent,
    ).toBe("No plugins.");
  });
});

describe("GroupedPicker: what sits under an item", () => {
  // The picker is not in the page here, so a box is changed as the page would.
  const flip = (box: HTMLInputElement): void => {
    box.checked = !box.checked;
    fire(box, "change");
  };
  const build = (onToggleItem = vi.fn(), onToggleGroup = vi.fn()) => {
    const file = document.createElement("button");
    file.dataset.action = "choose-file";
    const root = GroupedPicker({
      groups: [
        {
          id: "front",
          label: "Front ends",
          open: true,
          items: [{ id: "cocoon", label: "Cocoon", checked: false }],
          more: [
            {
              label: "You bring the APK",
              items: [
                {
                  id: "esde",
                  label: "ES-DE",
                  checked: false,
                  extra: [file],
                  children: [{ id: "companion", label: "ES-DE Companion", checked: false }],
                },
              ],
            },
          ],
        },
      ],
      search: { label: "Search" },
      selectedCount: true,
      onToggleItem,
      onToggleGroup,
    });
    const box = (id: string) => get<HTMLInputElement>(root, `[data-item="${id}"]`);
    const under = get<HTMLElement>(root, ".picker-under");
    return { root, box, under, file, onToggleItem, onToggleGroup };
  };

  it("puts a run of items under its own heading, counted with the group", () => {
    const { root } = build();
    expect(get(root, ".picker-run").textContent).toBe("You bring the APK");
    expect(get(root, ".app-group-count").textContent).toBe("0 / 3");
  });

  it("shows an item's extras and children only while it is ticked", () => {
    const { box, under, file } = build();
    expect(under.hidden).toBe(true);
    expect(under.contains(file)).toBe(true);
    expect(under.contains(box("companion"))).toBe(true);
    expect(under.getAttribute("role")).toBe("group");
    expect(under.getAttribute("aria-label")).toBe("With ES-DE");
    flip(box("esde"));
    expect(under.hidden).toBe(false);
  });

  it("unticking an item unticks what adds to it, and says so", () => {
    const { root, box, under, onToggleItem } = build();
    flip(box("esde"));
    flip(box("companion"));
    expect(get(root, ".app-group-count").textContent).toBe("2 / 3");
    flip(box("esde"));
    expect(box("companion").checked).toBe(false);
    expect(under.hidden).toBe(true);
    expect(onToggleItem.mock.calls).toEqual([
      ["front", "esde", true],
      ["front", "companion", true],
      ["front", "esde", false],
      ["front", "companion", false],
    ]);
    expect(get(root, ".app-group-count").textContent).toBe("0 / 3");
    expect(get(root, ".picker-status").textContent).toBe("0 selected");
  });

  it("select-all ticks children too and opens what is under each item", () => {
    const { root, box, under, onToggleGroup } = build();
    flip(headCheck(root, "front"));
    expect(onToggleGroup).toHaveBeenCalledWith("front", true);
    expect(box("companion").checked).toBe(true);
    expect(under.hidden).toBe(false);
    flip(headCheck(root, "front"));
    expect(under.hidden).toBe(true);
  });

  it("a search for a child finds the row it sits under, and hides an empty run's heading", () => {
    const { root } = build();
    const search = get<HTMLInputElement>(root, "[data-field=search]");
    search.value = "companion";
    fire(search, "input");
    expect(get<HTMLElement>(root, ".picker-item").hidden).toBe(false);
    expect(get<HTMLElement>(root, ".picker-run").hidden).toBe(false);
    expect(get(root, ".picker-status").textContent).toBe("1 match · 0 selected");
    search.value = "cocoon";
    fire(search, "input");
    expect(get<HTMLElement>(root, ".picker-item").hidden).toBe(true);
    expect(get<HTMLElement>(root, ".picker-run").hidden).toBe(true);
  });
});
