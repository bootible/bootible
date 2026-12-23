import { ChoiceCards } from "../../components/ChoiceCards";
import { defaultBrowserField } from "../../components/DefaultBrowser";
import { Field, textInput } from "../../components/Field";
import { FilePick } from "../../components/FilePick";
import { GroupedPicker } from "../../components/GroupedPicker";
import { NetworkSettings } from "../../components/NetworkSettings";
import { PasswordField } from "../../components/PasswordField";
import { PickerRow } from "../../components/PickerRow";
import { ProfileBar, type ProfileBarElement } from "../../components/ProfileBar";
import { RemoteAccessSettings } from "../../components/RemoteAccessSettings";
import { Section } from "../../components/Section";
import { SshAccessEditor } from "../../components/SshAccessEditor";
import { StatusMessage, statusLine } from "../../components/StatusMessage";
import { StreamingSettings } from "../../components/StreamingSettings";
import { ToggleRow } from "../../components/ToggleRow";
import {
  type AccountBinding,
  type ChoiceBinding,
  type DefaultBrowserBinding,
  type DeviceNameBinding,
  type FilesBinding,
  type ImagesBinding,
  type LinesBinding,
  type LookupsBinding,
  type NetworkBinding,
  type OptionsBinding,
  type PickersBinding,
  type ProfileBinding,
  type RemoteAccessBinding,
  type RemovalsBinding,
  registerCapability,
  type ScreenContext,
  type SectionHandle,
  type SelectsBinding,
  type SshBinding,
  type StreamingBinding,
  type ToggleSpec,
} from "../../lib/capabilities";
import { el } from "../../lib/dom";
import { thisComputer } from "../../lib/host";
import { withIcon } from "../../lib/icons";
import { session } from "../../lib/session";

// The capability registry's sections: one shared renderer per capability, used
// by every device. A section takes a binding (data plus setters over the
// device's own state) and the screen context; it never asks which device it is.

/** Everything a profile holds, as text, to tell when the choices have changed. */
function profileSnapshot(binding: ProfileBinding): string {
  const { ui, secrets, baseId } = binding.capture("");
  return JSON.stringify({ ui, secrets, baseId });
}

/** True when the choices differ from the profile last loaded or saved. */
function profileDirty(binding: ProfileBinding): boolean {
  return binding.state.baseline !== null && profileSnapshot(binding) !== binding.state.baseline;
}

const SYNCED = "Synced";
const HERE_ONLY = (): string => `${thisComputer().replace("t", "T")} only`;
const NOT_SIGNED_IN = "Not signed in";
const SYNC_UNFINISHED = (): string =>
  `${HERE_ONLY()}. The sync didn't finish; it is tried again next time.`;

const saveToDisk = async (
  profile: Parameters<NonNullable<typeof window.bootible>["saveProfile"]>[0],
) => window.bootible?.saveProfile?.(profile);

/** Said after a save on a computer that had nowhere safe to keep the passwords. */
const PASSWORDS_NOT_KEPT =
  "This computer has no keyring to keep them safe. Sign in to your bootible account and unlock sync, then save again.";
/** Said after loading a profile whose passwords this computer can't open now. */
const PASSWORDS_MISSING =
  "Its passwords are not on this computer. Sign in to your bootible account and unlock sync to get them, or type them in again.";

/** Where saved profiles are kept in step, from the real account state: signed
 *  out, signed in with sync locked (or unreachable), or syncing. */
async function syncStatus(): Promise<string> {
  const cloud = window.bootible?.cloud;
  if (!cloud) return HERE_ONLY();
  try {
    const key = await cloud.keyStatus();
    if (!key.signedIn) return `${NOT_SIGNED_IN}. Profiles stay on ${thisComputer()}.`;
    if (key.checkFailed) return `${HERE_ONLY()}. Couldn't reach your bootible account.`;
    if (!key.unlocked) return `${HERE_ONLY()}. Unlock sync to back profiles up to your account.`;
    return `${SYNCED} to your bootible account.`;
  } catch {
    return HERE_ONLY();
  }
}

