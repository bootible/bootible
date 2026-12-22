// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileBar } from "./ProfileBar";

// jsdom has the dialog element but not its modal methods; give it the two the
// shared ConfirmDialog uses, with the browser's behaviour (close() fires "close").
const dialogProto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
let hadShowModal: unknown;
let hadClose: unknown;
beforeEach(() => {
  hadShowModal = dialogProto.showModal;
  hadClose = dialogProto.close;
  dialogProto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  dialogProto.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  dialogProto.showModal = hadShowModal;
  dialogProto.close = hadClose;
  document.body.replaceChildren();
});

const profiles = { model: [{ name: "Alpha" }, { name: "Beta" }], family: [] };
/** Query that asserts presence (non-null without a `!` assertion). */
const get = <T extends Element>(r: Element, s: string): T => {
  const el = r.querySelector<T>(s);
  if (!el) throw new Error(`element not found: ${s}`);
  return el;
};
const fire = (el: Element, t: string) => el.dispatchEvent(new Event(t, { bubbles: true }));
const handlers = () => ({
  onLoad: vi.fn(),
  onSaveNew: vi.fn(),
  onUpdate: vi.fn(),
  onDelete: vi.fn(),
});

describe("ProfileBar", () => {
  it("lists saved profiles and loads the selected one", () => {
    const h = handlers();
    const bar = ProfileBar({ profiles, ...h });
    const sel = get<HTMLSelectElement>(bar, "[data-field=select]");
    expect([...sel.querySelectorAll("option")].map((o) => o.value).filter(Boolean)).toEqual([
      "Alpha",
      "Beta",
    ]);
    sel.value = "Beta";
    fire(sel, "change");
    get<HTMLButtonElement>(bar, "[data-action=load]").click();
    expect(h.onLoad).toHaveBeenCalledWith("Beta");
  });

  it("saves a new profile from the name field", () => {
    const h = handlers();
    const bar = ProfileBar({ profiles, ...h });
    const name = get<HTMLInputElement>(bar, "[data-field=name]");
    name.value = "Gamma";
    fire(name, "input");
    get<HTMLButtonElement>(bar, "[data-action=save-new]").click();
    expect(h.onSaveNew).toHaveBeenCalledWith("Gamma");
  });

  it("Update overwrites the loaded profile when nothing else is picked", () => {
    const h = handlers();
    const loaded = ProfileBar({ profiles, loadedName: "Alpha", ...h });
    get<HTMLButtonElement>(loaded, "[data-action=update]").click();
    expect(h.onUpdate).toHaveBeenCalledWith("Alpha");
  });

  it("deletes the selected/loaded profile only after the shared dialog, which names it", async () => {
    const h = handlers();
    const bar = ProfileBar({ profiles, loadedName: "Alpha", ...h });
    get<HTMLButtonElement>(bar, "[data-action=delete]").click();
    // Nothing is deleted yet: the dialog asks first, naming the profile.
    expect(h.onDelete).not.toHaveBeenCalled();
    const dialog = get<HTMLDialogElement>(document.body, "dialog.confirm-dialog");
    expect(dialog.textContent).toContain("“Alpha”");
    expect(dialog.textContent).toContain("can't be undone");
    get<HTMLButtonElement>(dialog, "[data-action=confirm]").click();
    await Promise.resolve();
    expect(h.onDelete).toHaveBeenCalledWith("Alpha");
  });

  it("Delete does nothing when the dialog is cancelled", async () => {
    const h = handlers();
    const bar = ProfileBar({ profiles, loadedName: "Alpha", ...h });
    get<HTMLButtonElement>(bar, "[data-action=delete]").click();
    get<HTMLButtonElement>(document.body, "dialog [data-action=cancel]").click();
    await Promise.resolve();
    expect(h.onDelete).not.toHaveBeenCalled();
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("shows a status message and an empty-state when there are no profiles", () => {
    const h = handlers();
    const bar = ProfileBar({ profiles: { model: [], family: [] }, status: "Saved ✓", ...h });
    expect(get(bar, "[data-field=status]").textContent).toContain("Saved");
    const sel = get<HTMLSelectElement>(bar, "[data-field=select]");
    expect(sel.querySelector("option")?.textContent?.toLowerCase()).toContain("no saved");
  });

  it("load mode shows the picker but no save controls", () => {
    const h = handlers();
    const bar = ProfileBar({ profiles, mode: "load", loadedName: "Alpha", ...h });
    expect(bar.querySelector("[data-field=select]")).not.toBeNull();
    expect(bar.querySelector("[data-action=load]")).not.toBeNull();
    expect(bar.querySelector("[data-field=name]")).toBeNull();
    expect(bar.querySelector("[data-action=save-new]")).toBeNull();
    expect(bar.querySelector("[data-action=update]")).toBeNull();
  });

  it("save mode shows the picker + save + update, but no Load", () => {
    const h = handlers();
    const bar = ProfileBar({ profiles, mode: "save", loadedName: "Alpha", ...h });
    expect(bar.querySelector("[data-field=select]")).not.toBeNull(); // pick which to overwrite
    expect(bar.querySelector("[data-action=load]")).toBeNull(); // no loading at the save step
    expect(bar.querySelector("[data-field=name]")).not.toBeNull();
    expect(bar.querySelector("[data-action=save-new]")).not.toBeNull();
    expect(bar.querySelector("[data-action=update]")).not.toBeNull();
  });

  const updatePicked = (h: ReturnType<typeof handlers>, loadedName?: string) => {
    const bar = ProfileBar({ profiles, mode: "save", loadedName, ...h });
    document.body.append(bar);
    const sel = get<HTMLSelectElement>(bar, "[data-field=select]");
    sel.value = "Beta";
    fire(sel, "change");
    get<HTMLButtonElement>(bar, "[data-action=update]").click();
    return get<HTMLDialogElement>(document.body, "dialog");
  };

  it("update asks before it replaces a profile that was never loaded", async () => {
    const h = handlers();
    const dialog = updatePicked(h);
    expect(h.onUpdate).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain("Replace this profile?");
    expect(dialog.textContent).toContain("“Beta” is not loaded");
    get<HTMLButtonElement>(dialog, "[data-action=confirm]").click();
    await vi.waitFor(() => expect(h.onUpdate).toHaveBeenCalledWith("Beta"));
  });

  it("update leaves the picked profile alone when the answer is no", async () => {
    const h = handlers();
    const dialog = updatePicked(h, "Alpha");
    get<HTMLButtonElement>(dialog, "[data-action=cancel]").click();
    await vi.waitFor(() => expect(document.body.querySelector("dialog")).toBeNull());
    expect(h.onUpdate).not.toHaveBeenCalled();
  });

  it("renders model and family profiles in separate labelled optgroups", () => {
    const h = handlers();
    const bar = ProfileBar({
      profiles: { model: [{ name: "Mine" }], family: [{ name: "Shared" }] },
      modelLabel: "This ROG Ally X",
      familyLabel: "Other compatible devices",
      ...h,
    });
    const groups = [...bar.querySelectorAll("optgroup")];
    expect(groups.map((g) => g.label)).toEqual(["This ROG Ally X", "Other compatible devices"]);
    expect(groups[0]?.querySelector("option")?.value).toBe("Mine");
    expect(groups[1]?.querySelector("option")?.value).toBe("Shared");
  });
});

describe("ProfileBar: nothing fails silently (finding 55)", () => {
  const button = (bar: Element, action: string) =>
    get<HTMLButtonElement>(bar, `[data-action=${action}]`);
  const off = (b: HTMLButtonElement) => b.getAttribute("aria-disabled") === "true";
  const typeName = (bar: Element, text: string) => {
    const name = get<HTMLInputElement>(bar, "[data-field=name]");
    name.value = text;
    fire(name, "input");
    return name;
  };
  const pick = (bar: Element, value: string) => {
    const sel = get<HTMLSelectElement>(bar, "[data-field=select]");
    sel.value = value;
    fire(sel, "change");
  };

  it("labels the picker and the name field", () => {
    const bar = ProfileBar({ profiles, ...handlers() });
    const sel = get<HTMLSelectElement>(bar, "[data-field=select]");
    const name = get<HTMLInputElement>(bar, "[data-field=name]");
    expect(bar.querySelector(`label[for="${sel.id}"]`)?.textContent).toBe("Saved profiles");
    expect(bar.querySelector(`label[for="${name.id}"]`)?.textContent).toBe("Save as a new profile");
  });

  it("disables Load, Delete, Update and Save new until they can act, and says why", () => {
    const h = handlers();
    const bar = ProfileBar({ profiles, ...h });
    for (const action of ["load", "delete", "update", "save-new"]) {
      expect(off(button(bar, action))).toBe(true);
      button(bar, action).click();
    }
    expect(h.onLoad).not.toHaveBeenCalled();
    expect(h.onDelete).not.toHaveBeenCalled();
    expect(h.onUpdate).not.toHaveBeenCalled();
    expect(h.onSaveNew).not.toHaveBeenCalled();
    const reason = get<HTMLElement>(bar, "[data-field=reason]");
    expect(reason.hidden).toBe(false);
    expect(reason.textContent).toContain("Choose a saved profile to load or delete it.");
    expect(reason.textContent).toContain("Type a name to save these choices as a new profile.");
    // The reason is read with each disabled button.
    expect(button(bar, "load").getAttribute("aria-describedby")).toBe(reason.id);
  });

  it("enables Load, Delete and Update once a profile is chosen", () => {
    const bar = ProfileBar({ profiles, ...handlers() });
    pick(bar, "Beta");
    expect(off(button(bar, "load"))).toBe(false);
    expect(off(button(bar, "delete"))).toBe(false);
    expect(off(button(bar, "update"))).toBe(false);
    expect(button(bar, "update").textContent).toBe("Update “Beta”");
    expect(button(bar, "load").hasAttribute("aria-describedby")).toBe(false);
  });

  it("says so when nothing has been saved yet", () => {
    const bar = ProfileBar({ profiles: { model: [], family: [] }, mode: "load", ...handlers() });
    expect(get(bar, "[data-field=reason]").textContent).toBe("Nothing has been saved yet.");
  });

  it("hides the reason once everything shown can act", () => {
    const bar = ProfileBar({ profiles, mode: "load", loadedName: "Alpha", ...handlers() });
    expect(get<HTMLElement>(bar, "[data-field=reason]").hidden).toBe(true);
  });

  it("Save new refuses an existing name and points at Update", () => {
    const h = handlers();
    const bar = ProfileBar({ profiles, ...h });
    const name = typeName(bar, "alpha"); // same profile, different case
    expect(off(button(bar, "save-new"))).toBe(true);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(get(bar, `#${name.id}-error`).textContent).toBe(
      "A profile called “Alpha” already exists. Use Update to replace it.",
    );
    button(bar, "save-new").click();
    expect(h.onSaveNew).not.toHaveBeenCalled();
    typeName(bar, "Alpha 2");
    expect(name.hasAttribute("aria-invalid")).toBe(false);
    button(bar, "save-new").click();
    expect(h.onSaveNew).toHaveBeenCalledWith("Alpha 2");
  });

  it("has at most one primary button: Save new, and only once a name is typed", () => {
    const bar = ProfileBar({ profiles, loadedName: "Alpha", ...handlers() });
    expect(bar.querySelectorAll(".btn-primary")).toHaveLength(0);
    typeName(bar, "Gamma");
    const primary = [...bar.querySelectorAll(".btn-primary")];
    expect(primary).toHaveLength(1);
    expect(primary[0]).toBe(button(bar, "save-new"));
    typeName(bar, "Alpha"); // a clash is not a valid save
    expect(bar.querySelectorAll(".btn-primary")).toHaveLength(0);
  });

  it("shows the outcome as a live message with its kind, including a failure's reason", () => {
    const ok = ProfileBar({
      profiles,
      status: "Saved “Alpha” to this computer.",
      statusKind: "success",
      ...handlers(),
    });
    const saved = get(ok, "[data-field=status] .status-msg");
    expect(saved.classList.contains("status-success")).toBe(true);
    expect(saved.getAttribute("role")).toBe("status");
    expect(saved.querySelector("svg")).not.toBeNull();
    const failed = ProfileBar({
      profiles,
      status: "Couldn't save “Alpha”: the disk is full.",
      statusKind: "error",
      ...handlers(),
    });
    const err = get(failed, "[data-field=status] .status-msg");
    expect(err.classList.contains("status-error")).toBe(true);
    expect(err.getAttribute("role")).toBe("alert");
    expect(err.textContent).toBe("Couldn't save “Alpha”: the disk is full.");
  });

  it("shows no status element content when there is nothing to report", () => {
    const bar = ProfileBar({ profiles, ...handlers() });
    expect(get(bar, "[data-field=status]").childElementCount).toBe(0);
  });

  it("shows Unsaved changes from the dirty option and from setDirty", () => {
    const clean = ProfileBar({ profiles, ...handlers() });
    const flag = get<HTMLElement>(clean, "[data-field=dirty]");
    expect(flag.hidden).toBe(true);
    clean.setDirty(true);
    expect(flag.hidden).toBe(false);
    expect(flag.textContent).toBe("Unsaved changes");
    expect(flag.querySelector("svg")).not.toBeNull();
    clean.setDirty(false);
    expect(flag.hidden).toBe(true);
    const dirty = ProfileBar({ profiles, dirty: true, ...handlers() });
    expect(get<HTMLElement>(dirty, "[data-field=dirty]").hidden).toBe(false);
  });

  it("has a cloud-sync status slot that is hidden until there is something to say", () => {
    const bar = ProfileBar({ profiles, ...handlers() });
    const slot = get<HTMLElement>(bar, "[data-field=sync]");
    expect(slot.hidden).toBe(true);
    bar.setSyncStatus("Synced to your bootible account");
    expect(slot.hidden).toBe(false);
    expect(slot.textContent).toBe("Synced to your bootible account");
    const preset = ProfileBar({
      profiles,
      syncStatus: "Saved on this computer only",
      ...handlers(),
    });
    expect(get(preset, "[data-field=sync]").textContent).toBe("Saved on this computer only");
  });

  it("Delete asks about the profile picked at the time, never an earlier one", async () => {
    const h = handlers();
    const bar = ProfileBar({ profiles, loadedName: "Alpha", ...h });
    pick(bar, "Beta");
    button(bar, "delete").click();
    const dialog = get<HTMLDialogElement>(document.body, "dialog.confirm-dialog");
    expect(dialog.textContent).toContain("“Beta”");
    expect(dialog.textContent).not.toContain("Alpha");
    get<HTMLButtonElement>(dialog, "[data-action=confirm]").click();
    await Promise.resolve();
    expect(h.onDelete).toHaveBeenCalledWith("Beta");
  });
});
