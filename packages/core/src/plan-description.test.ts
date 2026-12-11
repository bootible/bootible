import { describe, expect, it } from "vitest";
import { allyCatalog } from "./ally-modules";
import { BASES } from "./bases";
import { buildConfig } from "./bootible-config";
import { catalogApp } from "./catalog";
import { DEFAULT_DECK_CONFIG } from "./deck-config";
import {
  describeDeckPlan,
  describeWindowsPlan,
  type PlanSection,
  planLines,
} from "./plan-description";
import { REMOVAL_CATALOG } from "./removals";

const items = (plan: PlanSection[], heading: string): string[] =>
  plan.find((s) => s.heading === heading)?.items ?? [];
const all = (plan: PlanSection[]): string[] => plan.flatMap((s) => s.items);

describe("describeWindowsPlan", () => {
  it("lists exactly the chosen apps, removals and access", () => {
    const plan = describeWindowsPlan(
      buildConfig({
        device: "rog-ally",
        modules: ["power", "steam", "apps", "ssh-key"],
        settings: {
          selected_apps: ["discord", "moonlight"],
          strip_removals: ["clipchamp", "solitaire"],
          ssh_public_keys: ["ssh-ed25519 AAAA one", "ssh-ed25519 BBBB two"],
        },
      }),
    );
    expect(items(plan, "Install")).toEqual([
      "Steam",
      catalogApp("discord")?.name,
      catalogApp("moonlight")?.name,
    ]);
    expect(items(plan, "Change")).toEqual(["Power & thermals"]);
    expect(items(plan, "Remove")).toEqual([
      "Desktop shortcuts the installers add",
      "Solitaire Collection",
      "Clipchamp",
    ]);
    expect(items(plan, "Set up")).toEqual([
      "A restore point, taken before anything else",
      "SSH access (2 keys)",
    ]);
    expect(all(plan)).not.toContain(catalogApp("spotify")?.name);
  });

  it("shows only changes when nothing but the floor is chosen", () => {
    const plan = describeWindowsPlan(
      buildConfig({
        device: "rog-ally",
        modules: ["power", "display", "windows-defaults", "optimization"],
      }),
    );
    expect(plan.map((s) => s.heading)).toEqual(["Change", "Remove", "Set up"]);
    expect(items(plan, "Change")).toHaveLength(5);
    expect(items(plan, "Remove")).toEqual(["Copilot app"]);
    expect(items(plan, "Set up")).toEqual(["A restore point, taken before anything else"]);
  });

  it("removes nothing unless a removal was chosen", () => {
    const plan = describeWindowsPlan(buildConfig({ device: "rog-ally", modules: ["power"] }));
    expect(items(plan, "Remove")).toEqual([]);
  });

  it("names the device, the address, the browser and a GitHub user's keys", () => {
    const plan = describeWindowsPlan(
      buildConfig({
        device: "rog-ally",
        modules: ["apps", "static-ip", "ssh-key", "remote-desktop"],
        settings: {
          computer_name: "VENGEANCE",
          selected_apps: ["firefox"],
          default_browser: "firefox",
          static_ip: { ip: "10.0.0.9", prefix: 24, gateway: "10.0.0.1", dns: "10.0.0.1" },
          ssh_github_user: "octocat",
        },
      }),
    );
    expect(items(plan, "Change")).toEqual([
      "Device name: VENGEANCE",
      "Fixed address: 10.0.0.9",
      `Default browser: ${catalogApp("firefox")?.name}`,
    ]);
    expect(items(plan, "Set up")).toEqual([
      "A restore point, taken before anything else",
      "SSH access (keys from github.com/octocat)",
      "Remote Desktop (skipped on Windows Home)",
    ]);
  });

  it("has a line for every module in the catalogue, so none runs unannounced", () => {
    for (const mod of allyCatalog.filter((m) => !m.planned && m.id !== "apps")) {
      const plan = describeWindowsPlan(buildConfig({ device: "rog-ally", modules: [mod.id] }));
      // One line is the restore point every run takes; the rest are the module's.
      expect(all(plan).length, mod.id).toBeGreaterThan(1);
    }
  });

  it("has a line for every removal in the catalogue", () => {
    const plan = describeWindowsPlan(
      buildConfig({
        device: "rog-ally",
        modules: ["power"],
        settings: { strip_removals: REMOVAL_CATALOG.map((r) => r.id) },
      }),
    );
    expect(items(plan, "Remove")).toEqual(REMOVAL_CATALOG.map((r) => r.name));
  });
});

