import { el } from "../lib/dom";
import { onLinux, onMac } from "../lib/host";
import { withIcon } from "../lib/icons";
import { uid } from "./Field";
import { StatusMessage } from "./StatusMessage";

/** A removable disk as the main process enumerates it (Get-Disk). */
export interface DiskRow {
  number: number;
  name: string;
  sizeGb: number;
  letters: string;
  label: string;
  /** What tells this drive from a twin (UsbDisk.id), sent back with the write. */
  id?: string;
  /** Why this drive can't be chosen right now (a write is still using it). */
  busy?: string;
  /** Connected below USB 2's speed: it can be chosen, with a warning. */
  slow?: boolean;
}

export interface DiskPickerOptions {
  /** Fetch the current removable disks (window.bootible.getUsbDisks). */
  fetch(): Promise<DiskRow[]>;
  /** What a selection is keyed by: a drive letter (provision/copy) or the whole
   *  disk number (flash/reimage). */
  mode: "letter" | "number";
  /** The currently-selected key (letter like "E", or a disk number as a string). */
  selected: string;
  /** A disk was picked — the key matches `mode`. */
  onSelect(key: string): void;
  /** The selection changed: the picked disk, or null when it was cleared because
   *  the disk is gone, changed, or the drives couldn't be read. */
  onChange?(disk: DiskRow | null): void;
  /** The "I understand this erases…" checkbox guarding this selection. It is
   *  unticked whenever the selection changes or is cleared, so a confirmation
   *  given for one drive can never carry over to another. */
  rearm?: HTMLInputElement;
  /** The group's legend. Defaults to "Target drive". */
  legend?: string;
  /** The user pressed Refresh and the list has been re-read (the caller re-syncs
   *  whatever depends on the selection). */
  onRefreshed?(): void;
}

export interface DiskPickerHandle {
  root: HTMLElement;
  /** Re-read the drives. Clears the selection if its disk is no longer there. */
  refresh: () => Promise<void>;
  /** The selected disk, or null. */
  selectedDisk(): DiskRow | null;
  /** Lock the list (and Refresh) while a write runs. */
  setDisabled(disabled: boolean): void;
  /** Move focus to the Refresh button (when there is no drive to focus). */
  focusRefresh(): void;
}

const NO_MEDIA = "No card or drive inserted";
const SLOW =
  "This drive is connected very slowly, so writing to it may fail. Plug it into another port, or use a different adapter or dock, then Refresh.";
/** Why a drive with no letter can't be picked. A Mac or Linux gives drives no
 *  letters at all, so there the drive is fine and the copy is what isn't ready. */
const noLetter = (): string =>
  onMac()
    ? "A Mac can't copy files to this drive yet."
    : onLinux()
      ? "This computer can't copy files to this drive yet."
      : "No drive letter. Format it in Explorer first.";

/** The drive letter for a disk ("E"), or "" if it has none. */
function letterOf(disk: DiskRow): string {
  return (disk.letters.match(/[A-Za-z](?=:)/)?.[0] ?? "").toUpperCase();
}

/** "SanDisk Ultra, 28.7 GB, E: (“BOOTIBLE”)" — how a drive is named wherever it is
 *  about to be erased (the confirmation, the strip-kit dialog). Two sticks of one
 *  model differ only by the name in brackets on a Mac or Linux. */
export function describeDisk(disk: DiskRow): string {
  const parts = [disk.name, `${disk.sizeGb} GB`];
  if (disk.letters.trim()) parts.push(disk.letters.trim().split(/\s+/).join(", "));
  return parts.join(", ") + (disk.label ? ` (“${disk.label}”)` : "");
}

/**
 * The shared removable-disk picker — one implementation for every "choose a USB
 * drive" step (ROG media write, Deck provision, Deck reimage, strip kit),
 * replacing the hand-built renderers. The drives are native radios in a
 * `<fieldset>` ("Target drive"), each styled as a card, so the chosen drive is
 * marked by its radio as well as its border, and arrow keys move between drives.
 * It owns the four async states via StatusMessage (loading / empty /
 * error-with-retry / populated) so a failed enumeration is never shown as "no
 * drives", its own Refresh button, the key extraction (letter vs whole-disk
 * number) and the guards for a drive that can't be written (no drive letter, or
 * a card reader slot with nothing in it), consistently everywhere.
 *
 * It also owns the safety of a stale selection: a disk number or drive letter can
 * come to mean a different stick between two scans, so after every refresh the
 * selection survives only if the same drive (same key, model and size) is still
 * there. Otherwise it is cleared and the erase confirmation (`rearm`) unticked.
 */
