import type { BasePlan, PlanModule, RemovalEntry } from "@bootible/core";
import type { Capabilities, ToggleSpec } from "../../lib/capabilities";
import type { SummaryRow } from "../../lib/device-adapter";
import { rog } from "../../lib/rog-state";
import { surface } from "../../lib/surface";
import { pickedCount } from "./pickers";
import { rogProfile } from "./profile";

// What the configure screen shows for a Windows handheld: the base, what that
// base runs (untick anything), the extras, the app pickers and the removals.

const FLOOR_WARNING = "Not recommended.";

// The resolved plan (floor / base / extras) for the chosen base.
let basePlan: BasePlan | null = null;
// Opt-in removals (generic Windows bloat and trialware), off until ticked.
let removalsCatalog: RemovalEntry[] = [];

/** Load what configure needs: the bases, and the chosen base's plan. Rejects
 *  when the bases or the plan can't be read, so the screen can offer a retry. */
export async function prepareRogConfigure(): Promise<void> {
  const api = window.bootible;
  if (!api?.getBases) throw new Error("no bridge");
  if (!rog.baseOptions.length) rog.baseOptions = await api.getBases();
  // The picker counts need the app catalog; without it they read 0.
  if (!rog.appGroups.length && api.getAppGroups) {
    try {
      rog.appGroups = await api.getAppGroups();
    } catch {}
  }
  if (!removalsCatalog.length && api.getRemovals) {
    try {
      removalsCatalog = await api.getRemovals();
    } catch {}
  }
  if (!rog.selectedBaseId) {
    basePlan = null;
    return;
  }
  if (rog.customiseHydrated) return;
  // A fresh base (not a just-loaded profile) gets that base's defaults.
  const fresh = !rog.keepRestoredCustomise;
  basePlan = null;
  basePlan = await api.getBasePlan(rog.selectedBaseId);
  if (fresh) {
    rog.disabledModules.clear();
    rog.enabledExtras.clear();
    // Pre-tick the recommended removals: the user reviews and unticks what to
    // keep. A restored profile keeps exactly the removals it saved.
    rog.selectedRemovals.clear();
    for (const r of removalsCatalog) if (r.recommended) rog.selectedRemovals.add(r.id);
  }
  rog.keepRestoredCustomise = false;
  rog.customiseHydrated = true;
}

function moduleToggle(m: PlanModule, kind: "floor" | "base" | "extra"): ToggleSpec {
  const extra = kind === "extra";
  return {
    label: m.name,
    desc: m.description,
    changes: m.changes,
    checked: extra ? rog.enabledExtras.has(m.id) : !rog.disabledModules.has(m.id),
    // Floor and base run unless unticked; extras run only when ticked.
    onChange: (on) => {
      const set = extra ? rog.enabledExtras : rog.disabledModules;
      if (on === extra) set.add(m.id);
      else set.delete(m.id);
    },
    offWarning: kind === "floor" ? FLOOR_WARNING : undefined,
    action:
      m.id === "apps"
        ? { label: () => `Choose apps (${pickedCount("apps")})`, picker: "apps" }
        : undefined,
  };
}

export function rogConfigure(): Partial<Capabilities> {
  const out: Partial<Capabilities> = {
    // Profiles are kept by the desktop app; a web page has nowhere to keep them.
    profileLoad: surface.web ? undefined : rogProfile,
    base: {
      title: "Base",
      options: rog.baseOptions.map((b) => ({
        id: b.id,
        title: b.label,
        description: b.description,
        tag: b.tag,
      })),
      selected: rog.selectedBaseId,
      onChange: (id) => {
        rog.selectedBaseId = id;
        rog.customiseHydrated = false; // re-resolve the plan for the new base
      },
      emptyHint: surface.web
        ? "Pick what the script does to the Windows already on your handheld. Nothing is reinstalled."
        : "Pick the experience your handheld boots into. Every base is driver-complete, debloated and tuned.",
    },
  };
  if (!basePlan || !rog.selectedBaseId) return out;
  const plan = basePlan;
  out.pickers = {
    title: "Apps and emulators",
    rows: [
      {
        kind: "apps",
        label: "Apps",
        desc: "Browsers, comms, launchers, dev tools, VPNs and more.",
        count: () => pickedCount("apps"),
      },
      {
        kind: "emulators",
        label: "Emulators",
        desc: "EmuDeck, RetroArch and per-system emulators.",
        count: () => pickedCount("emulators"),
      },
    ],
  };
  const groups = [
    { title: "Core", rows: plan.floor.map((m) => moduleToggle(m, "floor")) },
    { title: "From your base", rows: plan.base.map((m) => moduleToggle(m, "base")) },
    { title: "Extras", rows: plan.extras.map((m) => moduleToggle(m, "extra")) },
  ];
  out.options = { groups: groups.filter((g) => g.rows.length > 0) };
  if (removalsCatalog.length) {
    out.removals = {
      label: "Remove apps (optional)",
      note: "Recommended bloat and trialware is pre-ticked. Untick anything you want to keep. Phone Link is kept by default.",
      items: removalsCatalog.map((r) => ({
        id: r.id,
        label: r.name,
        sublabel: r.note,
        recommended: r.recommended,
      })),
      selected: () => rog.selectedRemovals,
      set: (id, on) => {
        if (on) rog.selectedRemovals.add(id);
        else rog.selectedRemovals.delete(id);
      },
    };
  }
  return out;
}

/** Why the steps after configure can't be opened yet. */
export function rogConfigureIncomplete(): string {
  return rog.selectedBaseId ? "" : "Pick a base first.";
}

/** What is selected on the configure screen, for the summary rail. */
export function rogConfigureSummary(): SummaryRow[] {
  const base = rog.baseOptions.find((b) => b.id === rog.selectedBaseId)?.label;
  const rows: SummaryRow[] = [{ key: "base", value: base ?? "not picked yet" }];
  if (!basePlan || !rog.selectedBaseId) return rows;
  const on = (list: PlanModule[]) => list.filter((m) => !rog.disabledModules.has(m.id)).length;
  rows.push(
    { key: "core", value: `${on(basePlan.floor)} of ${basePlan.floor.length}`, detail: true },
    {
      key: "from base",
      value: `${on(basePlan.base)} of ${basePlan.base.length}`,
      detail: true,
    },
    // No count for extras when the base offers none: it could never change.
    ...(basePlan.extras.length
      ? [{ key: "extras", value: String(rog.enabledExtras.size), detail: true }]
      : []),
    { key: "apps", value: String(pickedCount("apps")) },
    { key: "emulators", value: String(pickedCount("emulators")) },
    { key: "removals", value: String(rog.selectedRemovals.size), detail: true },
  );
  return rows;
}
