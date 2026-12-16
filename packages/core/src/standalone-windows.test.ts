import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type BootibleConfig, buildConfig } from "./bootible-config";
import { describeWindowsPlan, planLines } from "./plan-description";
import {
  NOTHING_CHANGED,
  NOTHING_YET,
  PRESS_A,
  PRESS_ANY_OR_BUTTON,
  PRESS_Y,
  type StandaloneOptions,
} from "./standalone";
import { generateStripScript, STANDALONE_ASK, STANDALONE_LOG } from "./strip";

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

const bare: BootibleConfig = { schema: 2, device: "rog-ally" };

const full: BootibleConfig = buildConfig({
  device: "rog-ally",
  modules: ["power", "display", "steam", "apps", "ssh-key", "remote-desktop", "sunshine"],
  settings: {
    build_id: "fixture",
    computer_name: "VENGEANCE",
    selected_apps: ["discord", "firefox", "spotify"],
    default_browser: "firefox",
    strip_removals: ["clipchamp", "solitaire"],
    ssh_public_keys: ["ssh-ed25519 AAAA one"],
  },
});

const ally: StandaloneOptions = {
  deviceName: "ROG Ally",
  detect: { manufacturer: "ASUSTeK", models: ["RC71L", "RC72LA", "ROG Ally"] },
  madeOn: "5 December 2026",
};

/** The part that runs before anything is confirmed: from the top to the elevation. */
function beforeYes(script: string): string {
  const end = script.indexOf("-Verb RunAs");
  expect(end).toBeGreaterThan(0);
  return script.slice(0, end);
}

describe("generateStripScript without the standalone option", () => {
  it("is unchanged by the standalone work", () => {
    // On 12 December 2026 the port the device announces on moved from 50474 to
    // 24474, on purpose: the first was inside the range Windows hands out.
    // And on 16 December 2026 the messages say "your computer", not "your PC".
    // And on 17 December 2026 the game settings are written again at the end.
    expect(sha(generateStripScript(bare))).toBe(
      "7ddb3253564585af5f74181d0b7daa73bbe8a0b3c8b1fcac4669985c4ce9dc5e",
    );
    // Changed once on purpose, 7 December 2026: the kit's script also sets the
    // addresses Sunshine's web page is allowed from. `full` chooses Sunshine.
    // And on purpose again, 10 December 2026: the installs left for the
    // non-elevated run say per app how they went, in a log with one encoding.
    // And on 12 December 2026, with the port above. And on 14 December 2026: the
    // line for apps left for the person's session no longer names runstrip.bat.
    expect(sha(generateStripScript(full))).toBe(
      "ac9f9c9c4ec381f9763defd96bf0569c9c77fa5490c324007ae6e4b9ad16dea6",
    );
  });
});

