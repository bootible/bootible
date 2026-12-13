import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getSelectedAppCommands, getSelectedMakerDownloads } from "./apps";
import { buildConfig } from "./bootible-config";
import type { WindowsBuildManifest } from "./build-manifest";
import { catalogApp, windowsCatalog } from "./catalog";
import { generateMakerDownloadInstall } from "./maker-download";
import { generateStripScript } from "./strip";
import { windowsVerifyChecks } from "./windows-verify";

// What each maker's page said on 11 December 2026, cut down to the lines that matter.
const PAGES = {
  esde: {
    text: `"stable": { "version": "3.5.0", "packages": [
      { "name": "WindowsPortable", "url": "https://packages.es-de.org/release/3.5.0/ES-DE_3.5.0-x64_Portable.zip" },
      { "name": "WindowsInstaller", "url": "https://packages.es-de.org/release/3.5.0/ES-DE_3.5.0-x64.exe" } ] },
     "prerelease": { "packages": [ { "name": "WindowsInstaller", "url": "https://packages.es-de.org/prerelease/3.6.0/ES-DE_3.6.0-alpha-x64.exe" } ] }`,
    want: "https://packages.es-de.org/release/3.5.0/ES-DE_3.5.0-x64.exe",
  },
  dolphin: {
    text: `{"shortrev": "2609b", "artifacts": [{"system": "Windows arm64", "url": "https://dl.dolphin-emu.org/releases/2609b/dolphin-2609b-arm64.7z"}, {"system": "Android", "url": "https://dl.dolphin-emu.org/releases/2609b/dolphin-2609b.apk"}, {"system": "Windows x64", "url": "https://dl.dolphin-emu.org/releases/2609b/dolphin-2609b-x64.7z"}]}`,
    want: "https://dl.dolphin-emu.org/releases/2609b/dolphin-2609b-x64.7z",
  },
  "8bitdo": {
    text: `<a href="https://support.8bitdo.com/bd-uploads/files/ultimate_soft/8BitDo_Ultimate_Software_V2_Mac_V1.40.dmg">Mac</a>
      <a href='https://support.8bitdo.com/bd-uploads/files/ultimate_soft/8BitDo_Ultimate_Software_V2_Windows_V1.40.zip'>Windows</a>`,
    want: "https://support.8bitdo.com/bd-uploads/files/ultimate_soft/8BitDo_Ultimate_Software_V2_Windows_V1.40.zip",
  },
} as const;
type Three = keyof typeof PAGES;
const THREE: Three[] = ["esde", "dolphin", "8bitdo"];