/** Push a saved profile (`id`), and say whether it reached the account. */
async function syncAfterSave(id: string | undefined): Promise<string> {
  const cloud = window.bootible?.cloud;
  if (!cloud) return HERE_ONLY();
  try {
    const result = await cloud.syncNow();
    // Null means there was nothing to sync with: signed out, or sync is locked.
    if (!result) return syncStatus();
    if (result.failed.length) return SYNC_UNFINISHED();
    // Left out of the sync: bootible could not tell it is this account's.
    if (id !== undefined && result.skipped.includes(id)) {
      return `${HERE_ONLY()}. It was not sent to your bootible account. Save it again to send it.`;
    }
    return `${SYNCED} to your bootible account.`;
  } catch {
    return SYNC_UNFINISHED();
  }
}

/** The shared ProfileBar: Load at the start of the flow, Save at the end. */
function profileSection(mode: "load" | "save") {
  return (binding: ProfileBinding, ctx: ScreenContext): SectionHandle => {
    const root = el("div", "profile-slot");
    const state = binding.state;
    // The bar on screen, and the last word on sync (kept across its re-mounts).
    const shown: { bar: ProfileBarElement | null; sync: string } = { bar: null, sync: "" };

    const save = async (name: string): Promise<void> => {
      let result: Awaited<ReturnType<typeof saveToDisk>>;
      try {
        result = await saveToDisk(binding.capture(name));
      } catch {
        result = undefined;
      }
      if (!result?.ok) {
        state.statusKind = "error";
        state.status = `Couldn't save “${name}”. ${
          result?.error ?? "Check this computer's disk has room, then try again."
        }`;
        await mount();
        return;
      }
      state.loadedName = result.name;
      state.statusKind = result.passwordsNotKept ? "info" : "success";
      state.status = result.passwordsNotKept
        ? `Saved “${result.name}” to this computer, without its passwords. ${PASSWORDS_NOT_KEPT}`
        : `Saved “${result.name}” to this computer.`;
      state.baseline = profileSnapshot(binding);
      await mount();
      shown.sync = await syncAfterSave(result.id);
      shown.bar?.setSyncStatus(shown.sync);
    };

    const mount = async (): Promise<void> => {
      const grouped = (await window.bootible?.groupProfiles?.(session.deviceId)) ?? {
        model: [],
        family: [],
      };
      const bar = ProfileBar({
        mode,
        profiles: grouped,
        modelLabel: `This ${session.deviceName || "device"}`,
        familyLabel: "Other compatible devices",
        loadedName: state.loadedName || null,
        status: state.status,
        statusKind: state.statusKind,
        dirty: profileDirty(binding),
        syncStatus: shown.sync,
        onLoad: (name) => {
          void (async () => {
            const profile = await window.bootible?.loadProfile?.(name);
            if (!profile) return;
            const notes = [binding.apply(profile), await binding.afterApply?.()].filter(Boolean);
            const note = notes.join("; ");
            state.loadedName = name;
            state.statusKind = profile.secretsMissing ? "info" : "success";
            state.status =
              (note ? `Loaded “${name}” (${note}).` : `Loaded “${name}”.`) +
              (profile.secretsMissing ? ` ${PASSWORDS_MISSING}` : "");
            state.baseline = profileSnapshot(binding);
            ctx.rerender();
          })();
        },
        onSaveNew: (name) => void save(name),
        onUpdate: (name) => void save(name),
        onDelete: (name) => {
          void (async () => {
            await window.bootible?.deleteProfile?.(name);
            if (state.loadedName === name) {
              state.loadedName = "";
              state.baseline = null;
            }
            state.statusKind = "success";
            state.status = `Deleted “${name}”.`;
            await mount();
          })();
        },
      });
      shown.bar = bar;
      root.replaceChildren(bar);
    };
    void (async () => {
      await mount();
      shown.sync = await syncStatus();
      shown.bar?.setSyncStatus(shown.sync);
    })();

    return { root, refresh: () => shown.bar?.setDirty(profileDirty(binding)) };
  };
}

