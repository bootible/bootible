// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiskPicker, type DiskRow, describeDisk } from "./DiskPicker";

const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => document.body.replaceChildren());
const rows: DiskRow[] = [
  { number: 1, name: "SanDisk", sizeGb: 32, letters: "E:", label: "BOOTIBLE" },
  { number: 2, name: "Generic", sizeGb: 64, letters: "", label: "" }, // no drive letter
];

describe("DiskPicker", () => {
  it("shows a loading state, then the disks", async () => {
    const { root, refresh } = DiskPicker({
      fetch: async () => rows,
      mode: "letter",
      selected: "",
      onSelect: vi.fn(),
    });
    const p = refresh();
    expect(root.querySelector(".status-loading")).not.toBeNull();
    await p;
    expect(root.querySelectorAll(".disk-radio")).toHaveLength(2);
  });

  it("shows an empty state when no disks", async () => {
    const { root, refresh } = DiskPicker({
      fetch: async () => [],
      mode: "letter",
      selected: "",
      onSelect: vi.fn(),
    });
    await refresh();
    expect(root.querySelector(".status-empty")).not.toBeNull();
  });

  it("shows error-with-retry when the fetch throws, and retry re-fetches", async () => {
    let calls = 0;
    const { root, refresh } = DiskPicker({
      fetch: async () => {
        calls++;
        if (calls === 1) throw new Error("boom");
        return rows;
      },
      mode: "letter",
      selected: "",
      onSelect: vi.fn(),
    });
    await refresh();
    const retry = root.querySelector(".status-retry");
    expect(retry).not.toBeNull();
    (retry as HTMLElement).dispatchEvent(new Event("click", { bubbles: true }));
    await flush();
    expect(root.querySelectorAll(".disk-radio")).toHaveLength(2);
  });

  it("in letter mode disables a disk with no drive letter and selects by letter", async () => {
    const onSelect = vi.fn();
    const { root, refresh } = DiskPicker({
      fetch: async () => rows,
      mode: "letter",
      selected: "",
      onSelect,
    });
    document.body.append(root); // a radio only reports a change while in the document
    await refresh();
    const btns = [...root.querySelectorAll<HTMLInputElement>(".disk-radio")];
    expect(btns[0]?.dataset.diskKey).toBe("E");
    expect(btns[1]?.disabled).toBe(true); // no drive letter
    btns[0]?.click();
    expect(onSelect).toHaveBeenCalledWith("E");
    expect(btns[0]?.checked).toBe(true);
    expect(btns[0]?.closest(".disk-card")?.classList.contains("is-sel")).toBe(true);
  });

  it("in number mode keys by disk number and allows a letterless disk", async () => {
    const onSelect = vi.fn();
    const { root, refresh } = DiskPicker({
      fetch: async () => rows,
      mode: "number",
      selected: "",
      onSelect,
    });
    document.body.append(root); // a radio only reports a change while in the document
    await refresh();
    const btns = [...root.querySelectorAll<HTMLInputElement>(".disk-radio")];
    expect(btns[0]?.dataset.diskKey).toBe("1");
    expect(btns[1]?.disabled).toBe(false); // flash uses the whole disk; no letter needed
    btns[1]?.click();
    expect(onSelect).toHaveBeenCalledWith("2");
  });
});