describe("generateStripScript, standalone", () => {
  const script = generateStripScript(full, ally);

  it("previews exactly the plan, then asks once", () => {
    const head = beforeYes(script);
    const lines = planLines(describeWindowsPlan(full));
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) expect(head, line).toContain(`'${line.replace(/'/g, "''")}'`);
    expect(head).toContain(NOTHING_YET);
    expect(head).toContain(PRESS_Y);
    expect(head).toContain("Made on bootible.dev, 5 December 2026");
    expect(script).toContain(NOTHING_CHANGED);
  });

  // Seen on the first real run, on an Ally already in use (6 December 2026).
  it("names its restore point for a device in use, not a factory one", () => {
    expect(script).toContain("-Description ''Before bootible setup''");
    expect(script).not.toContain("Factory ROG");
  });

  it("logs how each app install ended, so a failure does not read as a success", () => {
    expect(script).toContain('Write-Strip "  installed"');
    expect(script).toContain('Write-Strip "  already installed"');
  });

  // Seen on a real Ally: turning Recall off sat silent for 2 min 40 s.
  it("says so before the step that can sit silent for minutes", () => {
    const defaults = buildConfig({ device: "rog-ally", modules: ["windows-defaults"] });
    const made = generateStripScript(defaults, ally);
    const note = "Write-Strip 'Turning Recall off. This can take a few minutes...'";
    expect(made).toContain(note);
    expect(made.indexOf(note)).toBeLessThan(made.indexOf("try { Disable-WindowsOptionalFeature"));
    expect(generateStripScript(defaults)).toContain("try { Disable-WindowsOptionalFeature");
    expect(generateStripScript(defaults)).not.toContain("Turning Recall off");
  });

  // Seen on a real Ally: pairing from a PC was refused with "CSRF Protection
  // Error", because Sunshine takes changes only from a page opened as localhost.
  it("lets Sunshine's web page be used by the device's name and addresses", () => {
    for (const script of [generateStripScript(full, ally), generateStripScript(full)]) {
      expect(script).toContain("@($env:COMPUTERNAME, 'VENGEANCE')");
      expect(script).toContain("'csrf_allowed_origins = ' + ($bootSunOrigins -join ',')");
      expect(script).toContain("Get-NetIPAddress -AddressFamily IPv4");
      expect(script.indexOf("csrf_allowed_origins")).toBeGreaterThan(
        script.indexOf("'LizardByte.Sunshine'"),
      );
    }
    const fixedAddress = buildConfig({
      device: "rog-ally",
      modules: ["sunshine"],
      settings: { static_ip: { ip: "192.168.1.50", prefix: 24 } },
    });
    expect(generateStripScript(fixedAddress, ally)).toContain(
      "@($env:COMPUTERNAME, '192.168.1.50')",
    );
    expect(generateStripScript(bare, ally)).not.toContain("csrf_allowed_origins");
    expect(generateStripScript(bare)).not.toContain("csrf_allowed_origins");
  });

  // Seen on the fourth real run: Sunshine was already installed, and the log
  // said "exit code -1978335189" as if the install had failed.
  it("says already installed, not an exit code, for an app that is there", () => {
    const streaming = buildConfig({ device: "rog-ally", modules: ["sunshine"] });
    const said = '{ Write-Strip "  already installed" }';
    expect(generateStripScript(streaming, ally)).toContain(said);
    expect(generateStripScript(streaming)).not.toContain(said);
  });

  // Seen on the second real run: nearly five silent minutes updating App
  // Installer on a device whose Store source already worked.
  it("asks the Store source for a chosen app before it updates App Installer", () => {
    const store = buildConfig({
      device: "rog-ally",
      modules: ["apps"],
      settings: { selected_apps: ["applemusic"] },
    });
    expect(generateStripScript(store, ally)).toContain(
      "winget show --id '9PFHDD62MXS1' --source msstore",
    );
    expect(generateStripScript(store)).not.toContain("winget show");
    expect(generateStripScript(store)).toContain("aka.ms/getwinget");
  });

  it.skipIf(process.platform !== "win32")(
    "writes a log any editor reads, and carries an older run's log over",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "bootible-log-"));
      const log = join(dir, "strip.log");
      // An earlier run wrote UTF-16, which is what Tee-Object does in Windows PowerShell 5.1.
      writeFileSync(log, `﻿[then] an older run\r\n`, "utf16le");
      const run = join(dir, "run.ps1");
      writeFileSync(run, `﻿$Log = '${log}'\n${STANDALONE_LOG}\nWrite-Strip 'café ready'\n`, "utf8");
      const out = execFileSync(
        "powershell",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", run],
        { encoding: "utf8" },
      );
      expect(out).toContain("ready");
      const bytes = readFileSync(log);
      expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      const text = bytes.toString("utf8");
      expect(text).toContain("[then] an older run");
      expect(text).toContain("] café ready");
      expect(text).not.toContain("\u0000");
      rmSync(dir, { recursive: true, force: true });
    },
    60_000,
  );

  it("changes nothing before the Y", () => {
    const head = beforeYes(script);
    for (const writer of [
      "New-Item",
      "Tee-Object",
      "Set-Content",
      "Add-Content",
      "Checkpoint-Computer",
      "winget",
      "reg add",
      "Rename-Computer",
      "Remove-AppxPackage",
    ]) {
      expect(head, writer).not.toContain(writer);
    }
  });

  it("stops with Nothing was changed when the key is not Y or the prompt is declined", () => {
    const head = beforeYes(script);
    // What counts as a yes is run for real in "answering with the controller" below.
    expect(head).toMatch(
      /-not \(Read-BootibleAnswer -Pad \$bootPad\)\) \{[^}]*Nothing was changed\./,
    );
    const afterElevation = script.slice(script.indexOf("-Verb RunAs"));
    const declined = afterElevation.indexOf(NOTHING_CHANGED);
    const userInstalls = afterElevation.indexOf("user-installs.ps1");
    expect(declined).toBeGreaterThan(0);
    expect(declined).toBeLessThan(userInstalls);
    expect(afterElevation.slice(declined, userInstalls)).toContain("exit 0");
  });

  it("asks nothing else on the device and sends nothing out", () => {
    expect(script).not.toContain("Read-Host 'GitHub username");
    expect(script).not.toContain("beacon");
    expect(script).not.toContain("send them back");
    expect(script).not.toContain("wallpapers");
    expect(script).not.toContain("bootible.bat");
  });

  it("checks the hardware against the registry and stops on anything else", () => {
    const head = beforeYes(script);
    expect(head).toContain("'*ASUSTeK*'");
    expect(head).toContain("'rc71l', 'rc72la', 'rogally'");
    expect(head).toContain("This script was made for a ROG Ally. This does not look like one.");
    expect(head).toMatch(/does not look like one\.'[\s\S]{0,200}exit 1/);
    expect(head.indexOf("does not look like one")).toBeLessThan(head.indexOf(PRESS_Y));
  });

  it("skips the hardware check when the registry has nothing to check against", () => {
    const s = generateStripScript(full, { ...ally, detect: undefined });
    expect(s).not.toContain("does not look like one");
    expect(s).toContain(PRESS_Y);
  });

  it("keeps a hostile device name literal", () => {
    const name = "Kieran's $HOME `Ally`";
    const hostile = buildConfig({
      device: "rog-ally",
      modules: ["power"],
      settings: { computer_name: name },
    });
    const s = generateStripScript(hostile, { ...ally, deviceName: name });
    expect(s).toContain("'  Change     Device name: Kieran''s $HOME `Ally`'");
    expect(s).toContain("$bootName = 'Kieran''s $HOME `Ally`'");
    expect(s).toContain("'This script was made for a Kieran''s $HOME `Ally`.");
  });

  it("decides Remote Desktop on the device, by edition", () => {
    expect(script).toMatch(/EditionID[\s\S]*Core\*[\s\S]*fDenyTSConnections/);
    expect(script).toContain("Remote Desktop skipped: this is Windows Home");
  });

  it("uses the GitHub user from the page, and adds to pasted keys", () => {
    const s = generateStripScript(
      buildConfig({
        device: "rog-ally",
        modules: ["ssh-key"],
        settings: { ssh_public_keys: ["ssh-ed25519 AAAA one"], ssh_github_user: "octocat" },
      }),
      ally,
    );
    expect(s).toContain("$ghUser = 'octocat'");
    expect(s).toMatch(/Get-Content \$akf[\s\S]*Select-Object -Unique/);
  });

  it("drops a GitHub user that is not a GitHub user name", () => {
    const s = generateStripScript(
      buildConfig({
        device: "rog-ally",
        modules: ["ssh-key"],
        settings: { ssh_github_user: "x'; calc; '" },
      }),
      ally,
    );
    expect(s).toContain("$ghUser = ''");
    expect(s).not.toContain("$ghUser = 'x");
  });

  it("asks for the Sunshine password on the device when the page did not take one", () => {
    const s = generateStripScript(
      buildConfig({
        device: "rog-ally",
        modules: ["sunshine", "sunshine-creds"],
        settings: { sunshine_user: "gavin", sunshine_prompt_pass: true },
      }),
      ally,
    );
    expect(s).toContain("Read-Host 'Choose a Sunshine password' -AsSecureString");
    expect(s).toMatch(/--creds 'gavin' \$bootSunPass/);
    expect(beforeYes(s)).not.toContain("Sunshine password");
    expect(s).not.toContain("Remove-Item -LiteralPath $bootSelf");
  });

  it("removes itself afterwards when it carries a password", () => {
    const s = generateStripScript(
      buildConfig({
        device: "rog-ally",
        modules: ["sunshine", "sunshine-creds"],
        settings: { sunshine_user: "gavin", sunshine_pass: "hunter2hunter2" },
      }),
      ally,
    );
    expect(s).toContain("Remove-Item -LiteralPath $bootSelf");
    expect(beforeYes(s)).not.toContain("hunter2hunter2");
  });

  it("removes only what was chosen", () => {
    const none = generateStripScript(buildConfig({ device: "rog-ally", modules: ["power"] }), ally);
    expect(none).toContain("$stripAppx = @()");
    expect(none).toContain("$stripWin32 = @()");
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

// Skipped where Windows PowerShell is absent: there is nothing to parse with.
describe.skipIf(!PS)("generateStripScript, standalone (parsed by PowerShell)", () => {
  it("has no syntax errors", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-standalone-"));
    for (const [name, config] of [
      ["full", full],
      ["bare", buildConfig({ device: "rog-ally", modules: ["power"] })],
      [
        "hostile",
        buildConfig({
          device: "rog-ally",
          modules: ["power", "sunshine", "sunshine-creds", "remote-desktop"],
          settings: {
            computer_name: "Kieran's $HOME `Ally`",
            sunshine_user: 'it\'s "me" $x',
            sunshine_prompt_pass: true,
          },
        }),
      ],
    ] as const) {
      const file = join(dir, `${name}.ps1`);
      writeFileSync(file, `﻿${generateStripScript(config, ally)}`);
      const out = execFileSync(
        PS as string,
        [
          "-NoProfile",
          "-Command",
          "$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:BOOTIBLE_PARSE, [ref]$null, [ref]$e); $e | ForEach-Object { $_.ToString() }; exit $e.Count",
        ],
        { encoding: "utf8", env: { ...process.env, BOOTIBLE_PARSE: file } },
      );
      expect(out.trim(), name).toBe("");
    }
  }, 60_000);
});

// The question is answered with the controller as well as the keyboard, since a
// handheld has no keyboard to hand. Run for real, with the controller, the
// keyboard and the window in front replaced by scripted stand-ins.
describe.skipIf(!PS)("answering with the controller (run by PowerShell)", () => {
  const A = 0x1000;
  const B = 0x2000;
  const UP = 0x0001;
  // Each case: what each look at the controller and the keyboard finds, in turn,
  // and whether the script's window was in front at that look.
  const cases: Array<{
    name: string;
    pads: number[];
    keys?: (string | null)[];
    front?: boolean[];
    any?: boolean;
    want: boolean;
  }> = [
    { name: "A is yes", pads: [0, A], want: true },
    { name: "B is no", pads: [0, B], want: false },
    { name: "a button already held is not an answer", pads: [A, A, 0, B], want: false },
    { name: "other buttons are not answers", pads: [0, UP, 0, A], want: true },
    {
      name: "a button pressed while another window is in front is not an answer",
      pads: [0, A, 0, B],
      front: [true, false, true, true],
      want: false,
    },
    { name: "Y is yes", pads: [0, 0], keys: [null, "y"], want: true },
    { name: "N is no", pads: [0, 0], keys: [null, "n"], want: false },
    {
      // A handheld's control software can turn a button into Enter.
      name: "Enter and other keys are not answers",
      pads: [0, 0, 0, 0],
      keys: [null, "`r", "x", "y"],
      want: true,
    },
    { name: "to close, B will do", pads: [0, B], any: true, want: true },
    { name: "to close, any key will do", pads: [0, 0], keys: [null, "x"], any: true, want: true },
  ];
  const psValue = (v: number | boolean | string | null): string => {
    if (v === null) return "$null";
    if (typeof v === "string") return `"${v}"`;
    if (typeof v === "boolean") return `$${v}`;
    return String(v);
  };
  const list = (values: Array<number | boolean | string | null>): string =>
    `@(${values.map(psValue).join(", ")})`;
  const runScript = (lines: string[], input?: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-ask-"));
    const run = join(dir, "run.ps1");
    writeFileSync(run, `﻿${[STANDALONE_ASK, ...lines].join("\n")}`, "utf8");
    try {
      return execFileSync(
        PS as string,
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", run],
        { encoding: "utf8", timeout: 50_000, ...(input === undefined ? {} : { input }) },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("takes A or Y as yes and B or N as no", () => {
    const out = runScript([
      // Past the end of a list, the last look repeats.
      "function At($list, $n) { if ($list.Count -eq 0) { return $null }; return $list[[Math]::Min($n, $list.Count - 1)] }",
      "function Get-BootiblePads { $v = At $script:pads $script:look; $script:look++; return @($v) }",
      "function Get-BootibleKey { $v = At $script:keys $script:keyLook; $script:keyLook++; return $v }",
      "function Test-BootibleFront { return [bool](At $script:front ($script:look - 1)) }",
      ...cases.map(
        (c, i) =>
          `$script:pads = ${list(c.pads)}; $script:keys = ${list(c.keys ?? [null])}; $script:front = ${list(c.front ?? [true])}; $script:look = 0; $script:keyLook = 0; Write-Output ("${i}=" + (Read-BootibleAnswer -Pad $true${c.any ? " -Any" : ""}))`,
      ),
    ]);
    cases.forEach((c, i) => {
      expect(out, c.name).toContain(`${i}=${c.want ? "True" : "False"}`);
    });
  }, 60_000);

  // Input that is not a console, as in a test or a pipe: there is no keyboard to
  // poll, so the controller is not offered and no prompt waits for ever.
  it("falls back to the keyboard alone where no key can be polled", () => {
    const out = runScript(
      [
        "function Get-BootiblePads { return @(0) }",
        'Write-Output ("pad=" + (Test-BootiblePad))',
        'Write-Output ("ask=" + (Read-BootibleAnswer -Pad $true))',
        'Write-Output ("close=" + (Read-BootibleAnswer -Pad $false -Any))',
      ],
      "",
    );
    expect(out).toContain("pad=False");
    expect(out).toContain("ask=False");
    expect(out).toContain("close=True");
  }, 60_000);

  // No stand-ins: Windows' own controller call has to load and answer. How many
  // controllers it finds depends on the PC, so only that it answers is checked.
  it.skipIf(process.platform !== "win32")(
    "can ask Windows for its controllers",
    () => {
      const out = runScript([
        'Write-Output ("ready=" + $bootPadReady)',
        'Write-Output ("pads=" + @(Get-BootiblePads).Count)',
        'Write-Output ("front=" + (Test-BootibleFront).GetType().Name)',
      ]);
      expect(out).toContain("ready=True");
      expect(out).toMatch(/pads=[0-4]\r?\n/);
      expect(out).toContain("front=Boolean");
    },
    60_000,
  );

  it("asks for A only where a controller can answer", () => {
    const s = generateStripScript(full, ally);
    expect(s).toContain(
      `if ($bootPad) { Write-Host '${PRESS_A}' } else { Write-Host '${PRESS_Y}' }`,
    );
    expect(s).toContain(PRESS_ANY_OR_BUTTON);
  });
});

describe("what a real Ally showed on 11 December 2026", () => {
  const withApps = (apps: string[]): string =>
    generateStripScript(
      buildConfig({
        device: "rog-ally",
        modules: ["apps"],
        settings: { build_id: "fixture", selected_apps: apps },
      }),
      ally,
    );

  it("does not call an app installed when winget only opened its installer", () => {
    const s = withApps(["razersynapse", "vlc"]);
    expect(s).toContain(
      `elseif (@('RazerInc.RazerInstaller.Synapse4') -contains $a[1]) { Write-Strip "  its own installer is open on the device -- finish it there" }`,
    );
    expect(withApps(["vlc"])).not.toContain("its own installer is open");
  });

  it("installs Chrome from the package whose download keeps its hash", () => {
    expect(withApps(["chrome"])).toContain("'Google.Chrome.EXE'");
  });

  it("names the apps that did not install where the person is looking", () => {
    const s = withApps(["vlc"]);
    // The log is read only after this run's installs have written to it.
    expect(s).toMatch(
      /user-installs\.ps1"\n\s+\$bootLast = [^\n]+\n\s+if \(\$bootLast -like 'Not installed: \*'\) \{ \$bootMissed = \$bootLast\.Substring\(15\) \}/,
    );
    expect(s).toContain(
      `if ($bootMissed) { $bootDone = "Setup finished, but these apps did not install: $bootMissed."; $bootColour = 'Yellow' }`,
    );
  });
});
