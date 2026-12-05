import { describe, expect, it } from "vitest";
import { catalogApp } from "./catalog";
import { DEFAULT_DECK_CONFIG } from "./deck-config";
import { planLines } from "./plan-description";
import type { DeviceEntry } from "./registry";
import { REMOVAL_CATALOG } from "./removals";
import { buildDeckSetup, buildWindowsSetup, type WebWindowsRequest } from "./web-setup";

const ally: DeviceEntry = {
  id: "rog-ally",
  name: "ROG Ally",
  provisioning_models: ["on-device"],
  os: "windows",
  detect: { manufacturer: "ASUSTeK", models: ["RC71L"] },
};
const deck: DeviceEntry = {
  id: "steamdeck",
  name: "Steam Deck",
  provisioning_models: ["on-device"],
  os: "steamos",
};

const request: WebWindowsRequest = {
  modules: [],
  baseId: "steam-bp",
  selectedApps: ["discord", "moonlight"],
  selectedRemovals: ["clipchamp"],
  hostname: "Vengeance X!",
  account: { mode: "local" },
};

describe("buildWindowsSetup", () => {
  const file = buildWindowsSetup(request, ally, "5 December 2026");

  it("makes a PowerShell file Windows PowerShell 5.1 reads correctly", () => {
    expect(file.filename).toBe("bootible-setup.ps1");
    expect(file.content.charCodeAt(0)).toBe(0xfeff);
    expect(file.content.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("previews exactly what was chosen", () => {
    const clipchamp = REMOVAL_CATALOG.find((r) => r.id === "clipchamp")?.name ?? "";
    const text = planLines(file.plan).join("\n");
    expect(text).toContain("Steam");
    expect(text).toContain(catalogApp("discord")?.name);
    expect(text).toContain(catalogApp("moonlight")?.name);
    expect(text).toContain("Start in Steam Big Picture");
    expect(text).toContain("Device name: Vengeance-X");
    expect(file.plan.find((s) => s.heading === "Remove")?.items).toEqual([
      "Copilot app",
      "Desktop shortcuts the installers add",
      clipchamp,
    ]);
    for (const line of planLines(file.plan)) {
      expect(file.content, line).toContain(`'${line.replace(/'/g, "''")}'`);
    }
  });

  it("checks for the device it was made for", () => {
    expect(file.content).toContain("This script was made for a ROG Ally.");
    expect(file.content).toContain("'rc71l'");
  });

  it("leaves Remote Desktop to the device's edition, whatever the page thought", () => {
    const rdp = buildWindowsSetup(
      { ...request, edition: "home", remoteAccess: { rdp: true } },
      ally,
      "today",
    );
    expect(planLines(rdp.plan).join("\n")).toContain("Remote Desktop (skipped on Windows Home)");
    expect(rdp.content).toContain("EditionID");
  });

  it("sets up SSH from a GitHub user name alone", () => {
    const ssh = buildWindowsSetup({ ...request, sshGithubUser: "octocat" }, ally, "today");
    expect(planLines(ssh.plan).join("\n")).toContain("SSH access (keys from github.com/octocat)");
    expect(ssh.content).toContain("$ghUser = 'octocat'");
  });

  it("asks for the Sunshine password on the device when none was typed", () => {
    const sun = buildWindowsSetup(
      {
        ...request,
        remoteAccess: { sunshine: true },
        sunshineUser: "gavin",
        sunshinePromptPass: true,
      },
      ally,
      "today",
    );
    expect(planLines(sun.plan).join("\n")).toContain("Sunshine sign-in");
    expect(sun.content).toContain("Choose a Sunshine password");
  });

  it("carries nothing that only the desktop app can deliver", () => {
    const extra = buildWindowsSetup(
      {
        ...request,
        wallpaperPath: "C:\\Users\\someone\\wall.png",
        lockscreenPath: "C:\\Users\\someone\\lock.png",
        account: { mode: "local", username: "someone", password: "secret-password" },
        wifi: { ssid: "home", password: "wifi-password" },
      },
      ally,
      "today",
    );
    for (const leak of ["wall.png", "lock.png", "secret-password", "wifi-password"]) {
      expect(extra.content, leak).not.toContain(leak);
    }
  });

  it("gives every download its own id", () => {
    const again = buildWindowsSetup(request, ally, "5 December 2026");
    expect(again.content).not.toBe(file.content);
  });
});

describe("buildDeckSetup", () => {
  const config = {
    ...DEFAULT_DECK_CONFIG,
    buildId: "from-the-app",
    flatpakApps: ["flatseal", "discord"],
  };
  const file = buildDeckSetup(config, deck, "5 December 2026");

  it("makes a bash file with Unix line ends", () => {
    expect(file.filename).toBe("bootible-setup.sh");
    expect(file.content.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(file.content).not.toContain("\r");
  });

  it("previews exactly what was chosen", () => {
    const lines = planLines(file.plan);
    expect(lines.join("\n")).toContain(catalogApp("discord")?.name);
    for (const line of lines) expect(file.content, line).toContain(`'${line}'`);
    expect(file.content).toContain("This script was made for a Steam Deck.");
  });
});