/** A single choice (a base, an edition) as the shared ChoiceCards. */
function choiceSection(binding: ChoiceBinding, ctx: ScreenContext): SectionHandle {
  const cards = ChoiceCards({
    legend: binding.title,
    hideLegend: true,
    options: binding.options,
    selected: binding.selected,
    onChange: (id) => {
      binding.onChange(id);
      // A choice like this decides which sections exist below it.
      ctx.rerender();
    },
  });
  cards.root.classList.add("span-all");
  const rows: HTMLElement[] = [cards.root];
  if (!binding.selected && binding.emptyHint) {
    rows.push(StatusMessage({ kind: "info", message: binding.emptyHint }));
  }
  return { root: Section(binding.title, rows) };
}

/** A ToggleSpec as the shared ToggleRow, with its warning and picker link. */
function toggleRow(spec: ToggleSpec, ctx: ScreenContext, onFlip?: (on: boolean) => void) {
  const extra: HTMLElement[] = [];
  let warn: HTMLElement | null = null;
  if (spec.offWarning) {
    warn = withIcon(el("div", "option-warning", spec.offWarning), "warning");
    warn.hidden = spec.checked;
    extra.push(warn);
  }
  let link: HTMLButtonElement | null = null;
  const action = spec.action;
  if (action) {
    link = el("button", "link-button");
    link.type = "button";
    link.dataset.action = "open-picker";
    link.append(el("span", "", action.label()));
    withIcon(link, "arrow-right", "after");
    link.hidden = !spec.checked;
    link.addEventListener("click", () => ctx.openPicker(action.picker));
    extra.push(link);
  }
  return ToggleRow({
    label: spec.label,
    checked: spec.checked,
    desc: spec.desc,
    changes: spec.changes,
    extra,
    onChange: (on) => {
      spec.onChange(on);
      if (warn) warn.hidden = on;
      if (link) link.hidden = !on;
      onFlip?.(on);
      ctx.changed();
    },
  });
}

/** The "what gets installed" hub: one row per list the device can pick from. */
function pickersSection(binding: PickersBinding, ctx: ScreenContext): SectionHandle {
  const rows: HTMLElement[] = [];
  const counted: { count(): number; setCount(n: number): void }[] = [];
  const gateOn = new Map<string, boolean>();
  const total = (): number =>
    binding.rows.reduce((n, r) => n + (r.gate && !gateOn.get(r.kind) ? 0 : r.count()), 0);
  for (const spec of binding.rows) {
    const row = PickerRow({
      label: spec.label,
      desc: spec.desc,
      count: spec.count(),
      onOpen: () => ctx.openPicker(spec.kind),
    });
    row.dataset.picker = spec.kind;
    counted.push({ count: spec.count, setCount: row.setCount });
    if (spec.gate) {
      gateOn.set(spec.kind, spec.gate.checked);
      row.hidden = !spec.gate.checked;
      const gate = toggleRow(spec.gate, ctx, (on) => {
        gateOn.set(spec.kind, on);
        row.hidden = !on;
        setCount();
      });
      gate.classList.add("span-all");
      rows.push(gate);
    }
    rows.push(row);
  }
  const root = Section(binding.title, rows, total());
  const countEl = root.querySelector(".section-count");
  function setCount(): void {
    if (countEl) countEl.textContent = ` · ${total()}`;
  }
  // A choice elsewhere on the screen can pick an item in one of these lists.
  const refresh = (): void => {
    for (const row of counted) row.setCount(row.count());
    setCount();
  };
  return { root, refresh };
}

/** Groups of on/off options (modules, compatibility tools, extras). */
function optionsSection(binding: OptionsBinding, ctx: ScreenContext): SectionHandle {
  const root = el("div", "section-stack");
  for (const group of binding.groups) {
    const on = group.rows.map((r) => r.checked);
    const tally = (): number => on.filter(Boolean).length;
    const section = Section(
      group.title,
      group.rows.map((spec, i) =>
        toggleRow(spec, ctx, (now) => {
          on[i] = now;
          const count = section.querySelector(".section-count");
          if (count) count.textContent = ` · ${tally()}`;
        }),
      ),
      tally(),
    );
    root.append(section);
  }
  return { root };
}

