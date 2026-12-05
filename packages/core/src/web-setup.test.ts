import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  it("makes a file a default Windows 11 runs on a double-click", () => {
    // "Run with PowerShell" on a .ps1 is refused where scripts are disabled, which
    // is the default; the window closes before a line runs. A .cmd starts
    // PowerShell itself, allowed for that one run.
    expect(file.filename).toBe("bootible-setup.cmd");
    expect(file.content.startsWith("@echo off\r\n")).toBe(true);
    expect(file.content.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    const [starter, script] = file.content.split("#bootible-powershell\r\n");
    // cmd.exe reads its part in the console's code page, so that part is plain ASCII.
    expect(starter).toMatch(/^[\x20-\x7e\r\n]+$/);
    expect(starter).toContain("-ExecutionPolicy Bypass");
    expect(script).toContain("param([switch]$Apply)");
  });

  it.skipIf(process.platform !== "win32")(
    "runs on a double-click with scripts disabled, and stops at the wrong device",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "bootible-cmd-"));
      try {
        const path = join(dir, "bootible-setup.cmd");
        writeFileSync(path, file.content, "utf8");
        const out = spawnSync("cmd.exe", ["/d", "/c", path], {
          encoding: "utf8",
          input: "",
          env: { ...process.env, TEMP: dir, TMP: dir, PSExecutionPolicyPreference: "Restricted" },
          timeout: 60_000,
        });
        expect(out.stdout).toContain("bootible setup for ROG Ally");
        expect(out.stdout).toContain("This script was made for a ROG Ally.");
        expect(out.stdout + out.stderr).not.toContain("running scripts is disabled");
        // The copy it ran from does not stay behind in the temp folder.
        expect(existsSync(join(dir, "bootible-setup.ps1"))).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    90_000,
  );

  // Seen on a real Ally: the window was closed with its X at "Press any key to
  // close", so the starter never reached its own clean-up.
  it.skipIf(process.platform !== "win32")(
    "removes its temp copy before it waits for the closing key",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "bootible-copy-"));
      try {
        const copy = join(dir, "bootible-setup.ps1");
        const script = file.content.slice(file.content.indexOf("#bootible-powershell"));
        writeFileSync(copy, `﻿${script}`, "utf8");
        // Runs the copy the way the starter does, without the starter's clean-up after it.
        const out = spawnSync(
          "powershell",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", copy],
          {
            encoding: "utf8",
            input: "",
            env: { ...process.env, TEMP: dir, TMP: dir },
            timeout: 60_000,
          },
        );
        expect(out.stdout).toContain("Press any key to close.");
        expect(existsSync(copy)).toBe(false);

        // A script someone saved elsewhere is theirs: it stays.
        const kept = join(dir, "kept", "bootible-setup.ps1");
        mkdirSync(join(dir, "kept"));
        writeFileSync(kept, `﻿${script}`, "utf8");
        spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", kept], {
          encoding: "utf8",
          input: "",
          env: { ...process.env, TEMP: dir, TMP: dir },
          timeout: 60_000,
        });
        expect(existsSync(kept)).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    150_000,
  );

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
