import { describe, expect, it } from "vitest";
import { allyExecutor } from "./ally-executor";
import { generateBootstrapScript } from "./bootstrap";
import type { DeviceEntry } from "./registry";

const device: DeviceEntry = {
  id: "rog-ally",
  name: "ROG Ally",
  provisioning_models: ["on-device"],
};

const script = generateBootstrapScript({
  device,
  config: { schema: 2, device: "rog-ally", settings: { sleep_mode: "hibernate" } },
  executorFactory: allyExecutor,
});

describe("generateBootstrapScript", () => {
  it("is a self-contained PowerShell script that needs no node runtime", () => {
    expect(script).toContain("$ErrorActionPreference");
    expect(script.toLowerCase()).not.toContain("node");
  });

  it("repairs a missing winget source once winget is ready, before onboard starts", () => {
    const repair = script.indexOf("Microsoft.Winget.Source");
    expect(repair).toBeGreaterThan(script.indexOf("winget ready"));
    expect(repair).toBeLessThan(script.indexOf("bootible onboard starting"));
  });

  it("enables system restore and creates both named checkpoints", () => {
    expect(script).toContain("Enable-ComputerRestore");
    expect(script).toContain("Fresh Windows (pre-bootible)");
    expect(script).toContain("bootible configured");
  });

  it("bakes in the real module commands (powercfg, winget, reg, sc)", () => {
    expect(script).toContain("powercfg");
    expect(script).toContain("winget");
    expect(script).toContain("reg");
    expect(script).toContain("sc");
  });

  it("orders the fresh checkpoint before module work and post-config after", () => {
    const fresh = script.indexOf("Fresh Windows (pre-bootible)");
    const powercfg = script.indexOf("powercfg");
    const post = script.indexOf("bootible configured");
    expect(fresh).toBeLessThan(powercfg);
    expect(powercfg).toBeLessThan(post);
  });

  it("writes the game settings again after the app installs, since Windows resets them", () => {
    const withApps = generateBootstrapScript({
      device,
      config: {
        schema: 2,
        device: "rog-ally",
        modules: ["windows-defaults", "apps"],
        settings: { selected_apps: ["vlc"] },
      },
      executorFactory: allyExecutor,
    });
    const set = "'GameDVR_FSEBehaviorMode' '/t' 'REG_DWORD' '/d' '2'";
    const first = withApps.indexOf(set);
    const last = withApps.lastIndexOf(set);
    expect(first).toBeGreaterThan(-1);
    expect(last).toBeGreaterThan(withApps.indexOf("VideoLAN.VLC"));
    expect(last).toBeLessThan(withApps.indexOf("bootible onboard complete"));
  });

  it("takes the bootible configured restore point last, after the app installs", () => {
    // Taken mid-setup it raced Windows' updater and the app installers' own
    // restore points; at the end nothing else is asking for one.
    const withApps = generateBootstrapScript({
      device,
      config: {
        schema: 2,
        device: "rog-ally",
        modules: ["windows-defaults", "apps"],
        settings: { selected_apps: ["vlc"] },
      },
      executorFactory: allyExecutor,
    });
    const post = withApps.indexOf("-Description ''bootible configured''");
    expect(post).toBeGreaterThan(withApps.indexOf("& winget install @a"));
    expect(post).toBeGreaterThan(withApps.lastIndexOf("GameDVR_FSEBehaviorMode"));
    expect(post).toBeLessThan(withApps.indexOf("bootible onboard complete"));
  });

  it("writes the Steam Big Picture Run entry without Windows PowerShell mangling its quotes", () => {
    const bp = generateBootstrapScript({
      device,
      config: { schema: 2, device: "rog-ally", modules: ["steam-bigpicture"], settings: {} },
      executorFactory: allyExecutor,
    });
    expect(bp).toContain("Start-Process -FilePath 'reg' -ArgumentList ");
    expect(bp).not.toContain(
      "& 'reg' 'add' 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'",
    );
  });

  it("wraps each step so one failure does not abort the rest", () => {
    expect(script).toContain("try {");
    expect(script).toContain("catch {");
  });
});
