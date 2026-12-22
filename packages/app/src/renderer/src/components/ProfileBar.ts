import type { ProfileSummary } from "@bootible/core";
import { el } from "../lib/dom";
import { confirmDialog } from "./ConfirmDialog";
import { Field, textInput, uid } from "./Field";
import { StatusMessage } from "./StatusMessage";

export interface ProfileBarOptions {
  /** Profiles to offer, grouped: `model` (this exact device) shown first, then
   *  `family` (same-family + untagged). See groupProfilesForDevice. */
  profiles: {
    model: readonly ProfileSummary[];
    family: readonly ProfileSummary[];
  };
  /** Optgroup label for the model section, e.g. "This ROG Ally X". */
  modelLabel?: string;
  /** Optgroup label for the family section, e.g. "Other compatible devices". */
  familyLabel?: string;
  /** The currently-loaded profile, if any (drives Update vs Save-new). */
  loadedName?: string | null;
  /** Which controls to show. "load" = pick + Load + Delete (use at the start of the
   *  flow); "save" = name + Save new + Update (use on the last config page, where the
   *  full config exists); "full" = both. Default "full". */
  mode?: "load" | "save" | "full";
  /** The outcome of the last action ("Saved “x” to this computer", or why a
   *  save failed). Announced when it appears. */
  status?: string;
  /** How to show `status`. Default "info". */
  statusKind?: "success" | "error" | "info";
  /** The current choices differ from the loaded/last-saved profile. */
  dirty?: boolean;
  /** Where the profiles are kept in step, e.g. "Synced to your bootible account"
   *  or "Saved on this computer only". Omit when there is nothing to say. */
  syncStatus?: string;
  onLoad(name: string): void;
  onSaveNew(name: string): void;
  onUpdate(name: string): void;
  onDelete(name: string): void;
}

/** The bar element, plus the two things a host changes without re-mounting. */
export interface ProfileBarElement extends HTMLElement {
  /** Show or hide "Unsaved changes" as the user edits the config. */
  setDirty(dirty: boolean): void;
  /** Update the cloud-sync status line ("" hides it). */
  setSyncStatus(text: string): void;
}

/**
 * One save/load profile header for every device (cohesion standard U1: same task,
 * same place, same actions). Presentational — each device wires the callbacks to
 * its own capture/apply + the shared save/load/delete IPC + cloud sync. Actions:
 * Load, Save new, Update, Delete. An action that can't run yet is disabled and
 * says why; Save new never overwrites an existing profile (that is Update's
 * job); Update asks before it replaces a profile that is not the loaded one;
 * and there is at most one primary button, Save new once a name is typed.
 */