describe("apps that install from their maker's own site", () => {
  it("are the three winget could not install on a real Ally", () => {
    for (const id of THREE) {
      const app = catalogApp(id);
      expect(app?.makerDownload, id).toBeTruthy();
      expect(app?.winget, id).toBeUndefined();
      expect(windowsCatalog().some((a) => a.id === id)).toBe(true);
    }
    expect(getSelectedAppCommands(THREE)).toEqual([]);
    expect(getSelectedMakerDownloads([...THREE, "vlc"]).map((a) => a.id)).toEqual(THREE);
  });

  it.each(THREE)("%s: finds the Windows download on the maker's page", (id) => {
    const made = catalogApp(id)?.makerDownload;
    expect(new RegExp(made?.link ?? "x^").exec(PAGES[id].text)?.[0]).toBe(PAGES[id].want);
  });

  it.each(THREE)("%s: fetches from the maker's own host only", (id) => {
    const made = catalogApp(id)?.makerDownload;
    const host = new URL(PAGES[id].want).host;
    expect(made?.link.startsWith(`https://${host.replace(/\./g, "\\.")}/`)).toBe(true);
    expect(made?.page.startsWith("https://")).toBe(true);
  });

  it("names a folder a shortcut can be called by", () => {
    for (const id of THREE) {
      const made = catalogApp(id)?.makerDownload;
      if (made?.kind === "archive") expect(made.folder).not.toMatch(/[\\/:*?"<>|]/);
    }
  });
});

describe("generateMakerDownloadInstall", () => {
  const block = generateMakerDownloadInstall(getSelectedMakerDownloads(THREE), "Write-Strip");

  it("writes nothing when no such app was chosen", () => {
    expect(generateMakerDownloadInstall([])).toBe("");
  });

  it("leaves an app that is already there", () => {
    expect(block).toContain(
      `if ($mdThere) { Write-Strip "$($m.name) is already installed; left as it is"; continue }`,
    );
    expect(block).toContain("$mdThere = Test-Path (Join-Path $mdHome $m.exe)");
    expect(block).toContain("Where-Object { $_.DisplayName -like $m.display }");
  });

  it("does not call itself a browser: ES-DE's site answers one with a challenge page", () => {
    expect(block.match(/-UserAgent 'bootible'/g)?.length).toBe(2);
  });

  it("says so, by name, when an app did not install", () => {
    expect(block).toContain(`"  $($m.name) did not install: its page names no download"`);
    expect(block).toContain(`"  $($m.name) did not install: its installer gave $mdCode"`);
    expect(block).toContain(`catch { Write-Strip "  $($m.name) did not install: $_" }`);
  });

  it("puts an unpacked app where it can update itself, with a Start menu shortcut", () => {
    expect(block).toContain("$mdHome = Join-Path $env:LOCALAPPDATA ('Programs\\' + $m.folder)");
    expect(block).toContain("($m.folder + '.lnk')");
  });

  it("unpacks into the folders of the person signed in, not of the administrator who approved", () => {
    // The person owns the desktop in this session; a different administrator
    // approving the permission prompt runs the script, in that same session.
    expect(block).toContain(
      `Get-CimInstance Win32_Process -Filter "Name='explorer.exe' AND SessionId=$mdSession"`,
    );
    expect(block).toContain(
      "if ($mdSid -and $mdSid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) {",
    );
    expect(block).toContain("$env:LOCALAPPDATA = Join-Path $mdProfile 'AppData\\Local'");
    expect(block).toContain("$env:APPDATA = Join-Path $mdProfile 'AppData\\Roaming'");
    // And the script's own folders come back for whatever runs after these installs.
    expect(block).toMatch(
      /} finally \{\n {2}\$env:LOCALAPPDATA = \$mdOwnLocal\n {2}\$env:APPDATA = \$mdOwnRoaming\n}$/,
    );
  });

  const powershell = spawnSync("powershell", ["-NoProfile", "-Command", "exit 0"]).status === 0;
  it.skipIf(!powershell)("is PowerShell that parses", () => {
    const file = join(mkdtempSync(join(tmpdir(), "bootible-md-")), "block.ps1");
    writeFileSync(file, `\uFEFF${block}`);
    const r = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `$e = $null; [void][Management.Automation.Language.Parser]::ParseFile('${file}', [ref]$null, [ref]$e); $e.Count`,
      ],
      { encoding: "utf8" },
    );
    expect(r.stdout.trim()).toBe("0");
  });
});

describe("the setup script and Verify", () => {
  const config = buildConfig({
    device: "rog-ally",
    modules: ["apps"],
    settings: { build_id: "fixture", selected_apps: [...THREE, "vlc"] },
  });

  it("the script installs them, and only when chosen", () => {
    const made = { deviceName: "ROG Ally", detect: undefined, madeOn: "11 December 2026" };
    expect(generateStripScript(config, made)).toContain("$mdApps = @(");
    const without = buildConfig({
      device: "rog-ally",
      modules: ["apps"],
      settings: { build_id: "fixture", selected_apps: ["vlc"] },
    });
    expect(generateStripScript(without, made)).not.toContain("$mdApps");
  });

  it("Verify looks for each where it was put", () => {
    const manifest: WindowsBuildManifest = { schema: 1, os: "windows", path: "strip", config };
    const checks = windowsVerifyChecks(manifest);
    const body = (id: string) => checks.find((c) => c.id === id)?.body ?? "";
    expect(body("apps:download:esde")).toContain("$_.DisplayName -like 'ES-DE*'");
    expect(body("apps:download:dolphin")).toContain(
      "Join-Path (Join-Path $env:LOCALAPPDATA 'Programs\\Dolphin') 'Dolphin.exe'",
    );
    expect(body("apps:download:8bitdo")).toContain("'8BitDo Ultimate Software V2.exe'");
    expect(checks.some((c) => c.id.includes("winget:ES-DE"))).toBe(false);
  });
});