describe("DiskPicker: a stale selection never survives (finding 29)", () => {
  const sandisk: DiskRow = { number: 1, name: "SanDisk", sizeGb: 32, letters: "E:", label: "" };
  const kingston: DiskRow = { number: 1, name: "Kingston", sizeGb: 64, letters: "E:", label: "" };

  function mount(mode: "letter" | "number" = "number") {
    let disks: DiskRow[] = [sandisk];
    let fail = false;
    const rearm = document.createElement("input");
    rearm.type = "checkbox";
    const onRearm = vi.fn();
    rearm.addEventListener("change", onRearm);
    const onChange = vi.fn();
    const onSelect = vi.fn();
    const picker = DiskPicker({
      fetch: async () => {
        if (fail) throw new Error("boom");
        return disks;
      },
      mode,
      selected: "",
      onSelect,
      onChange,
      rearm,
    });
    document.body.append(picker.root);
    const pick = (i = 0) =>
      picker.root.querySelectorAll<HTMLInputElement>(".disk-radio")[i]?.click();
    return {
      picker,
      rearm,
      onRearm,
      onChange,
      onSelect,
      pick,
      setDisks: (next: DiskRow[]) => {
        disks = next;
      },
      setFail: (next: boolean) => {
        fail = next;
      },
    };
  }

  it("reports the picked disk and checks its radio", async () => {
    const m = mount();
    await m.picker.refresh();
    m.pick();
    expect(m.onChange).toHaveBeenCalledWith(sandisk);
    expect(m.picker.selectedDisk()).toEqual(sandisk);
    expect(m.picker.root.querySelector<HTMLInputElement>(".disk-radio")?.checked).toBe(true);
  });

  it("keeps the selection and the confirmation when the same disk is still there", async () => {
    const m = mount();
    await m.picker.refresh();
    m.pick();
    m.rearm.checked = true;
    await m.picker.refresh();
    expect(m.picker.selectedDisk()).toEqual(sandisk);
    expect(m.rearm.checked).toBe(true);
    expect(m.picker.root.querySelector(".disk-card")?.classList.contains("is-sel")).toBe(true);
    expect(m.picker.root.querySelector<HTMLInputElement>(".disk-radio")?.checked).toBe(true);
  });

  it("clears the selection and unticks the confirmation when the disk is gone", async () => {
    const m = mount();
    await m.picker.refresh();
    m.pick();
    m.rearm.checked = true;
    m.setDisks([]);
    await m.picker.refresh();
    expect(m.picker.selectedDisk()).toBeNull();
    expect(m.rearm.checked).toBe(false);
    expect(m.onRearm).toHaveBeenCalledTimes(1); // listeners hear the untick
    expect(m.onChange).toHaveBeenLastCalledWith(null);
  });

  it("clears when a different stick now has the same disk number", async () => {
    const m = mount("number");
    await m.picker.refresh();
    m.pick();
    m.rearm.checked = true;
    m.setDisks([kingston]); // same number 1, different drive
    await m.picker.refresh();
    expect(m.picker.selectedDisk()).toBeNull();
    expect(m.rearm.checked).toBe(false);
    expect(m.picker.root.querySelector(".is-sel")).toBeNull();
  });

  it("clears when a different stick now has the same drive letter", async () => {
    const m = mount("letter");
    await m.picker.refresh();
    m.pick();
    m.rearm.checked = true;
    m.setDisks([kingston]);
    await m.picker.refresh();
    expect(m.picker.selectedDisk()).toBeNull();
    expect(m.rearm.checked).toBe(false);
  });

  it("clears when the drives can't be read", async () => {
    const m = mount();
    await m.picker.refresh();
    m.pick();
    m.rearm.checked = true;
    m.setFail(true);
    await m.picker.refresh();
    expect(m.picker.selectedDisk()).toBeNull();
    expect(m.rearm.checked).toBe(false);
    expect(m.picker.root.querySelector(".status-retry")).not.toBeNull();
  });

  it("unticks the confirmation when another disk is picked, not when the same one is", async () => {
    const m = mount();
    const other: DiskRow = { number: 2, name: "Generic", sizeGb: 16, letters: "F:", label: "" };
    m.setDisks([sandisk, other]);
    await m.picker.refresh();
    m.pick(0);
    m.rearm.checked = true;
    m.pick(0);
    expect(m.rearm.checked).toBe(true);
    m.pick(1);
    expect(m.rearm.checked).toBe(false);
    expect(m.picker.selectedDisk()).toEqual(other);
  });

  it("never reports a cleared selection through onSelect", async () => {
    const m = mount();
    await m.picker.refresh();
    m.pick();
    m.setDisks([]);
    await m.picker.refresh();
    expect(m.onSelect).toHaveBeenCalledTimes(1);
    expect(m.onSelect).toHaveBeenCalledWith("1");
  });

  it("locks every disk while disabled and restores only the usable ones", async () => {
    const m = mount("letter");
    m.setDisks([sandisk, { number: 2, name: "Raw", sizeGb: 8, letters: "", label: "" }]);
    await m.picker.refresh();
    const btns = () => [...m.picker.root.querySelectorAll<HTMLInputElement>(".disk-radio")];
    m.picker.setDisabled(true);
    expect(btns().map((b) => b.disabled)).toEqual([true, true]);
    m.pick(0);
    expect(m.onSelect).not.toHaveBeenCalled();
    m.picker.setDisabled(false);
    expect(btns().map((b) => b.disabled)).toEqual([false, true]);
  });
});

