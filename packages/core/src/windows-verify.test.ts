import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { psq, type WindowsBuildManifest } from "./build-manifest";
import { buildConfig } from "./config";
import { buildSettings, resolveModules } from "./provisioning-plan";
import { parseVerifyOutput } from "./verify";
import {
  checkForCommand,
  generateWindowsVerify,
  windowsVerifyArgs,
  windowsVerifyChecks,
} from "./windows-verify";

function manifest(
  req: Parameters<typeof resolveModules>[0],
  extra: Partial<WindowsBuildManifest> = {},
): WindowsBuildManifest {
  return {
    schema: 1,
    os: "windows",
    path: "usb",
    config: buildConfig({
      device: "rog-ally",
      modules: resolveModules(req),
      settings: buildSettings(req),
    }),
    ...extra,
  };
}

const FULL = manifest(
  {
    baseId: "full-rog",
    modules: ["controller", "steam", "steam-bigpicture"],
    sshPublicKeys: ["ssh-ed25519 AAAA me@pc"],
    edition: "pro",
    remoteAccess: { rdp: true },
    staticIp: { iface: "wifi", ip: "10.0.0.5", prefix: 24 },
    selectedApps: ["vlc"],
  },
  {
    hostname: "ALLY",
    account: { mode: "local", username: "gavin" },
    locale: "en-NZ",
    timeZone: "New Zealand Standard Time",
  },
);

describe("checkForCommand", () => {
  it("turns a reg add into a typed registry check", () => {
    const c = checkForCommand("display", [
      "reg",
      "add",
      "HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers",
      "/v",
      "HwSchMode",
      "/t",
      "REG_DWORD",
      "/d",
      "2",
      "/f",
    ]);
    expect(c?.id).toBe("display:HwSchMode");
    expect(c?.body).toBe(
      "RegIs 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers' 'HwSchMode' '2' -Number",
    );
  });

  it("maps sc.exe start types and winget installs", () => {
    expect(
      checkForCommand("optimization", ["sc.exe", "config", "DiagTrack", "start=", "demand"])?.body,
    ).toBe("SvcStart 'DiagTrack' 'Manual'");
    expect(
      checkForCommand("steam", ["winget", "install", "--id", "Valve.Steam", "--silent"])?.id,
    ).toBe("steam:winget:Valve.Steam");
  });

  it("checks powercfg minutes as the seconds Windows stores", () => {
    expect(
      checkForCommand("power", ["powercfg", "/change", "hibernate-timeout-dc", "30"])?.body,
    ).toBe("PowerIdx SUB_SLEEP HIBERNATEIDLE $false 1800");
    expect(
      checkForCommand("power", [
        "powercfg",
        "/setacvalueindex",
        "SCHEME_CURRENT",
        "SUB_BUTTONS",
        "PBUTTONACTION",
        "1",
      ])?.body,
    ).toBe("PowerIdx SUB_BUTTONS PBUTTONACTION $true 1");
  });

  it("returns null for commands it can't check on their own", () => {
    expect(checkForCommand("power", ["powercfg", "/setactive", "SCHEME_CURRENT"])).toBeNull();
    expect(checkForCommand("x", ["powershell", "-Command", "Restart-Service Foo"])).toBeNull();
  });
});

