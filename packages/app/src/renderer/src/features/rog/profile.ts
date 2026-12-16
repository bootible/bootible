import type { Profile, StaticIp } from "@bootible/core";
import { sshKeyIdentity } from "@bootible/core/browser";
import type { ProfileBinding } from "../../lib/capabilities";
import { rog } from "../../lib/rog-state";
import { session } from "../../lib/session";
import { surface } from "../../lib/surface";
import { baseAfterProfileLoad } from "./profile-base";
import { keysToSave } from "./ssh-keys";

// Windows profiles: a typed round-trip over rog.* only. The shared profile
// section (features/wizard/sections.ts) does the saving, loading and re-render.

/** Snapshot every selection into a Profile (passwords go in `secrets`, which
 *  main encrypts with DPAPI). */
function capture(name: string): Profile {
  return {
    name,
    deviceModel: session.deviceId || undefined,
    baseId: rog.selectedBaseId || undefined,
    ui: {
      selectedApps: [...rog.selectedApps],
      defaultBrowser: rog.defaultBrowser,
      selectedRemovals: [...rog.selectedRemovals],
      enabledExtras: [...rog.enabledExtras],
      disabledModules: [...rog.disabledModules],
      sshKeys: keysToSave(),
      // Not chosen again yet: keep asking.
      ...(rog.sshKeyNames.length > 0 ? { selectedKeyIds: [...rog.sshKeyNames] } : {}),
      githubUser: rog.githubUser,
      sshPaste: rog.pastedKeys.join("\n"),
      hostname: rog.hostname,
      staticIp: rog.staticIp, // the whole {iface,ip,prefix,gateway,dns}, not just the address
      edition: rog.edition,
      accountMode: rog.accountMode,
      acctUser: rog.acctUser,
      sunshineUser: rog.sunshineUser,
      sunshinePromptPass: rog.sunshinePromptPass,
      wifiSsid: rog.wifiSsid,
      ra: { sunshine: rog.sunshineEnabled, moonlight: rog.moonlight, rdp: rog.rdp },
      raHost: { sunshine: rog.sunshineHost, moonlight: rog.moonlightHost },
      streamingServer: rog.streamingServer,
      wallpaperPath: rog.wallpaperPath,
      lockscreenPath: rog.lockscreenPath,
    },
    secrets: {
      sunshinePass: rog.sunshinePromptPass ? "" : rog.sunshinePass,
      acctPass: rog.acctPass,
      wifiPass: rog.wifiPass,
    },
  };
}

/** Restore a loaded Profile into the state. Returns a note when the profile's
 *  base differs from the one already picked. */