describe("DiskPicker: native radios and its own Refresh (findings 49, 72)", () => {
  function mount(mode: "letter" | "number" = "letter") {
    let disks = rows;
    const onRefreshed = vi.fn();
    const fetch = vi.fn(async () => disks);
    const picker = DiskPicker({ fetch, mode, selected: "", onSelect: vi.fn(), onRefreshed });
    document.body.append(picker.root);
    const radios = () => [...picker.root.querySelectorAll<HTMLInputElement>(".disk-radio")];
    const refreshBtn = picker.root.querySelector<HTMLButtonElement>(
      "[data-action=refresh]",
    ) as HTMLButtonElement;
    return {
      picker,
      radios,
      refreshBtn,
      fetch,
      onRefreshed,
      setDisks: (next: DiskRow[]) => {
        disks = next;
      },
    };
  }

  it("groups the drives as radios in a fieldset named Target drive", async () => {
    const m = mount();
    await m.picker.refresh();
    const set = m.picker.root.querySelector("fieldset");
    expect(set?.querySelector("legend")?.textContent).toBe("Target drive");
    expect(m.radios().every((r) => r.type === "radio" && set?.contains(r))).toBe(true);
    expect(new Set(m.radios().map((r) => r.name)).size).toBe(1);
    // Each radio sits in a label carrying the drive's name, so it has a name.
    expect(m.radios()[0]?.closest("label")?.textContent).toContain("BOOTIBLE (E:)");
  });

  it("takes a caller's legend", () => {
    const picker = DiskPicker({
      fetch: async () => rows,
      mode: "number",
      selected: "",
      onSelect: vi.fn(),
      legend: "Drive to reimage",
    });
    expect(picker.root.querySelector("legend")?.textContent).toBe("Drive to reimage");
  });

  it("marks only the chosen drive, by its radio and its card", async () => {
    const m = mount("number");
    await m.picker.refresh();
    m.radios()[1]?.click();
    expect(m.radios().map((r) => r.checked)).toEqual([false, true]);
    expect(
      [...m.picker.root.querySelectorAll(".disk-card")].map((c) => c.classList.contains("is-sel")),
    ).toEqual([false, true]);
  });

  it("won't let a drive be chosen while a write is still using it, and says why", async () => {
    const busy = "A write started earlier is still using this drive.";
    const { root, refresh } = DiskPicker({
      fetch: async () => [{ ...rows[0], busy } as DiskRow],
      mode: "number",
      selected: "1",
      onSelect: vi.fn(),
    });
    await refresh();
    const radio = root.querySelector<HTMLInputElement>(".disk-radio");
    expect(radio?.disabled).toBe(true);
    expect(radio?.checked).toBe(false);
    expect(root.querySelector(".disk-option-reason")?.textContent).toBe(busy);
  });

  it("tells two sticks of one model apart by name where there are no drive letters", async () => {
    const stick = { name: "Flash Drive", sizeGb: 119.5, letters: "" };
    const sticks: DiskRow[] = [
      { ...stick, number: 8, label: "BOOTIBLE" },
      { ...stick, number: 9, label: "MEMTEST86" },
    ];
    const { root, refresh } = DiskPicker({
      fetch: async () => sticks,
      mode: "number",
      selected: "",
      onSelect: vi.fn(),
    });
    await refresh();
    const text = (selector: string) =>
      [...root.querySelectorAll(selector)].map((e) => e.textContent);
    expect(text(".disk-name")).toEqual(["BOOTIBLE", "MEMTEST86"]);
    expect(text(".disk-size")).toEqual(["Flash Drive · 119.5 GB", "Flash Drive · 119.5 GB"]);
    expect(sticks.map(describeDisk)).toEqual([
      "Flash Drive, 119.5 GB (“BOOTIBLE”)",
      "Flash Drive, 119.5 GB (“MEMTEST86”)",
    ]);
  });

  it("warns about a drive connected too slowly, read with its radio, and still lets it be chosen", async () => {
    const { root, refresh } = DiskPicker({
      fetch: async () => [{ ...rows[0], slow: true } as DiskRow, rows[0] as DiskRow],
      mode: "number",
      selected: "",
      onSelect: vi.fn(),
    });
    await refresh();
    const [slow, fine] = root.querySelectorAll<HTMLInputElement>(".disk-radio");
    const reason = root.querySelectorAll(".disk-option-reason");
    expect(reason).toHaveLength(1);
    expect(reason[0]?.textContent).toMatch(/connected very slowly.*different adapter or dock/);
    expect(slow?.disabled).toBe(false);
    expect(slow?.getAttribute("aria-describedby")).toBe(reason[0]?.id);
    expect(fine?.hasAttribute("aria-describedby")).toBe(false);
  });

  it("says why a drive with no letter can't be chosen, read with its radio", async () => {
    const m = mount("letter");
    await m.picker.refresh();
    const raw = m.radios()[1] as HTMLInputElement;
    const reason = m.picker.root.querySelector(".disk-option-reason");
    expect(reason?.textContent).toBe("No drive letter. Format it in Explorer first.");
    expect(raw.getAttribute("aria-describedby")).toBe(reason?.id);
    expect(m.radios()[0]?.hasAttribute("aria-describedby")).toBe(false);
  });

  it("on a Mac, says the copy isn't ready instead of sending the user to Explorer", async () => {
    const before = window.bootible;
    window.bootible = { ...before, hostOs: "mac" } as typeof window.bootible;
    try {
      const m = mount("letter");
      await m.picker.refresh();
      expect(m.picker.root.querySelector(".disk-option-reason")?.textContent).toBe(
        "A Mac can't copy files to this drive yet.",
      );
    } finally {
      window.bootible = before;
    }
  });

  it.each([
    "letter",
    "number",
  ] as const)("a card reader slot with no card (0 GB) is listed disabled, with the reason (%s mode)", async (mode) => {
    const m = mount(mode);
    m.setDisks([
      { number: 4, name: "SanDisk PRO-READER", sizeGb: 0, letters: "", label: "" },
      { number: 5, name: "SanDisk PRO-READER", sizeGb: 0, letters: "G:", label: "" },
      { number: 1, name: "SanDisk", sizeGb: 32, letters: "E:", label: "" },
    ]);
    await m.picker.refresh();
    const [empty, emptyWithLetter, real] = m.radios() as [
      HTMLInputElement,
      HTMLInputElement,
      HTMLInputElement,
    ];
    expect(empty.disabled).toBe(true);
    expect(emptyWithLetter.disabled).toBe(true);
    expect(real.disabled).toBe(false);
    const reasons = [...m.picker.root.querySelectorAll(".disk-option-reason")];
    expect(reasons.map((r) => r.textContent)).toEqual([
      "No card or drive inserted",
      "No card or drive inserted",
    ]);
    expect(empty.getAttribute("aria-describedby")).toBe(reasons[0]?.id);
    // It never claims a size it doesn't have, and it can't be selected.
    expect(m.picker.root.textContent).not.toContain("0 GB");
    empty.click();
    expect(empty.checked).toBe(false);
    expect(m.picker.selectedDisk()).toBeNull();
    // Unlocking the list after a write leaves the empty slots locked.
    m.picker.setDisabled(true);
    m.picker.setDisabled(false);
    expect([empty.disabled, emptyWithLetter.disabled, real.disabled]).toEqual([true, true, false]);
  });

  it("an empty slot that was selected before the card was pulled loses the selection", async () => {
    const m = mount("number");
    m.setDisks([{ number: 5, name: "SanDisk PRO-READER", sizeGb: 59.5, letters: "G:", label: "" }]);
    await m.picker.refresh();
    (m.radios()[0] as HTMLInputElement).click();
    expect(m.picker.selectedDisk()?.number).toBe(5);
    m.setDisks([{ number: 5, name: "SanDisk PRO-READER", sizeGb: 0, letters: "", label: "" }]);
    await m.picker.refresh();
    expect(m.picker.selectedDisk()).toBeNull();
  });

  it("has its own Refresh button, with an icon, that re-reads the drives", async () => {
    const m = mount();
    await m.picker.refresh();
    expect(m.refreshBtn.textContent).toBe("Refresh");
    expect(m.refreshBtn.querySelector("svg")).not.toBeNull();
    m.setDisks([]);
    m.refreshBtn.click();
    await flush();
    expect(m.fetch).toHaveBeenCalledTimes(2);
    expect(m.picker.root.querySelector(".status-empty")).not.toBeNull();
    expect(m.onRefreshed).toHaveBeenCalledOnce();
  });

  it("locks Refresh with the list while disabled, and can be given focus", async () => {
    const m = mount();
    await m.picker.refresh();
    m.picker.setDisabled(true);
    expect(m.refreshBtn.disabled).toBe(true);
    m.picker.setDisabled(false);
    m.picker.focusRefresh();
    expect(document.activeElement).toBe(m.refreshBtn);
  });
});

describe("describeDisk", () => {
  it("names the model, size, drive letters and the drive's own name", () => {
    expect(
      describeDisk({
        number: 1,
        name: "SanDisk Ultra",
        sizeGb: 28.7,
        letters: "E: F:",
        label: "X",
      }),
    ).toBe("SanDisk Ultra, 28.7 GB, E:, F: (“X”)");
    expect(describeDisk({ number: 2, name: "Generic", sizeGb: 64, letters: "", label: "" })).toBe(
      "Generic, 64 GB",
    );
  });
});