describe("windowsVerifyChecks", () => {
  const ids = windowsVerifyChecks(FULL).map((c) => c.id);

  it("covers the build's install-time choices", () => {
    for (const id of ["status", "hostname", "account", "locale", "timezone", "restore-point"])
      expect(ids).toContain(id);
  });

  it("derives checks from every module the build applied", () => {
    for (const id of [
      "power:hibernate",
      "display:HwSchMode",
      "windows-defaults:AllowTelemetry",
      "windows-defaults:copilot-app",
      "optimization:svc:DiagTrack",
      "controller:winget:Nefarius.HidHide",
      "steam:winget:Valve.Steam",
      "steam-bigpicture:BootibleSteamBigPicture",
      "ssh-key:sshd",
      "ssh-key:firewall",
      "ssh-key:keys",
      "remote-desktop:fDenyTSConnections",
      "remote-desktop:edition",
      "static-ip:address",
      "apps:winget:VideoLAN.VLC",
    ])
      expect(ids).toContain(id);
  });

  it("checks apps installed from a GitHub release, which winget can't see", () => {
    const gh = windowsVerifyChecks(
      manifest({ baseId: "full-rog", modules: [], selectedApps: ["vlc", "greenlight"] }),
    ).find((c) => c.id === "apps:github:greenlight");
    expect(gh?.label).toBe("Greenlight (Xbox / xCloud)");
    expect(gh?.body).toContain("'Greenlight*'");
    expect(gh?.body).toContain("BootibleGithubInstall"); // queued for the next sign-in = skip
    expect(ids).not.toContain("apps:github:greenlight");
  });

  it("looks for a web app's shortcut where the setup puts it", () => {
    const luna = windowsVerifyChecks(
      manifest({ baseId: "full-rog", modules: [], selectedApps: ["luna"] }),
    ).find((c) => c.id === "apps:web:luna");
    expect(luna?.label).toBe("Amazon Luna");
    expect(luna?.body).toContain("Start Menu\\Programs\\Amazon Luna.lnk");
  });

  it("skips the after-setup restore point while a restart is due to make it", () => {
    const rp = windowsVerifyChecks(FULL).find((c) => c.id === "restore-point");
    expect(rp?.body).toContain("Get-ScheduledTask -TaskName 'BootibleRestorePoint'");
    expect(rp?.body).toContain(
      "SKIP: the after-setup restore point will be made after the next restart",
    );
  });

  it("has no duplicate ids", () => {
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("checks strip removals only for the strip kit, defaulting to the recommended set", () => {
    const strip = windowsVerifyChecks({ ...FULL, path: "strip" }).map((c) => c.id);
    expect(strip).toContain("removed:mcafee");
    expect(strip).not.toContain("removed:phone-link");
    expect(ids).not.toContain("removed:mcafee");
  });

  it("checks only the modules the provisioner ran when the config names none", () => {
    const bare = (path: WindowsBuildManifest["path"]) =>
      windowsVerifyChecks({
        schema: 1,
        os: "windows",
        path,
        config: { schema: 2, device: "rog-ally", settings: {} },
      }).map((c) => c.id);
    // The strip kit falls back to the universal floor…
    expect(bare("strip")).toContain("windows-defaults:AllowTelemetry");
    expect(bare("strip")).not.toContain("steam:winget:Valve.Steam");
    // …while the bootstrap treats "no list" as every module.
    expect(bare("usb")).toContain("steam:winget:Valve.Steam");
  });

  it("looks a Store app up under msstore, where winget lists it", () => {
    const store = checkForCommand("apps", [
      "winget",
      "install",
      "--id",
      "XP9CDQW6ML4NQN",
      "--source",
      "msstore",
      "--silent",
    ]);
    expect(store?.body).toBe("WingetHas 'XP9CDQW6ML4NQN' 'msstore'");
    const plain = checkForCommand("apps", ["winget", "install", "--id", "VideoLAN.VLC"]);
    expect(plain?.body).toBe("WingetHas 'VideoLAN.VLC'");
  });

  it("runs the real winget binary before the WindowsApps alias, which SSH can't run", () => {
    const script = generateWindowsVerify(FULL);
    const real = script.indexOf("Microsoft.DesktopAppInstaller_*_x64__8wekyb3d8bbwe\\winget.exe");
    expect(real).toBeGreaterThan(-1);
    expect(real).toBeLessThan(script.indexOf("Microsoft\\WindowsApps\\winget.exe"));
  });

  it("keeps hostile values as data", () => {
    const evil = manifest({ modules: [], sshPublicKeys: ["x'; Remove-Item C:\\ -Recurse; '"] });
    const body = windowsVerifyChecks(evil).find((c) => c.id === "ssh-key:keys")?.body ?? "";
    expect(body).toContain("'x''; Remove-Item C:\\ -Recurse; '''");
  });

  it("emits a pure-ASCII script, even for non-ASCII and curly-quote values", () => {
    const script = generateWindowsVerify({
      ...FULL,
      path: "strip",
      hostname: "Gavin\u2019s Ally \u2014 caf\u00e9",
    });
    expect(/^[\t\n\r -~]*$/.test(script)).toBe(true);
    expect(psq("it\u2019s $x")).toBe('"it$([char]0x2019)s `$x"');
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

describe.skipIf(!PS)("generateWindowsVerify (PowerShell)", () => {
  it("parses with no syntax errors", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-wverify-"));
    const f = join(dir, "verify.ps1");
    writeFileSync(f, generateWindowsVerify({ ...FULL, path: "strip" }), "utf8");
    const r = spawnSync(
      PS as string,
      [
        "-NoProfile",
        "-Command",
        `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${f}', [ref]$null, [ref]$e); $e | ForEach-Object { $_.Message }; exit $e.Count`,
      ],
      { encoding: "utf8" },
    );
    expect(r.stdout.trim()).toBe("");
    expect(r.status).toBe(0);
  });

  it("skips app checks, with the reason, when winget can't be started", () => {
    // Right after a sign-in Windows swaps in an App Installer update, and for a
    // minute winget.exe won't start ("Access is denied"). That isn't an app
    // missing, so it mustn't show as dozens of failures.
    const f = join(mkdtempSync(join(tmpdir(), "bootible-wverify-")), "verify.ps1");
    writeFileSync(
      f,
      [
        generateWindowsVerify(manifest({ modules: [] })),
        "function WingetCandidates { 'C:\\bootible-no-such-dir\\winget.exe' }",
        "$script:WingetRetryWait = 0",
        "Run 'a' 'A' { WingetHas 'Foo.Bar' }",
        "Run 'b' 'B' { WingetHas 'XP0000' 'msstore' }",
      ].join("\n"),
      "ascii",
    );
    const r = spawnSync(PS as string, windowsVerifyArgs(f), { encoding: "utf8", timeout: 120000 });
    const got = parseVerifyOutput(r.stdout).filter((c) => c.id === "a" || c.id === "b");
    expect(got.map((c) => c.status)).toEqual(["skip", "skip"]);
    expect(got[0]?.detail).toMatch(/^couldn't run winget to list installed apps \(.+\)/);
  }, 150000);

  it("runs and reports one result per check (on this PC, most will fail — that's fine)", () => {
    const m = manifest({ modules: [] }, { hostname: "NOT-THIS-PC" });
    const f = join(mkdtempSync(join(tmpdir(), "bootible-wverify-")), "verify.ps1");
    writeFileSync(f, generateWindowsVerify(m), "ascii");
    const r = spawnSync(PS as string, windowsVerifyArgs(f), { encoding: "utf8", timeout: 120000 });
    const checks = parseVerifyOutput(r.stdout);
    expect(r.stderr).toBe("");
    expect(checks.map((c) => c.id)).toEqual(windowsVerifyChecks(m).map((c) => c.id));
    expect(checks.find((c) => c.id === "hostname")?.detail).toMatch(/^computer name is /);
  }, 150000);
});

describe.skipIf(!PS)("Verify computer name pending a restart", () => {
  it("skips, rather than fails, when the PC was renamed and not yet restarted", () => {
    // This PC's own pending name stands in for the profile's; the live name is
    // overridden so the two differ, as on a strip-kit device before its restart.
    const pending = execFileSync(
      PS as string,
      [
        "-NoProfile",
        "-Command",
        "(Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\ComputerName\\ComputerName').ComputerName",
      ],
      { encoding: "utf8" },
    ).trim();
    const check = windowsVerifyChecks(manifest({ modules: [] }, { hostname: pending })).find(
      (c) => c.id === "hostname",
    );
    const f = join(mkdtempSync(join(tmpdir(), "bootible-wverify-")), "name.ps1");
    writeFileSync(f, `$env:COMPUTERNAME = 'SOMETHING-ELSE'\n& { ${check?.body} }`, "ascii");
    const r = spawnSync(PS as string, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", f], {
      encoding: "utf8",
    });
    expect(r.stdout.trim()).toBe(
      `SKIP: renamed to ${pending}; takes effect after the next restart`,
    );
  });
});

describe.skipIf(!PS)(
  "Verify of an app from a GitHub release whose installer stopped part way",
  () => {
    // Seen on a GitHub Windows runner, 14 December 2026: Apollo's installer exited
    // 0xC0000374 after writing its Add/Remove Programs entry and before making its
    // service. The setup queued it for the next sign-in, and Verify called it installed.
    const body = (slug: string) =>
      windowsVerifyChecks(manifest({ modules: [], selectedApps: [slug] })).find(
        (c) => c.id === `apps:github:${slug}`,
      )?.body ?? "";
    const run = (queued: string[]) => {
      const dir = mkdtempSync(join(tmpdir(), "bootible-wverify-"));
      const queue = join(dir, "github-installs.ps1");
      writeFileSync(
        queue,
        queued
          .map((id) => `try { & "${dir}\\${id}-setup.exe" /S | Out-Null } catch { }`)
          .join("\n"),
        "ascii",
      );
      const f = join(dir, "check.ps1");
      writeFileSync(
        f,
        [
          // Stand-ins for the registry: the app's entry is there, and the queue is set.
          "function Get-ItemProperty {",
          "  if (\"$args\" -like '*RunOnce*') { return [pscustomobject]@{ BootibleGithubInstall = " +
            psq(`powershell -NoProfile -ExecutionPolicy Bypass -File "${queue}"`) +
            " } }",
          "  return [pscustomobject]@{ DisplayName = 'Apollo' }",
          "}",
          `& { ${body("apollo")} }`,
        ].join("\n"),
        "ascii",
      );
      return spawnSync(PS as string, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", f], {
        encoding: "utf8",
      }).stdout.trim();
    };

    it("skips it as queued for the next sign-in, though its entry is there", () => {
      expect(run(["apollo"])).toBe(
        "SKIP: its installer stopped part way; it runs again at the next sign-in",
      );
    });

    it("passes it when the queue holds only other apps", () => {
      expect(run(["greenlight"])).toBe("True");
    });
  },
);

describe("what a real Ally showed on 11 December 2026", () => {
  const script = generateWindowsVerify(
    manifest({ modules: [], selectedApps: ["chrome", "razersynapse", "vlc"] }, { path: "strip" }),
  );

  it("takes Chrome as installed under either of its winget ids", () => {
    expect(script).toContain("WingetHas 'Google.Chrome.EXE' 'winget' @('Google.Chrome')");
    expect(script).toContain("foreach ($one in @($id) + @($also))");
  });

  it("says where to finish an app whose own installer opens", () => {
    expect(script).toMatch(
      /\$r = WingetHas 'RazerInc\.RazerInstaller\.Synapse4'\s+if \(\$r -is \[string\] -and \$r -notlike 'SKIP:\*'\) \{ return "\$r\. Its own installer opens on the device: finish it there" \}/,
    );
    expect(script).toContain("WingetHas 'VideoLAN.VLC'\n");
  });

  it("finds the restore point a script made on bootible.dev takes", () => {
    expect(script).toContain("-and $d -notcontains 'Before bootible setup'");
  });
});