/** Opt-in removals: the shared GroupedPicker as one collapsible group. */
function removalsSection(binding: RemovalsBinding, ctx: ScreenContext): SectionHandle {
  const root = el("div", "removals-picker");
  let open = false;
  const render = (): void => {
    const rec = el("button", "link-button", "Select recommended");
    rec.type = "button";
    rec.dataset.action = "select-recommended";
    rec.addEventListener("click", () => {
      for (const item of binding.items) if (item.recommended) binding.set(item.id, true);
      render();
      ctx.changed();
    });
    const selected = binding.selected();
    root.replaceChildren(
      GroupedPicker({
        groups: [
          {
            id: "removals",
            label: binding.label,
            open,
            note: binding.note,
            actions: [rec],
            items: binding.items.map((item) => ({
              id: item.id,
              label: item.label,
              sublabel: item.sublabel,
              tag: item.recommended ? "Recommended" : undefined,
              checked: selected.has(item.id),
            })),
          },
        ],
        // The picker keeps its own ticks and count; only the state follows, so
        // a tick never re-renders (and collapses) the list.
        onToggleItem: (_group, id, on) => {
          binding.set(id, on);
          ctx.changed();
        },
        onToggleGroup: (_group, on) => {
          for (const item of binding.items) binding.set(item.id, on);
          ctx.changed();
        },
        onToggleOpen: (_group, now) => {
          open = now;
        },
      }),
    );
  };
  render();
  return { root };
}

/** Files the user brings from this PC: where to get each one, the file chosen,
 *  and what happens without it. */
function filesSection(binding: FilesBinding, ctx: ScreenContext): SectionHandle | null {
  if (binding.items.length === 0) return null;
  const rows: HTMLElement[] = [el("p", "form-hint span-all", binding.note)];
  for (const item of binding.items) {
    const row = FilePick({ ...item, onChange: ctx.changed });
    row.classList.add("span-all");
    rows.push(row);
  }
  return { root: Section(binding.title, rows) };
}

/** Settings chosen from a short list each. */
function selectsSection(binding: SelectsBinding, ctx: ScreenContext): SectionHandle | null {
  if (binding.fields.length === 0) return null;
  const rows: HTMLElement[] = [];
  for (const spec of binding.fields) {
    const select = el("select", "form-control");
    select.dataset.field = spec.id;
    for (const option of spec.options) {
      const node = el("option", "", option.label);
      node.value = option.id;
      select.append(node);
    }
    select.value = spec.value;
    select.addEventListener("change", () => {
      spec.set(select.value);
      ctx.changed();
    });
    rows.push(Field({ label: spec.label, control: select, help: spec.help }).root);
  }
  if (binding.note) rows.push(el("p", "form-hint span-all", binding.note));
  return { root: Section(binding.title, rows) };
}

/** The device's name, with the name it will really get shown as it is typed. */
function linesSection(binding: LinesBinding, ctx: ScreenContext): SectionHandle {
  const ta = el("textarea", "form-control");
  ta.dataset.field = "lines";
  ta.rows = 3;
  ta.spellcheck = false;
  ta.placeholder = binding.placeholder;
  ta.value = binding.value.join("\n");
  const field = Field({
    label: binding.label,
    control: ta,
    help: binding.help,
    className: "span-all",
  });
  const read = (): void => {
    const lines = ta.value
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const bad = lines.filter((line) => !binding.valid(line));
    field.setError(bad.length ? binding.invalidMessage(bad) : null);
    binding.set(lines.filter((line) => binding.valid(line)));
  };
  ta.addEventListener("input", () => {
    read();
    ctx.changed();
  });
  return {
    root: Section(binding.title, [el("p", "form-hint span-all", binding.note), field.root]),
    invalid: () => (field.error() === null ? null : ta),
  };
}

/** A list built by looking typed lines up: the box, the button that looks them
 *  up, how that went, and what is on the list. A line that was found leaves the
 *  box; one that was not stays there with the reason beside it. */
