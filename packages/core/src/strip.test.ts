import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateStripLauncher, generateStripScript } from "./strip";

const config = {
  schema: 2 as const,
  device: "rog-ally",
  settings: {
    sleep_mode: "hibernate",
    hibernate_after_minutes: 30,
    power_button_action: "sleep",
    disable_cpu_boost_on_battery: true,
  },
};

describe("generateStripLauncher", () => {
  it("runs the strip elevated, then user-scope installs in the non-elevated session", () => {
    const bat = generateStripLauncher();
    expect(bat).toContain("@echo off");
    expect(bat).toContain("-Verb RunAs"); // strip runs elevated
    // Poll for the strip.done marker rather than -Verb RunAs -Wait, which doesn't
    // reliably wait across the UAC boundary (raced the user-scope step on real HW).
    expect(bat).toContain("strip.done");
    expect(bat).toContain(":bootible_wait"); // the wait-for-completion poll loop
    expect(bat).toContain("bootible.ps1"); // aligned name
    expect(bat).toContain("bootible*.ps1"); // wildcard fallback
    expect(bat).toContain("user-installs.ps1"); // user-scope step in THIS session
    expect(bat).toContain("\r\n"); // Windows line endings for a .bat
  });
});

describe("generateStripScript", () => {
  const script = generateStripScript(config);

  it("self-elevates (UAC), pauses at the end, and takes a restore point", () => {
    expect(script).toContain("IsInRole");
    expect(script).toContain("-Verb RunAs"); // self-elevation relaunch
    expect(script).toContain("Checkpoint-Computer");
    expect(script).toContain("Press Enter to close"); // window stays open on error
  });

  it("does not wait forever on a restore point System Restore never finishes", () => {
    expect(script).toContain("-Description ''Factory ROG (pre-bootible strip)''");
    expect(script).toContain(".WaitForExit(600000)");
  });

  it("repairs a missing winget source before any module runs winget", () => {
    const repair = script.indexOf("Microsoft.Winget.Source");
    expect(repair).toBeGreaterThan(-1);
    expect(repair).toBeLessThan(script.indexOf("FLOOR + selected modules"));
  });

  it("writes a full inventory before stripping anything", () => {
    expect(script).toContain("inventory-appx.txt");
    expect(script).toContain("inventory-win32.txt");
  });

  it("stages wallpaper/lock screen into the user's Pictures (not C:\\bootible)", () => {
    expect(script).toContain("wallpapers\\$($img[0]).*"); // globs the staged images
    expect(script).toContain("$env:USERPROFILE\\Pictures"); // copies them there
    expect(script).toContain("PersonalizationCSP"); // and points Windows at them
  });

  it("beacons on the LAN at the end so the desktop can discover it (no IP needed)", () => {
    expect(script).toContain("status = 'done'");
    expect(script).toContain("EnableBroadcast");
    expect(script).toContain("beacon.ps1");
  });

  it("sets the Sunshine login without writing its password to strip.log", () => {
    const withCreds = generateStripScript({
      ...config,
      modules: ["sunshine-creds"],
      settings: { ...config.settings, sunshine_user: "me", sunshine_pass: "hunter2" },
    });
    expect(withCreds).toContain("'--creds' 'me' 'hunter2'");
    const logged = withCreds.split("\n").filter((l) => l.startsWith("Write-Strip"));
    expect(logged.some((l) => l.includes("--creds"))).toBe(true);
    expect(logged.join("\n")).not.toContain("hunter2");
  });

  it("installs the user's picked apps when the config carries modules", () => {
    const withApps = generateStripScript({
      schema: 2,
      device: "rog-ally",
      modules: ["power", "apps"],
      settings: { sleep_mode: "hibernate", selected_apps: ["vlc"] },
    });
    expect(withApps).toContain("VideoLAN.VLC"); // the app-picker install
    expect(withApps).toContain("powercfg"); // floor still runs
    expect(withApps).not.toContain("aka.ms/getwinget"); // no Store update without msstore apps
  });

  it("updates App Installer first only when a Store app is picked", () => {
    const withStore = generateStripScript({
      schema: 2,
      device: "rog-ally",
      modules: ["apps"],
      settings: { sleep_mode: "hibernate", selected_apps: ["chatgpt"] },
    });
    expect(withStore).toContain("aka.ms/getwinget"); // chatgpt is msstore → update first
  });

  it("applies the floor (incl. Copilot removal + Recall off)", () => {
    expect(script).toContain("powercfg"); // power floor
    expect(script).toContain("HwSchMode"); // display floor
    expect(script).toContain("DisableAIDataAnalysis"); // Recall off
    expect(script).toContain("Copilot"); // Copilot removal from windows-defaults
  });

  it("writes the game settings again at the end, since Windows resets them", () => {
    const withApps = generateStripScript({
      schema: 2,
      device: "rog-ally",
      modules: ["windows-defaults", "apps"],
      settings: { selected_apps: ["vlc"] },
    });
    const set = "'GameDVR_FSEBehaviorMode' '/t' 'REG_DWORD' '/d' '2'";
    const first = withApps.indexOf(set);
    const last = withApps.lastIndexOf(set);
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(withApps.indexOf("VideoLAN.VLC"));
    expect(last).toBeGreaterThan(withApps.lastIndexOf("$stripWin32"));
    expect(last).toBeLessThan(withApps.indexOf("bootible strip complete"));
    // Not chosen, not written.
    const without = generateStripScript({ schema: 2, device: "rog-ally", modules: ["power"] });
    expect(without).not.toContain("GameDVR_FSEBehaviorMode");
  });

  it("offers GitHub-key SSH (prompt + fetch + OpenSSH setup) for the standalone strip", () => {
    expect(script).toContain("GitHub username");
    expect(script).toContain("github.com/$ghUser.keys");
    expect(script).toContain("Microsoft.OpenSSH.Preview");
    expect(script).toContain("administrators_authorized_keys");
  });

  it("skips the runtime GitHub prompt when the app already baked SSH keys", () => {
    const baked = generateStripScript({
      schema: 2,
      device: "rog-ally",
      modules: ["ssh-key"],
      settings: { sleep_mode: "hibernate", ssh_public_keys: ["ssh-ed25519 AAAA... me"] },
    });
    expect(baked).not.toContain("Read-Host 'GitHub username");
    expect(baked).toContain("SSH keys are baked in"); // the no-prompt note
  });

  it("strips the recommended set by default + ASUS GlideX, guards the essentials", () => {
    expect(script).toContain("McAfee");
    expect(script).toContain("*Glidex*"); // the real factory-image catch
    expect(script).not.toContain("Microsoft.YourPhone"); // Phone Link not recommended → kept
    // keep-guard protects Armoury Crate / MyASUS / Dolby AND Xbox (gaming handheld)
    expect(script).toContain("Armoury Crate");
    expect(script).toContain("MyASUS");
    expect(script).toContain("Dolby");
    expect(script).toContain("Xbox");
  });

  it("strips only the opted-in removals when the config selects them", () => {
    const picked = generateStripScript({
      schema: 2,
      device: "rog-ally",
      settings: { sleep_mode: "hibernate", strip_removals: ["glidex", "phone-link"] },
    });
    expect(picked).toContain("*Glidex*"); // opted in
    expect(picked).toContain("Microsoft.YourPhone"); // opted in this time
    expect(picked).not.toContain("MSTeams"); // not selected → kept
  });
});

