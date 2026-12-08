import type { UserSource } from "../components/DeviceReach";
import type { MediaMethod } from "../components/MediaBuilder";
import type { AsyncStatus } from "../components/StatusMessage";
import type { Capabilities, PickerKind } from "./capabilities";
import { session } from "./session";

/** One read-out row in the summary rail. */
export interface SummaryRow {
  key: string;
  value: string;
  /** Only worth showing while the user is on the step it belongs to. Left out
   *  once that step is behind them, so the rail stays short. */
  detail?: boolean;
}

/** Something an earlier step still needs before this device can be set up. */
export interface MediaBlocker {
  /** What is missing, e.g. "The Windows username is missing." */
  message: string;
  /** The step where it is fixed. */
  step: WizardStep;
}

/** A list the shared `apps` picker screen can show for this device. */
export interface PickerBinding {
  title: string;
  sub: string;
  /** What one item is called: "app", "emulator", "plugin", "manager". */
  noun: string;
  loading: string;
  failed: string;
  /** Build the picker. `changed` is called after every selection change. Throws
   *  when the list can't be loaded. */
  load(changed: () => void): Promise<HTMLElement[]>;
  /** How many are selected in THIS list (never those picked on another). */
  count(): number;
}

export interface MediaContext {
  /** A note about work beside the build (streaming being set up on this PC). */
  report(status: AsyncStatus | null): void;
}

export type WizardStep = "configure" | "access" | "media";

/**
 * What a device family gives the shared wizard screens. The screens are the
 * same for every device; an adapter only says what the device can do
 * (capability bindings over its own state) and does its builds. A step the
 * device has no use for is left out (`access`, `media`).
 */
export interface DeviceAdapter {
  /** The home screen's read-out for this device. */
  home: { flow: string; firstStep: string };
  /** The line under each step's title. */
  copy: Partial<Record<WizardStep, string>>;
  /** A step's own name and heading, where the shared ones don't describe what
   *  this device does there (a device set up over a cable builds no media). */
  steps?: Partial<Record<WizardStep, { label: string; title: string }>>;
  /** Fetch what the configure screen needs. Rejects when it can't be loaded. */
  prepareConfigure(): Promise<void>;
  configure(): Partial<Capabilities>;
  /** Why the steps after configure can't be opened yet, or "". */
  configureIncomplete(): string;
  prepareAccess?(): Promise<void>;
  access?(): Partial<Capabilities>;
  /** The ways this device's setup can be applied, in tab order. */
  media?(ctx: MediaContext): MediaMethod[];
  /** What an earlier step still needs before the setup can be applied. Shown at
   *  the top of the media step with a way back; empty when nothing is missing. */
  mediaBlockers?(): MediaBlocker[];
  pickers(): Partial<Record<PickerKind, PickerBinding>>;
  /** What was chosen on ONE step, for that step's group in the summary rail. */
  summary(step: WizardStep): SummaryRow[];
  /** What the app already knows about reaching the device once it is set up. */
  reach(): {
    user: string;
    address: string;
    userPlaceholder: string;
    /** When the app does not know the account name: what to suggest it from. */
    userSource?: UserSource;
  };
}

const adapters = new Map<string, DeviceAdapter>();

/** Register the adapter for an OS registry id ("windows", "steamos", …). */
export function registerAdapter(os: string, adapter: DeviceAdapter): void {
  adapters.set(os, adapter);
}

/** The selected device's adapter, or null when none is registered for its OS. */
export function currentAdapter(): DeviceAdapter | null {
  return adapters.get(session.deviceOs) ?? null;
}

/** True when a declared screen has at least one capability on it. */
function declaresAny(declared: Partial<Capabilities> | undefined): boolean {
  return Object.values(declared ?? {}).some((binding) => binding !== undefined);
}

/**
 * The wizard steps the selected device goes through, in order. A step the
 * device declares nothing for is not a step: it is skipped by Continue and left
 * out of the summary rail.
 */
export function stepsFor(adapter: DeviceAdapter): WizardStep[] {
  const steps: WizardStep[] = ["configure"];
  if (declaresAny(adapter.access?.())) steps.push("access");
  if (adapter.media) steps.push("media");
  return steps;
}