function lookupsSection(binding: LookupsBinding, ctx: ScreenContext): SectionHandle | null {
  if (!binding.available()) return null;
  const ta = el("textarea", "form-control");
  ta.dataset.field = "lookup-lines";
  ta.rows = 3;
  ta.spellcheck = false;
  ta.placeholder = binding.placeholder;
  const field = Field({
    label: binding.label,
    control: ta,
    help: binding.help,
    className: "span-all",
  });
  const find = el("button", "btn-ghost", binding.findLabel);
  find.type = "button";
  find.dataset.action = "find-lookups";
  const statusHost = el("div", "span-all");
  const line = statusLine(statusHost);
  const heading = el("p", "option-name span-all");
  const list = el("ul", "lookup-list span-all");

  const typed = (): string[] =>
    ta.value
      .split("\n")
      .map((text) => text.trim())
      .filter(Boolean);

  const show = (): void => {
    const items = binding.items();
    heading.textContent = binding.listLabel(items.length);
    heading.hidden = items.length === 0;
    list.hidden = items.length === 0;
    list.replaceChildren(
      ...items.map((item, index) => {
        const row = el("li", "lookup-item");
        row.dataset.lookup = item.id;
        const text = el("div", "lookup-item-text");
        text.append(el("p", "option-name", item.label), el("p", "file-pick-status", item.sublabel));
        const remove = el("button", "btn-ghost", "Remove");
        remove.type = "button";
        remove.dataset.action = "remove-lookup";
        remove.setAttribute("aria-label", `Remove ${item.label}`);
        remove.addEventListener("click", () => {
          binding.remove(item.id);
          show();
          ctx.changed();
          // Focus stays in the list while it has rows, then goes back to the box.
          const buttons = list.querySelectorAll<HTMLButtonElement>("[data-action=remove-lookup]");
          (buttons[Math.min(index, buttons.length - 1)] ?? ta).focus();
        });
        row.append(text, remove);
        return row;
      }),
    );
  };

  let busy = false;
  find.addEventListener("click", () => {
    const lines = typed();
    if (busy || lines.length === 0) return;
    busy = true;
    find.disabled = true;
    ta.readOnly = true;
    field.setError(null);
    void (async () => {
      const left: string[] = [];
      const problems: string[] = [];
      let added = 0;
      for (const [index, text] of lines.entries()) {
        line.set({ kind: "loading", message: `Looking up ${index + 1} of ${lines.length}…` });
        const problem = await binding.add(text);
        if (problem === null) {
          added += 1;
        } else {
          left.push(text);
          problems.push(problem);
        }
        show();
      }
      ta.value = left.join("\n");
      ta.readOnly = false;
      find.disabled = false;
      busy = false;
      if (problems.length) {
        line.clear();
        field.setError([...new Set(problems)].join(" "));
      } else {
        line.set({ kind: "success", message: added === 1 ? "Added 1." : `Added ${added}.` });
      }
      if (added) ctx.changed();
    })();
  });
  ta.addEventListener("input", () => {
    field.setError(null);
    line.clear();
  });
  show();
  const actions = el("div", "media-actions span-all");
  actions.append(find);
  return {
    root: Section(binding.title, [
      el("p", "form-hint span-all", binding.note),
      field.root,
      actions,
      statusHost,
      heading,
      list,
    ]),
    // Lines still in the box are on no list: say so before the person moves on.
    invalid: () => {
      if (typed().length === 0) return null;
      if (field.error() === null) {
        field.setError(`Press ${binding.findLabel} to add these, or clear the box.`);
      }
      return ta;
    },
  };
}

function deviceNameSection(binding: DeviceNameBinding, ctx: ScreenContext): SectionHandle {
  const input = textInput();
  input.placeholder = binding.placeholder;
  input.value = binding.value;
  input.dataset.field = "device-name";
  const field = Field({
    label: "Device name",
    control: input,
    help: binding.help,
    className: "span-all",
  });
  const result = el("p", "form-field-result");
  result.dataset.field = "resulting-name";
  result.setAttribute("role", "status");
  field.root.append(result);

  const sync = (): void => {
    const typed = input.value.trim();
    const real = binding.resulting ? binding.resulting(typed) : typed;
    const unusable = typed !== "" && real === "";
    field.setError(
      unusable
        ? "That name has nothing the device can use. Use letters, numbers and hyphens."
        : null,
    );
    const changed = !unusable && typed !== "" && real !== typed;
    result.hidden = !changed;
    result.textContent = changed
      ? `The device will be named ${real}. ${binding.limitNote ?? ""}`.trim()
      : "";
  };
  input.addEventListener("input", () => {
    binding.set(input.value);
    sync();
    ctx.changed();
  });
  sync();
  return {
    root: Section("Device name", [field.root]),
    invalid: () => (field.error() ? input : null),
  };
}

