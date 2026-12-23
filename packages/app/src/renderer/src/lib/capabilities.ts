import type { HostSshKey, Profile, StaticIp } from "@bootible/core";
import type { ChoiceOption } from "../components/ChoiceCards";
import type { RemoteAccessOption } from "../components/RemoteAccessSettings";
import type { SshAccessValue } from "../components/SshAccessEditor";
import type { StreamingValue } from "../components/StreamingSettings";

/**
 * The capability registry (ui-ux standard "Adding a device = composition").
 *
 * A device adapter declares what the device can do as a set of capability
 * BINDINGS: data plus the getters and setters for its own state. This module
 * maps each capability id to the one shared section that renders it, and fixes
 * the order sections appear in. The configure and access screens are assembled
 * by walking that order and rendering whichever capabilities the selected
 * device declared, so the screens hold no device checks: a capability a device
 * lacks is simply absent, and a new device costs an adapter, not a screen.
 */

/** Which list the shared `apps` picker screen shows. */
export type PickerKind = "apps" | "emulators" | "plugins" | "password-managers";

/** One on/off choice, shown as the shared ToggleRow. */
export interface ToggleSpec {
  label: string;
  desc?: string;
  /** A "what it changes" line. */
  changes?: string;
  checked: boolean;
  onChange(on: boolean): void;
  /** Shown under the row while it is off (turning it off is not recommended). */
  offWarning?: string;
  /** While on, a link under the row that opens a picker. */
  action?: { label(): string; picker: PickerKind };
}

/** A single choice from a few options (a base, a Windows edition). */
export interface ChoiceBinding {
  title: string;
  options: readonly ChoiceOption[];
  selected: string;
  onChange(id: string): void;
  /** Shown under the cards while nothing is chosen yet. */
  emptyHint?: string;
}

export interface PickerRowSpec {
  kind: PickerKind;
  label: string;
  desc: string;
  count(): number;
  /** A switch that turns this picker on (a plugin loader, say). The row is
   *  hidden while it is off. */
  gate?: ToggleSpec;
}

export interface PickersBinding {
  title: string;
  rows: readonly PickerRowSpec[];
}

export interface OptionsBinding {
  groups: readonly { title: string; rows: readonly ToggleSpec[] }[];
}

export interface RemovalsBinding {
  label: string;
  note: string;
  items: readonly { id: string; label: string; sublabel?: string; recommended?: boolean }[];
  selected(): ReadonlySet<string>;
  set(id: string, on: boolean): void;
}

/** Files the user brings from this PC, one row each (an installer bootible
 *  can't download for them, say). */
export interface FilesBinding {
  title: string;
  note: string;
  items: readonly {
    id: string;
    label: string;
    /** The chosen file's path, "" for none yet. */
    path: string;
    /** Shown while no file is chosen: what happens without one, as things
     *  stand when it is asked. */
    emptyHint(): string;
    /** Where the user gets the file, opened in the browser. */
    source?: { label: string; url: string };
    /** The button that picks a file, e.g. "Choose APK…". */
    chooseLabel: string;
    /** Ask for a file. Resolves null when the user cancelled. */
    browse(): Promise<string | null>;
    /** Remember the chosen file; "" clears it. */
    set(path: string): void;
    /** Where the file stands with the person's bootible account, in words ("" for
     *  nothing to say). Asked when the row is shown and after each change; it may
     *  send the file there, so the row says so while it waits. */
    account?(path: string): Promise<string>;
  }[];
}

/** Settings chosen from a short list each (a button layout, say). */
export interface SelectsBinding {
  title: string;
  note?: string;
  fields: readonly {
    id: string;
    label: string;
    help?: string;
    options: readonly { id: string; label: string }[];
    value: string;
    set(id: string): void;
  }[];
}

/** A list the person types or pastes, one entry per line (project links, say). */
export interface LinesBinding {
  title: string;
  note: string;
  label: string;
  help: string;
  placeholder: string;
  value: readonly string[];
  /** Remember the lines that can be used, as typed. */
  set(lines: string[]): void;
  /** Whether a line can be used. */
  valid(line: string): boolean;
  /** Said under the field when some lines can't be used, given those lines. */
  invalidMessage(lines: readonly string[]): string;
}

