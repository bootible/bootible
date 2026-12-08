import type { AppEntry, AppGroup } from "@bootible/core";
import { catalogApp } from "@bootible/core/browser";
import { rog } from "../../lib/rog-state";

// The remote-access tools on a Windows handheld. Each has ONE switch, shown on the
// Access screen and in the apps list: both read and write the state named here, so
// they can never disagree.

/** Where one tool's switch lives. */
export interface AccessTool {
  on(): boolean;
  set(on: boolean): void;
}

export const rogAccessTools: Record<"sunshine" | "moonlight" | "tailscale", AccessTool> = {
  sunshine: {
    on: () => rog.sunshineEnabled,
    set: (on) => {
      rog.sunshineEnabled = on;
    },
  },
  // Moonlight used to have two switches: the streaming one and its row in the
  // apps list. A profile saved then may have only the app picked, so that still
  // counts as on; any change settles it on the streaming switch alone.
  moonlight: {
    on: () => rog.moonlight || rog.selectedApps.has("moonlight"),
    set: (on) => {
      rog.moonlight = on;
      rog.selectedApps.delete("moonlight");
    },
  },
  // Tailscale is a plain install, so the app selection is its switch.
  tailscale: {
    on: () => rog.selectedApps.has("tailscale"),
    set: (on) => {
      if (on) rog.selectedApps.add("tailscale");
      else rog.selectedApps.delete("tailscale");
    },
  },
};

/** The tool behind an app id, if it is one. */
export function rogAccessTool(id: string): AccessTool | undefined {
  return Object.hasOwn(rogAccessTools, id)
    ? rogAccessTools[id as keyof typeof rogAccessTools]
    : undefined;
}

/** Sunshine's row for the apps list. The catalog keeps it out of the list of
 *  plain installs, because the setup flow installs it with its sign-in. */
function sunshineEntry(): AppEntry {
  const app = catalogApp("sunshine");
  return {
    id: "sunshine",
    name: app?.name ?? "Sunshine (server)",
    wingetId: app?.winget?.id,
    desc: "Streams this device's games. Its sign-in is set on the Access screen.",
  };
}

/** The app groups as the apps list shows them: Sunshine sits next to Moonlight. */
export function withAccessTools(groups: readonly AppGroup[]): AppGroup[] {
  return groups.map((g) => {
    const at = g.apps.findIndex((a) => a.id === "moonlight");
    if (at < 0 || g.apps.some((a) => a.id === "sunshine")) return g;
    const apps = [...g.apps];
    apps.splice(at + 1, 0, sunshineEntry());
    return { ...g, apps };
  });
}