function apply(p: Profile): string | undefined {
  const ui = (p.ui ?? {}) as Record<string, unknown>;
  const list = (k: string) => (Array.isArray(ui[k]) ? (ui[k] as string[]) : []);
  const text = (k: string) => (typeof ui[k] === "string" ? (ui[k] as string) : "");
  const base = baseAfterProfileLoad(
    rog.selectedBaseId,
    p.baseId,
    (id) => rog.baseOptions.find((b) => b.id === id)?.label ?? id,
  );
  rog.selectedBaseId = base.baseId;
  const restore = (set: Set<string>, k: string) => {
    set.clear();
    for (const v of list(k)) set.add(v);
  };
  // The lookup keys must match capture's `ui` keys exactly.
  restore(rog.selectedApps, "selectedApps");
  rog.defaultBrowser = text("defaultBrowser") || undefined;
  restore(rog.selectedRemovals, "selectedRemovals");
  restore(rog.enabledExtras, "enabledExtras");
  restore(rog.disabledModules, "disabledModules");
  rog.savedSshKeys = list("sshKeys");
  rog.selectedKeyIds = new Set(rog.savedSshKeys.map(sshKeyIdentity));
  // Once the keys themselves were kept as `sshKeys`. A file name ticked on one
  // computer can be a different key on this one, so none is ticked from it.
  rog.sshKeyNames = list("selectedKeyIds");
  rog.sshHydrated = true; // this computer's keys are offered, not ticked
  rog.githubUser = text("githubUser");
  rog.pastedKeys = text("sshPaste")
    .split("\n")
    .map((k) => k.trim())
    .filter(Boolean);
  rog.hostname = text("hostname");
  // Legacy profiles kept the static IP as just the address plus staticIpIface.
  const savedIp = ui.staticIp;
  if (savedIp && typeof savedIp === "object") {
    rog.staticIp = savedIp as StaticIp;
  } else if (typeof savedIp === "string" && savedIp.trim()) {
    rog.staticIp = {
      iface: (ui.staticIpIface as "wifi" | "ethernet") || "wifi",
      ip: savedIp.trim(),
      prefix: rog.netSuggestion?.prefix ?? 24,
      gateway: rog.netSuggestion?.gateway,
      dns: rog.netSuggestion?.gateway,
    };
  } else {
    rog.staticIp = undefined;
  }
  rog.edition = ui.edition === "pro" ? "pro" : "home";
  rog.accountMode = ui.accountMode === "microsoft" ? "microsoft" : "local";
  rog.acctUser = text("acctUser");
  rog.wifiSsid = text("wifiSsid");
  rog.sunshineUser = text("sunshineUser");
  const ra = (ui.ra ?? {}) as Record<string, unknown>;
  rog.sunshineEnabled = Boolean(ra.sunshine);
  rog.moonlight = Boolean(ra.moonlight);
  // Remote Desktop needs Windows Pro: a Home profile never carries it. A
  // downloaded script finds the edition out on the device, so the web keeps it.
  rog.rdp = Boolean(ra.rdp) && (surface.web || rog.edition === "pro");
  const raHost = (ui.raHost ?? {}) as Record<string, unknown>;
  rog.sunshineHost = Boolean(raHost.sunshine);
  rog.moonlightHost = Boolean(raHost.moonlight);
  rog.streamingServer = ui.streamingServer === "apollo" ? "apollo" : "sunshine";
  rog.sunshinePromptPass = Boolean(ui.sunshinePromptPass);
  rog.sunshinePass = rog.sunshinePromptPass ? "" : (p.secrets?.sunshinePass ?? "");
  rog.acctPass = p.secrets?.acctPass ?? "";
  rog.wifiPass = p.secrets?.wifiPass ?? "";
  rog.wallpaperPath = text("wallpaperPath");
  rog.lockscreenPath = text("lockscreenPath");
  rog.customiseHydrated = false; // re-resolve the plan for the restored base
  rog.keepRestoredCustomise = true; // ...but keep the restored extras and unticked modules
  return base.note;
}

/** What the loaded profile couldn't bring with it, for the note beside its name. */
async function afterApply(): Promise<string | undefined> {
  const keys =
    rog.sshKeyNames.length > 0
      ? "it was saved with only the names of its SSH keys, so choose the keys again under Access"
      : undefined;
  return [keys, await clearMissingImages()].filter(Boolean).join("; ") || undefined;
}

/** A profile keeps the image paths of the computer that saved it. Clear any
 *  that are not on this one, so the stick is never written without them. */
async function clearMissingImages(): Promise<string | undefined> {
  const chosen = [rog.wallpaperPath, rog.lockscreenPath].filter(Boolean);
  if (chosen.length === 0) return undefined;
  const missing = new Set((await window.bootible?.missingImages?.(chosen)) ?? []);
  const gone: string[] = [];
  if (missing.has(rog.wallpaperPath)) {
    gone.push("wallpaper");
    rog.wallpaperPath = "";
  }
  if (missing.has(rog.lockscreenPath)) {
    gone.push("lock screen");
    rog.lockscreenPath = "";
  }
  if (gone.length === 0) return undefined;
  return `its ${gone.join(" and ")} ${gone.length > 1 ? "are" : "is"} not on this computer, so choose ${gone.length > 1 ? "them" : "it"} again`;
}

export const rogProfile: ProfileBinding = { capture, apply, afterApply, state: rog.profile };