/** A list the person builds by typing lines that are each looked up (apps by
 *  name or link, say). What was found is listed, each with a way to take it off. */
export interface LookupsBinding {
  title: string;
  note: string;
  label: string;
  help: string;
  placeholder: string;
  /** The button that looks the typed lines up, e.g. "Find apps". */
  findLabel: string;
  /** Whether lines can be looked up here. The section is left out when not. */
  available(): boolean;
  /** What is on the list now. */
  items(): readonly { id: string; label: string; sublabel: string }[];
  /** Said above the list, given how many it holds. */
  listLabel(count: number): string;
  /** Look one line up and add what it names. Resolves null when it is on the
   *  list, or why it is not, in words for the person. */
  add(line: string): Promise<string | null>;
  remove(id: string): void;
}

export interface ProfileState {
  /** The profile currently loaded, "" for none (drives Update vs Save new). */
  loadedName: string;
  status: string;
  statusKind: "success" | "error" | "info";
  /** The choices as last loaded or saved, to tell when they have changed.
   *  Null until a profile has been loaded or saved. */
  baseline: string | null;
}

export interface ProfileBinding {
  /** Snapshot every choice into a profile. */
  capture(name: string): Profile;
  /** Restore a loaded profile. May return a note to show with "Loaded". */
  apply(profile: Profile): string | undefined;
  /** Checks what apply restored against this computer, after it. May return a note. */
  afterApply?(): Promise<string | undefined>;
  state: ProfileState;
}

export interface DeviceNameBinding {
  value: string;
  set(value: string): void;
  placeholder: string;
  help: string;
  /** The name the device will really get for what was typed, when the
   *  platform has rules (Windows: 15 characters, letters, digits, hyphens). */
  resulting?(typed: string): string;
  /** The rule behind `resulting`, said with the changed name. */
  limitNote?: string;
}

export interface AccountBinding {
  modes: readonly ChoiceOption[];
  mode: string;
  setMode(id: string): void;
  /** The account bootible creates, when the chosen mode has one. */
  local?: {
    user: string;
    setUser(value: string): void;
    pass: string;
    setPass(value: string): void;
  };
  note: string;
}

export interface NetworkBinding {
  value: StaticIp | undefined;
  set(next: StaticIp | undefined): void;
  interfaces: ("wifi" | "ethernet")[];
  /** Values the host can infer, so the user types only the address. */
  infer?: { prefix?: number; gateway?: string; dns?: string };
  /** Wi-Fi to join during setup, where the device supports pre-seeding it. */
  wifi?: {
    ssid: string;
    pass: string;
    /** Both blank clears it: nothing is written to the media. */
    set(ssid: string, pass: string): void;
  };
}

export interface StreamingBinding {
  value(): StreamingValue;
  set(next: StreamingValue): void;
  /** Offer "also install on this computer". */
  showHost: boolean;
  /** Apollo is picked too, so ask which server starts with Windows. */
  alsoApollo?: () => boolean;
}

export interface RemoteAccessBinding {
  options(): readonly RemoteAccessOption[];
  toggle(id: string, on: boolean): void;
}

export interface SshBinding {
  /** Keys found on this computer, and any a loaded setup brought from another
   *  (`elsewhere`). Empty hides that part of the editor. */
  readonly hostKeys: readonly (HostSshKey & { elsewhere?: boolean })[];
  /** File names of keys an old setup didn't keep, until the person has chosen again. */
  keyNames?(): readonly string[];
  namesChecked?(): void;
  showPort: boolean;
  value(): SshAccessValue;
  set(next: SshAccessValue): void;
  /** The last GitHub key lookup: who it was for, what came back, whether it
   *  failed. Owned by the adapter so it survives a re-render and can be baked. */
  /** `pending` is the lookup still in flight; while it is set the count is unknown.
   *  `notFound`: GitHub has no account of that name. */
  github: {
    fetchedFor: string;
    keys: string[];
    failed: boolean;
    notFound?: boolean;
    pending?: Promise<void>;
  };
  /** Create a key on this PC and select it. Resolves false when it couldn't. */
  generateKey?(): Promise<boolean>;
}