export function ProfileBar(o: ProfileBarOptions): ProfileBarElement {
  const root = el("div", "profile-bar");
  const names = [...o.profiles.model, ...o.profiles.family].map((p) => p.name);

  const sel = el("select", "form-control");
  sel.dataset.field = "select";
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = names.length ? "Choose a profile…" : "No saved profiles yet";
  sel.append(placeholder);
  const addGroup = (label: string, profiles: readonly ProfileSummary[]): void => {
    if (profiles.length === 0) return;
    const group = document.createElement("optgroup");
    group.label = label;
    for (const p of profiles) {
      const opt = document.createElement("option");
      opt.value = p.name;
      opt.textContent = p.name;
      if (p.name === o.loadedName) opt.selected = true;
      group.append(opt);
    }
    sel.append(group);
  };
  addGroup(o.modelLabel ?? "This device", o.profiles.model);
  addGroup(o.familyLabel ?? "Other compatible devices", o.profiles.family);

  // Buttons that can't act yet are `aria-disabled`, not `disabled`: they stay in
  // the tab order so their reason (linked with aria-describedby) can be heard.
  const reasonId = uid("profile-reason");
  const btn = (action: string, label: string): HTMLButtonElement => {
    const b = el("button", "btn-ghost", label);
    b.type = "button";
    b.dataset.action = action;
    return b;
  };
  const enable = (b: HTMLButtonElement, on: boolean): void => {
    if (on) {
      b.removeAttribute("aria-disabled");
      b.removeAttribute("aria-describedby");
    } else {
      b.setAttribute("aria-disabled", "true");
      b.setAttribute("aria-describedby", reasonId);
    }
  };

  const loadBtn = btn("load", "Load");
  const delBtn = btn("delete", "Delete");
  const updateBtn = btn("update", "Update");
  const saveBtn = btn("save-new", "Save new");

  const nameInput = textInput();
  nameInput.dataset.field = "name";
  nameInput.placeholder = "Profile name";
  const nameField = Field({ label: "Save as a new profile", control: nameInput });
  const selField = Field({ label: "Saved profiles", control: sel });

  const mode = o.mode ?? "full";
  const showLoad = mode === "load" || mode === "full";
  const showSave = mode === "save" || mode === "full";

  /** The existing profile a typed name collides with (names differ by more than case). */
  const existing = (name: string): string | undefined =>
    names.find((n) => n.toLowerCase() === name.toLowerCase());
  const target = (): string => sel.value || o.loadedName || "";

  const reason = el("p", "profile-bar-reason");
  reason.id = reasonId;
  reason.dataset.field = "reason";

  const sync = (): void => {
    const name = nameInput.value.trim();
    const clash = name ? existing(name) : undefined;
    nameField.setError(
      clash ? `A profile called “${clash}” already exists. Use Update to replace it.` : null,
    );
    const canSave = name !== "" && !clash;
    enable(saveBtn, canSave);
    // The one primary action: saving, once there is a name to save under.
    saveBtn.className = canSave ? "btn-primary" : "btn-ghost";
    enable(loadBtn, sel.value !== "");
    enable(delBtn, sel.value !== "");
    enable(updateBtn, target() !== "");
    updateBtn.textContent = target() ? `Update “${target()}”` : "Update";

    const why: string[] = [];
    if (names.length === 0) {
      if (showLoad) why.push("Nothing has been saved yet.");
    } else if (sel.value === "") {
      if (showLoad) why.push("Choose a saved profile to load or delete it.");
      else if (!target()) why.push("Choose a saved profile to update it.");
    }
    if (showSave && name === "") why.push("Type a name to save these choices as a new profile.");
    reason.textContent = why.join(" ");
    reason.hidden = why.length === 0;
  };

  loadBtn.addEventListener("click", () => {
    if (sel.value) o.onLoad(sel.value);
  });
  // Delete asks first, in the shared dialog, naming the profile it will remove.
  delBtn.addEventListener("click", () => {
    const name = sel.value;
    if (!name) return;
    void (async () => {
      const yes = await confirmDialog({
        title: "Delete this profile?",
        body: [
          document.createTextNode("Deletes "),
          el("strong", "", `“${name}”`),
          document.createTextNode(" from this computer."),
        ],
        warning: "This can't be undone.",
        confirmLabel: "Delete profile",
        cancelLabel: "Keep it",
        danger: true,
      });
      if (yes) o.onDelete(name);
    })();
  });
  saveBtn.addEventListener("click", () => {
    sync();
    const name = nameInput.value.trim();
    if (name === "") {
      nameInput.focus();
      return;
    }
    // Saving never silently overwrites: an existing name is Update's job.
    if (existing(name)) {
      nameInput.focus();
      return;
    }
    o.onSaveNew(name);
  });
  // Update: overwrite the selected (or loaded) profile with the current config.
  // The loaded profile is what is on screen, so it needs no question. Any other
  // one was never loaded: its saved choices would go, so this asks first.
  updateBtn.addEventListener("click", () => {
    const name = target();
    if (!name) return;
    if (name === o.loadedName) {
      o.onUpdate(name);
      return;
    }
    void (async () => {
      const yes = await confirmDialog({
        title: "Replace this profile?",
        body: [
          el("strong", "", `“${name}”`),
          document.createTextNode(
            " is not loaded, so what it holds is not on screen. Everything saved in it will be replaced with the choices on screen now.",
          ),
        ],
        warning: "To change it instead, load it first, at the start of setup.",
        confirmLabel: "Replace profile",
        cancelLabel: "Keep it",
        danger: true,
      });
      if (yes) o.onUpdate(name);
    })();
  });
  sel.addEventListener("change", sync);
  nameInput.addEventListener("input", sync);

  const row = el("div", "profile-bar-row");
  // The dropdown is the profile selector for both loading and picking which existing
  // profile to overwrite when saving.
  row.append(selField.root);
  if (showLoad) row.append(loadBtn, delBtn);
  if (showSave) row.append(updateBtn, nameField.root, saveBtn);
  root.append(row, reason);

  const dirtyEl = StatusMessage({ kind: "warning", message: "Unsaved changes" }, { live: true });
  dirtyEl.classList.add("profile-bar-dirty");
  dirtyEl.dataset.field = "dirty";
  const syncEl = el("p", "profile-bar-sync");
  syncEl.dataset.field = "sync";
  const meta = el("div", "profile-bar-meta");
  meta.append(dirtyEl, syncEl);
  root.append(meta);

  const status = el("div", "profile-bar-status");
  status.dataset.field = "status";
  if (o.status) {
    status.append(
      StatusMessage({ kind: o.statusKind ?? "info", message: o.status }, { live: true }),
    );
  }
  root.append(status);

  const setDirty = (dirty: boolean): void => {
    dirtyEl.hidden = !dirty;
  };
  const setSyncStatus = (text: string): void => {
    syncEl.textContent = text;
    syncEl.hidden = text === "";
  };
  setDirty(Boolean(o.dirty));
  setSyncStatus(o.syncStatus ?? "");
  sync();

  return Object.assign(root, { setDirty, setSyncStatus });
}