describe("describeDeckPlan", () => {
  it("lists exactly what was chosen", () => {
    const plan = describeDeckPlan({
      ...DEFAULT_DECK_CONFIG,
      flatpakApps: ["flatseal", "discord"],
      decky: { enabled: true, plugins: ["PowerTools"] },
      proton: { ge: true, protonUpQt: false, protontricks: false },
      ssh: { enabled: true, port: 22, authorizedKeys: ["ssh-ed25519 AAAA one"] },
    });
    expect(items(plan, "Install")).toEqual([
      catalogApp("flatseal")?.name,
      catalogApp("discord")?.name,
      "Decky Loader",
      "Decky plugin: PowerTools",
      "Proton-GE",
    ]);
    expect(items(plan, "Set up")).toEqual([
      "A rollback snapshot, taken before anything else",
      "The Steam keyboard fitted to the screen in Desktop Mode",
      "SSH access (1 key)",
    ]);
  });

  it("has a line for every switch a Deck setup can turn on", () => {
    const everything = describeDeckPlan({
      hostname: "deck",
      createSnapshot: true,
      flatpakApps: ["firefox"],
      defaultBrowser: "firefox",
      ssh: { enabled: true, port: 2222, authorizedKeys: [], githubUser: "octocat" },
      decky: { enabled: true, plugins: [] },
      proton: { ge: true, protonUpQt: true, protontricks: true },
      emudeck: true,
      emulationStorage: "auto",
      sunshine: { enabled: true, user: "deck", promptPass: true },
      rdp: true,
      tailscale: true,
      waydroid: true,
      stickdeck: true,
      passwordManagers: { managers: ["bitwarden"], method: "flatpak" },
      staticIp: { iface: "wifi", ip: "10.0.0.8", prefix: 24, gateway: "10.0.0.1", dns: "10.0.0.1" },
    });
    for (const expected of [
      "Decky Loader",
      "Proton-GE",
      "ProtonUp-Qt",
      "Protontricks",
      "EmuDeck",
      "Sunshine",
      "Tailscale",
      "Waydroid installer",
      "StickDeck",
      "Bitwarden",
      "Device name: deck",
      "Fixed address: 10.0.0.8",
      `Default browser: ${catalogApp("firefox")?.name}`,
      "SSH access on port 2222 (keys from github.com/octocat)",
      "Remote Desktop into Desktop Mode",
      "Sunshine sign-in",
      "A rollback snapshot, taken before anything else",
    ]) {
      expect(all(everything), expected).toContain(expected);
    }
  });

  it("says nothing about what is switched off", () => {
    const plan = describeDeckPlan({
      ...DEFAULT_DECK_CONFIG,
      createSnapshot: false,
      keyboardFit: false,
      flatpakApps: [],
      decky: { enabled: false, plugins: [] },
      proton: { ge: false, protonUpQt: false, protontricks: false },
    });
    expect(plan).toEqual([]);
  });
});

describe("planLines", () => {
  it("puts the heading on the first line of each section only, in one column", () => {
    const lines = planLines([
      { heading: "Install", items: ["Steam", "Discord"] },
      { heading: "Set up", items: ["SSH access (1 key)"] },
    ]);
    expect(lines).toEqual(["  Install    Steam, Discord", "  Set up     SSH access (1 key)"]);
  });

  it("wraps a long list and keeps every item", () => {
    const names = Array.from({ length: 30 }, (_, i) => `Application ${i + 1}`);
    const lines = planLines([{ heading: "Install", items: names }]);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => line.length <= 78 && line.trim() !== "")).toBe(true);
    expect(
      lines
        .join(" ")
        .replace(/\s+/g, " ")
        .replace(/^ Install /, ""),
    ).toBe(names.join(", "));
  });

  it("puts each change on its own line", () => {
    const lines = planLines([{ heading: "Change", items: ["Power & thermals", "Display & GPU"] }]);
    expect(lines).toEqual(["  Change     Power & thermals", "             Display & GPU"]);
  });
});

describe("the bases, described for a Windows that is already installed", () => {
  it("names each one by what the script does", () => {
    expect(BASES.map((b) => b.installed?.label)).toEqual([
      "Tune Windows",
      "Tune Windows and start in Steam Big Picture",
      // The same steps as "Tune Windows" when nothing is reinstalled, so it is
      // not offered as a separate choice.
      undefined,
    ]);
  });
});