/** How the device signs in, and the local account when there is one. */
function accountSection(binding: AccountBinding, ctx: ScreenContext): SectionHandle {
  const cards = ChoiceCards({
    legend: "How it signs in",
    hideLegend: true,
    options: binding.modes,
    selected: binding.mode,
    onChange: (id) => {
      binding.setMode(id);
      ctx.rerender();
    },
  });
  cards.root.classList.add("span-all");
  const rows: HTMLElement[] = [cards.root];
  let invalid: (() => HTMLElement | null) | undefined;

  const local = binding.local;
  if (local) {
    const user = textInput();
    user.dataset.field = "username";
    user.value = local.user;
    user.required = true;
    const userField = Field({
      label: "Username",
      control: user,
      help: "The Windows account bootible creates. Required, e.g. sam.",
      className: "span-all",
    });
    user.addEventListener("input", () => {
      local.setUser(user.value);
      if (user.value.trim()) userField.setError(null);
      ctx.changed();
    });
    const pass = PasswordField({
      label: "Password (optional)",
      help: "Leave blank for no password.",
      value: local.pass,
      onChange: (value) => {
        local.setPass(value);
        ctx.changed();
      },
    });
    pass.classList.add("span-all");
    rows.push(userField.root, pass);
    invalid = () => {
      if (user.value.trim()) return null;
      userField.setError("Enter the username for the Windows account, e.g. sam.");
      return user;
    };
  }
  rows.push(el("p", "form-hint span-all", binding.note));
  return { root: Section("Account", rows), invalid };
}

/** Network: DHCP or a fixed address, and Wi-Fi to join during setup. */
function networkSection(binding: NetworkBinding, ctx: ScreenContext): SectionHandle {
  const net = NetworkSettings({
    value: binding.value,
    interfaces: binding.interfaces,
    infer: binding.infer,
    onChange: (next) => {
      binding.set(next);
      ctx.changed();
    },
  });
  net.classList.add("span-all");
  const rows: HTMLElement[] = [net];
  let wifiInvalid: (() => HTMLElement | null) | undefined;

  const wifi = binding.wifi;
  if (wifi) {
    let on = wifi.ssid !== "";
    let ssidText = wifi.ssid;
    let passText = wifi.pass;
    const fields = el("div", "wifi-fields span-all");
    const ssid = textInput();
    ssid.dataset.field = "wifi-ssid";
    ssid.placeholder = "e.g. HomeWiFi";
    ssid.value = ssidText;
    const ssidField = Field({ label: "Network name (SSID)", control: ssid });
    const pass = PasswordField({
      label: "Wi-Fi password",
      value: passText,
      plaintextWarning:
        "Saved in plaintext on the USB so the device can join during setup. Anyone with the stick can read it.",
      onChange: (value) => {
        passText = value;
        push();
      },
    });
    fields.append(ssidField.root, pass);
    // Off means off: nothing typed earlier is written to the media.
    const push = (): void => {
      if (on) wifi.set(ssidText.trim(), passText);
      else wifi.set("", "");
      ctx.changed();
    };
    ssid.addEventListener("input", () => {
      ssidText = ssid.value;
      if (ssidText.trim()) ssidField.setError(null);
      push();
    });
    const toggle = ToggleRow({
      label: "Join Wi-Fi during setup",
      desc: `So the device has internet while it sets itself up. The password stays on ${thisComputer()} and the USB.`,
      checked: on,
      data: { field: "wifi-on" },
      className: "span-all",
      onChange: (now) => {
        on = now;
        fields.hidden = !on;
        if (!on) ssidField.setError(null);
        push();
      },
    });
    fields.hidden = !on;
    rows.push(toggle, fields);
    wifiInvalid = () => {
      if (!on || ssidText.trim()) return null;
      ssidField.setError("Enter the Wi-Fi network's name, or turn this off.");
      return ssid;
    };
  }

  return {
    root: Section("Network", rows),
    invalid: () => {
      if (!net.isValid()) {
        return net.querySelector<HTMLElement>("[aria-invalid=true]") ?? net;
      }
      return wifiInvalid?.() ?? null;
    },
  };
}