export interface DefaultBrowserBinding {
  /** Ids of everything picked to install (the browsers among them are offered). */
  selectedApps: readonly string[];
  value: string | undefined;
  set(id: string | undefined): void;
}

export interface ImagesBinding {
  title: string;
  items: readonly {
    label: string;
    path: string;
    set(path: string): void;
    /** Where the picture stands with the person's bootible account, in words (""
     *  for nothing to say). Asked when the row is shown and after each change; it
     *  may send the picture there, so the row says so while it waits. */
    account?(path: string): Promise<string>;
  }[];
  /** A line under the buttons, such as where the picture goes. */
  note?: string;
}

/** Every capability a device can declare, with the binding its section needs. */
export interface Capabilities {
  profileLoad: ProfileBinding;
  base: ChoiceBinding;
  pickers: PickersBinding;
  files: FilesBinding;
  options: OptionsBinding;
  selects: SelectsBinding;
  lines: LinesBinding;
  lookups: LookupsBinding;
  removals: RemovalsBinding;
  deviceName: DeviceNameBinding;
  account: AccountBinding;
  edition: ChoiceBinding;
  network: NetworkBinding;
  streaming: StreamingBinding;
  remoteAccess: RemoteAccessBinding;
  ssh: SshBinding;
  defaultBrowser: DefaultBrowserBinding;
  images: ImagesBinding;
  profileSave: ProfileBinding;
}

export type CapabilityId = keyof Capabilities;

/** The fixed order sections appear in, on every device. */
const SCREEN_ORDER = {
  configure: [
    "profileLoad",
    "base",
    "pickers",
    "files",
    "options",
    "selects",
    "lines",
    "lookups",
    "removals",
  ],
  access: [
    "deviceName",
    "account",
    "edition",
    "network",
    "streaming",
    "remoteAccess",
    "ssh",
    "defaultBrowser",
    "images",
    "profileSave",
  ],
} as const satisfies Record<string, readonly CapabilityId[]>;

export type AssembledScreen = keyof typeof SCREEN_ORDER;

/** What a section can ask of the screen it sits in. */
export interface ScreenContext {
  /** A choice changed: refresh the summary rail and the unsaved-changes mark. */
  changed(): void;
  /** Rebuild the screen (a choice changed which sections exist). */
  rerender(): void;
  /** Open the shared picker screen on a list. */
  openPicker(kind: PickerKind): void;
}

export interface SectionHandle {
  root: HTMLElement;
  /** Check the section's fields, showing any errors. Returns the first invalid
   *  control to focus, or null when everything can be used. */
  invalid?(): HTMLElement | null;
  /** The choices changed elsewhere on the screen: update what depends on them. */
  refresh?(): void;
}

type Renderer<K extends CapabilityId> = (
  binding: Capabilities[K],
  ctx: ScreenContext,
) => SectionHandle | null;

const registry = new Map<CapabilityId, Renderer<CapabilityId>>();

/** Register the one shared section that renders a capability. */
export function registerCapability<K extends CapabilityId>(id: K, render: Renderer<K>): void {
  registry.set(id, render as unknown as Renderer<CapabilityId>);
}

/**
 * Assemble a screen: walk its fixed order and render each capability the device
 * declared. A capability with no binding, or whose section has nothing to show
 * right now, leaves no trace.
 */
export function assemble(
  screen: AssembledScreen,
  declared: Partial<Capabilities>,
  ctx: ScreenContext,
): SectionHandle[] {
  const out: SectionHandle[] = [];
  for (const id of SCREEN_ORDER[screen]) {
    const binding = declared[id];
    const render = registry.get(id);
    if (binding === undefined || !render) continue;
    const handle = render(binding, ctx);
    if (!handle) continue;
    handle.root.dataset.capability = id;
    out.push(handle);
  }
  return out;
}