export function DiskPicker(o: DiskPickerOptions): DiskPickerHandle {
  const root = el("div", "disk-picker");
  const group = el("fieldset", "disk-picker-set");
  const legend = el("legend", "disk-picker-legend", o.legend ?? "Target drive");
  const list = el("div", "disk-picker-list");
  group.append(legend, list);
  const refreshBtn = withIcon(el("button", "btn-ghost disk-picker-refresh", "Refresh"), "refresh");
  refreshBtn.type = "button";
  refreshBtn.dataset.action = "refresh";
  root.append(group, refreshBtn);

  const radioName = uid("disk");
  let selected: DiskRow | null = null;
  let disabled = false;

  const keyOf = (disk: DiskRow): string =>
    o.mode === "letter" ? letterOf(disk) : String(disk.number);
  /** Why a listed drive can't be chosen, or "" when it can. A drive reporting
   *  no size is a card reader's empty slot: there is nothing in it to write. */
  const unusable = (disk: DiskRow): string => {
    if (disk.busy) return disk.busy;
    if (!(disk.sizeGb > 0)) return NO_MEDIA;
    if (o.mode === "letter" && letterOf(disk) === "") return noLetter();
    return "";
  };
  const usable = (disk: DiskRow): boolean => unusable(disk) === "";

  const unconfirm = (): void => {
    if (!o.rearm?.checked) return;
    o.rearm.checked = false;
    o.rearm.dispatchEvent(new Event("change", { bubbles: true }));
  };

  /** Drop the selection (its disk is gone, changed, or unknown). */
  const clear = (): void => {
    const had = o.selected !== "" || selected !== null;
    o.selected = "";
    selected = null;
    unconfirm();
    if (had) o.onChange?.(null);
  };

  const markSelected = (): void => {
    for (const card of list.querySelectorAll<HTMLElement>(".disk-option")) {
      const radio = card.querySelector<HTMLInputElement>(".disk-radio");
      card.classList.toggle("is-sel", Boolean(radio?.checked));
    }
  };

  const renderDisks = (disks: DiskRow[]): void => {
    if (disks.length === 0) {
      list.replaceChildren(
        StatusMessage({
          kind: "empty",
          message: "No removable USB drives found. Plug one in, then Refresh.",
        }),
      );
      return;
    }
    list.replaceChildren(
      ...disks.map((disk) => {
        const key = keyOf(disk);
        const ok = usable(disk);
        const card = el("label", `disk-card disk-option${ok ? "" : " is-disabled"}`);
        const radio = el("input", "disk-radio");
        radio.type = "radio";
        radio.name = radioName;
        radio.value = key;
        radio.dataset.diskKey = key;
        radio.dataset.unusable = String(!ok);
        radio.disabled = !ok || disabled;
        radio.checked = ok && key === o.selected;
        const title =
          disk.label && disk.letters
            ? `${disk.label} (${disk.letters})`
            : disk.label || disk.letters || disk.name;
        const text = el("span", "disk-option-text");
        text.append(
          el("span", "disk-name", title),
          // An empty reader slot has no size worth showing ("0 GB").
          el("span", "disk-size", disk.sizeGb > 0 ? `${disk.name} · ${disk.sizeGb} GB` : disk.name),
        );
        const note = unusable(disk) || (disk.slow ? SLOW : "");
        if (note) {
          // Why this drive can't be chosen, or may fail, on its own line and read with it.
          const reason = el("span", "disk-option-reason", note);
          reason.id = uid("disk-reason");
          radio.setAttribute("aria-describedby", reason.id);
          text.append(reason);
        }
        card.append(radio, text);
        radio.addEventListener("change", () => {
          if (!radio.checked || !ok || disabled) return;
          const changed = o.selected !== key;
          o.selected = key;
          selected = disk;
          markSelected();
          // A confirmation belongs to the drive it was given for.
          if (changed) unconfirm();
          o.onSelect(key);
          if (changed) o.onChange?.(disk);
        });
        return card;
      }),
    );
    markSelected();
  };

  const refresh = async (): Promise<void> => {
    list.replaceChildren(
      StatusMessage({ kind: "loading", message: "Scanning for removable drives…" }),
    );
    let disks: DiskRow[];
    try {
      disks = await o.fetch();
    } catch {
      // We can't tell what is plugged in, so nothing stays selected.
      clear();
      list.replaceChildren(
        StatusMessage({
          kind: "error",
          message: "Couldn't read the connected drives.",
          onRetry: () => void refresh(),
        }),
      );
      return;
    }
    if (o.selected !== "") {
      const still = disks.find((d) => usable(d) && keyOf(d) === o.selected);
      const same =
        still && (!selected || (selected.name === still.name && selected.sizeGb === still.sizeGb));
      if (still && same) selected = still;
      else clear();
    }
    renderDisks(disks);
  };

  refreshBtn.addEventListener("click", () => {
    if (disabled) return;
    void refresh().then(() => o.onRefreshed?.());
  });

  return {
    root,
    refresh,
    selectedDisk: () => selected,
    setDisabled(next) {
      disabled = next;
      refreshBtn.disabled = next;
      for (const r of list.querySelectorAll<HTMLInputElement>(".disk-radio")) {
        r.disabled = next || r.dataset.unusable === "true";
      }
    },
    focusRefresh: () => refreshBtn.focus(),
  };
}