function streamingSection(binding: StreamingBinding, ctx: ScreenContext): SectionHandle {
  const mount = el("div", "span-all");
  const render = (): void => {
    const before = binding.value();
    mount.replaceChildren(
      StreamingSettings({
        showHost: binding.showHost,
        alsoApollo: binding.alsoApollo?.() ?? false,
        value: before,
        onChange: (next) => {
          // Re-mount only when a toggle changes which fields show, so typing a
          // username or password keeps focus.
          const toggled =
            before.sunshineEnabled !== next.sunshineEnabled ||
            before.moonlight !== next.moonlight ||
            Boolean(before.sunshinePromptPass) !== Boolean(next.sunshinePromptPass);
          binding.set(next);
          ctx.changed();
          if (toggled) render();
        },
      }),
    );
  };
  render();
  return { root: Section("Game streaming", [mount]) };
}

function remoteAccessSection(binding: RemoteAccessBinding, ctx: ScreenContext): SectionHandle {
  const settings = RemoteAccessSettings({
    options: binding.options(),
    onToggle: (id, on) => {
      binding.toggle(id, on);
      ctx.changed();
    },
  });
  return { root: Section("Remote access", [settings]) };
}

/** SSH access: the shared editor, plus the live GitHub key lookup. */
function sshSection(binding: SshBinding, ctx: ScreenContext): SectionHandle {
  const mount = el("div", "span-all");
  const github = binding.github;

  // The lookup lives in the shared state, not in this mount: the screen can be
  // rebuilt while GitHub is still answering, and the new mount has to hear the
  // answer too. Until it lands the count is unknown, never "no keys".
  let following: Promise<void> | undefined;
  const follow = (lookup: Promise<void>): void => {
    if (following === lookup) return;
    following = lookup;
    void lookup.then(() => {
      if (following !== lookup) return;
      render();
      ctx.changed();
    });
  };

  const fetchKeys = (user: string): void => {
    github.fetchedFor = user; // set before the await so the re-mount doesn't re-trigger
    github.failed = false;
    github.notFound = false;
    github.keys = [];
    if (!user) {
      github.pending = undefined;
      render();
      ctx.changed();
      return;
    }
    const unknown = { keys: [] as string[], failed: true, notFound: false };
    const ask = async (): Promise<typeof unknown> => {
      try {
        const result = await window.bootible?.githubKeys?.(user);
        // A lookup that failed is unknown, not "no keys": the editor shows it
        // as an error with a retry.
        return result?.ok
          ? { keys: result.keys, failed: false, notFound: result.notFound === true }
          : unknown;
      } catch {
        return unknown;
      }
    };
    const lookup: Promise<void> = ask().then((found) => {
      // A newer lookup (another username) has replaced this one.
      if (github.pending !== lookup) return;
      github.keys = found.keys;
      github.failed = found.failed;
      github.notFound = found.notFound;
      github.pending = undefined;
    });
    github.pending = lookup;
    follow(lookup);
  };

  const generate = binding.generateKey;
  function render(): void {
    const value = binding.value();
    const user = value.githubUser ?? "";
    const fetched = Boolean(user) && github.fetchedFor === user && !github.pending;
    mount.replaceChildren(
      SshAccessEditor({
        hostKeys: binding.hostKeys,
        keyNames: binding.keyNames?.(),
        onNamesChecked: () => {
          binding.namesChecked?.();
          ctx.changed();
        },
        showPort: binding.showPort,
        value,
        // Only show a count once fetched for THIS username (a restored profile
        // would otherwise show a stale "0 keys" before the fetch runs).
        githubKeyCount: fetched ? github.keys.length : null,
        githubError: fetched && github.failed,
        githubNotFound: fetched && github.notFound === true,
        onChange: (next) => {
          binding.set(next);
          ctx.changed();
        },
        onGithubUser: (name) => fetchKeys(name),
        onGenerateKey: generate
          ? async () => {
              const made = await generate();
              if (made) {
                render();
                ctx.changed();
              }
              return made;
            }
          : undefined,
      }),
    );
    // A username not looked up yet (just restored from a profile): look it up.
    if (user && github.fetchedFor !== user) fetchKeys(user);
    else if (github.pending) follow(github.pending);
  }
  render();
  return { root: Section("SSH access", [mount]) };
}