describe("generateStripScript device name", () => {
  const named = generateStripScript({
    ...config,
    settings: { ...config.settings, computer_name: "VixenX" },
  });

  it("renames the PC to the profile's device name and records it for Verify", () => {
    // A cloud-restored Ally came out named after another device; the strip kit
    // never applied the profile's name.
    expect(named).toContain("$bootName = 'VixenX'");
    expect(named).toContain("Rename-Computer -NewName $bootName -Force -ErrorAction Stop");
    expect(named).toContain('"hostname":"VixenX"');
  });

  it("says to restart, in the window that stays open", () => {
    expect(named).toContain('Set-Content "$Root\\restart-needed.txt"');
    const bat = generateStripLauncher();
    expect(bat).toContain('del "%SystemDrive%\\bootible\\restart-needed.txt"');
    const check = bat.indexOf('if exist "%SystemDrive%\\bootible\\restart-needed.txt"');
    expect(check).toBeGreaterThan(bat.indexOf(":bootible_ready"));
    expect(bat.slice(check)).toMatch(/RESTART the device[\s\S]*pause/);
  });

  it("leaves the name alone when the profile has none", () => {
    expect(generateStripScript(config)).not.toContain("Rename-Computer");
  });
});

function powershell(): string | null {
  try {
    execFileSync("powershell", ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" });
    return "powershell";
  } catch {
    return null;
  }
}
const PS = powershell();

describe.skipIf(!PS)("generateStripScript device name (PowerShell)", () => {
  const named = generateStripScript({
    ...config,
    settings: { ...config.settings, computer_name: "VixenX" },
  });
  const run = (body: string): string => {
    const f = join(mkdtempSync(join(tmpdir(), "bootible-strip-")), "x.ps1");
    writeFileSync(f, body, "ascii");
    return spawnSync(PS as string, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", f], {
      encoding: "utf8",
    }).stdout.trim();
  };

  it("parses in Windows PowerShell", () => {
    const f = join(mkdtempSync(join(tmpdir(), "bootible-strip-")), "s.ps1");
    // The kit writes it with a BOM; without one Windows PowerShell reads it as ANSI.
    writeFileSync(f, `﻿${named}`, "utf8");
    const r = spawnSync(
      PS as string,
      [
        "-NoProfile",
        "-Command",
        `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${f}', [ref]$null, [ref]$e); $e | ForEach-Object { $_.Message }`,
      ],
      { encoding: "utf8" },
    );
    expect(r.stdout.trim()).toBe("");
  });

  it("uninstalls MSI apps registered with /I (install/repair) using /x", () => {
    // GlideX registers "MsiExec.exe /I{code}"; adding /quiet to that repaired it
    // silently on a real Ally instead of removing it.
    const start = named.indexOf("function BootUninstallCmd");
    const fn = named.slice(start, named.indexOf("\n}\n", start) + 2);
    const out = run(
      [
        fn,
        "BootUninstallCmd '' 'MsiExec.exe /I{A06BDD76-D95C-4AC7-A0DA-73971F366D9B}'",
        "BootUninstallCmd '' 'MsiExec.exe /X{A06BDD76-D95C-4AC7-A0DA-73971F366D9B}'",
        "BootUninstallCmd 'C:\\x\\unins000.exe /SILENT' 'C:\\x\\unins000.exe'",
        "BootUninstallCmd '' '\"C:\\x\\uninstall.exe\"'",
        "BootUninstallCmd '' 'msiexec /uninstall something'",
      ].join("\n"),
    );
    expect(out.split(/\r?\n/)).toEqual([
      "msiexec.exe /x {A06BDD76-D95C-4AC7-A0DA-73971F366D9B} /quiet /norestart",
      "msiexec.exe /x {A06BDD76-D95C-4AC7-A0DA-73971F366D9B} /quiet /norestart",
      "C:\\x\\unins000.exe /SILENT",
      '"C:\\x\\uninstall.exe"',
      "msiexec /uninstall something /quiet /norestart",
    ]);
  });

  it("renames only when the name differs, and asks for a restart", () => {
    const start = named.indexOf("# Device name from the profile");
    const block = named.slice(start, named.indexOf("\n\n", start));
    // Stand-ins so nothing on this PC is renamed.
    const stubs =
      'function Rename-Computer { param($NewName) "renamed to $NewName" }\nfunction Write-Strip($m) { $m }';
    const other = run(`${stubs}\n$env:COMPUTERNAME = 'VENGEANCEX'\n${block}\n"flag $bootRenamed"`);
    expect(other).toContain("renamed to VixenX");
    expect(other).toContain("device name: VENGEANCEX -> VixenX (after the next restart)");
    expect(other).toContain("flag True");
    const same = run(`${stubs}\n$env:COMPUTERNAME = 'VIXENX'\n${block}\n"flag $bootRenamed"`);
    expect(same).not.toContain("renamed to");
    expect(same).toContain("flag False");
  });
});