/** Default browser: only when a browser is among the apps picked to install. */
function defaultBrowserSection(
  binding: DefaultBrowserBinding,
  ctx: ScreenContext,
): SectionHandle | null {
  const field = defaultBrowserField([...binding.selectedApps], binding.value, (id) => {
    binding.set(id);
    ctx.changed();
  });
  return field ? { root: Section("Default browser", [field]) } : null;
}

/** Images picked from this PC (wallpaper, lock screen). */
function imagesSection(binding: ImagesBinding, ctx: ScreenContext): SectionHandle {
  const wrap = el("div", "span-all image-picks");
  const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path;
  for (const item of binding.items) {
    const row = el("div", "img-pick");
    const btn = el("button", "img-btn", item.label);
    btn.type = "button";
    const name = el("span", "img-name", item.path ? fileName(item.path) : "");
    // Shown only while an image is chosen: clearing it leaves the device's own.
    const remove = el("button", "link-button", "Remove");
    remove.type = "button";
    remove.hidden = !item.path;
    remove.setAttribute("aria-label", `Remove ${item.label.replace(/^Choose |…$/g, "")}`);
    const account = el("p", "file-pick-status img-account");
    account.setAttribute("role", "status");
    let asked = 0;
    const showAccount = (path: string): void => {
      if (!item.account) return;
      const mine = ++asked;
      account.textContent = path ? "Saving to your bootible account…" : "";
      void item.account(path).then((words) => {
        // Only the answer to the latest question is shown.
        if (mine !== asked) return;
        account.textContent = words;
        // What the account answered is part of what a profile saves.
        ctx.changed();
      });
    };
    btn.addEventListener("click", () => {
      void (async () => {
        name.removeAttribute("role");
        let path: string | null | undefined;
        try {
          path = await window.bootible?.browseImage?.();
        } catch (error) {
          // The picture could not be used; what was chosen before still stands.
          name.setAttribute("role", "alert");
          name.textContent = error instanceof Error ? error.message : "That picture can't be used.";
          return;
        }
        if (!path) return;
        item.set(path);
        name.textContent = fileName(path);
        remove.hidden = false;
        ctx.changed();
        showAccount(path);
      })();
    });
    remove.addEventListener("click", () => {
      item.set("");
      name.textContent = "";
      remove.hidden = true;
      btn.focus();
      ctx.changed();
      showAccount("");
    });
    row.append(btn, name, remove);
    wrap.append(row);
    if (item.account) {
      wrap.append(account);
      if (item.path) showAccount(item.path);
    }
  }
  if (binding.note) wrap.append(el("p", "form-hint", binding.note));
  return { root: Section(binding.title, [wrap]) };
}

registerCapability("profileLoad", profileSection("load"));
registerCapability("base", choiceSection);
registerCapability("pickers", pickersSection);
registerCapability("options", optionsSection);
registerCapability("files", filesSection);
registerCapability("selects", selectsSection);
registerCapability("lines", linesSection);
registerCapability("lookups", lookupsSection);
registerCapability("removals", removalsSection);
registerCapability("deviceName", deviceNameSection);
registerCapability("account", accountSection);
registerCapability("edition", choiceSection);
registerCapability("network", networkSection);
registerCapability("streaming", streamingSection);
registerCapability("remoteAccess", remoteAccessSection);
registerCapability("ssh", sshSection);
registerCapability("defaultBrowser", defaultBrowserSection);
registerCapability("images", imagesSection);
registerCapability("profileSave", profileSection("save"));
