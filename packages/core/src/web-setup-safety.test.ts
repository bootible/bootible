// What a script made on bootible.dev must never do to a device that is already
// set up: change something its list did not name, drop SSH keys already there,
// carry a typed password, or let a typed value become code.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildConfig } from "./bootible-config";
import { DEFAULT_DECK_CONFIG } from "./deck-config";
import { KEEP_EXISTING_KEYS } from "./deck-provision";
import { describeDeckPlan, describeWindowsPlan, planLines } from "./plan-description";
import { psQuote } from "./ps-command";
import type { DeviceEntry } from "./registry";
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
  baseId: "raw",
  account: { mode: "local" },
};

describe("the list names everything the script does", () => {
  it("says the Windows defaults remove Copilot and turn Recall off", () => {
    const text = planLines(
      describeWindowsPlan(buildConfig({ device: "rog-ally", modules: ["windows-defaults"] })),
    ).join("\n");
    expect(text).toMatch(/Remove\s+Copilot/);
    expect(text).toContain("Recall turned off");
  });

  it("says a restore point is taken first", () => {
    const text = planLines(
      describeWindowsPlan(buildConfig({ device: "rog-ally", modules: ["power"] })),
    ).join("\n");
    expect(text).toContain("A restore point, taken before anything else");
  });

  it("says the desktop shortcuts installers add are cleared, when something is installed", () => {
    const sweep = "Desktop shortcuts the installers add";
    const installs = buildWindowsSetup({ ...request, selectedApps: ["discord"] }, ally, "today");
    expect(planLines(installs.plan).join("\n")).toContain(sweep);
    const none = buildWindowsSetup(request, ally, "today");
    expect(planLines(none.plan).join("\n")).not.toContain(sweep);
  });

  it("names the tray app that comes with Tailscale on a Deck", () => {
    const text = planLines(describeDeckPlan({ ...DEFAULT_DECK_CONFIG, tailscale: true })).join(
      "\n",
    );
    expect(text).toContain("Tailscale");
    expect(text).toContain("Trayscale");
  });
});

describe("SSH keys already on the device are kept", () => {
  it("adds pasted keys to the Windows key file instead of replacing it", () => {
    const file = buildWindowsSetup(
      { ...request, sshPublicKeys: ["ssh-ed25519 AAAA one"] },
      ally,
      "today",
    );
    const write = file.content.slice(file.content.indexOf("'ssh-ed25519 AAAA one'") - 400);
    expect(write).toMatch(
      /Get-Content \$f[\s\S]*Select-Object -Unique[\s\S]*Set-Content -Path \$f/,
    );
  });

  it("never empties the Deck's key file", () => {
    const file = buildDeckSetup(
      {
        ...DEFAULT_DECK_CONFIG,
        ssh: { enabled: true, port: 22, authorizedKeys: ["ssh-ed25519 AAAA one"], githubUser: "o" },
      },
      deck,
      "today",
    );
    expect(file.content).not.toMatch(/> "\$HOME\/\.ssh\/authorized_keys"/);
    expect(file.content).toContain("bootible_add_keys");
  });

  it("adds only keys that are not there yet (run by bash)", () => {
    const home = mkdtempSync(join(tmpdir(), "bootible-keys-"));
    mkdirSync(join(home, ".ssh"));
    const keys = join(home, ".ssh", "authorized_keys");
    writeFileSync(keys, "ssh-ed25519 AAAA mine\n");
    const script = join(home, "add.sh");
    writeFileSync(
      script,
      `set -euo pipefail\n${KEEP_EXISTING_KEYS}\nbootible_add_keys <<'K'\n# a comment\nssh-ed25519 AAAA mine\nssh-ed25519 BBBB new\n\nK\n`,
    );
    try {
      execFileSync("bash", [script], { env: { ...process.env, HOME: home.replace(/\\/g, "/") } });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return; // no bash here
      throw error;
    }
    expect(readFileSync(keys, "utf8")).toBe("ssh-ed25519 AAAA mine\nssh-ed25519 BBBB new\n");
  });
});

describe("a password typed on the page", () => {
  it("is not written into the Windows script; the device asks for it", () => {
    const file = buildWindowsSetup(
      {
        ...request,
        remoteAccess: { sunshine: true },
        sunshineUser: "gavin",
        sunshinePass: "hunter2hunter2",
      },
      ally,
      "today",
    );
    expect(file.content).not.toContain("hunter2hunter2");
    expect(file.content).toContain("Choose a Sunshine password");
  });

  it("is not written into the Deck script; the device asks for it", () => {
    const file = buildDeckSetup(
      {
        ...DEFAULT_DECK_CONFIG,
        sunshine: { enabled: true, user: "deck", pass: "hunter2hunter2" },
      },
      deck,
      "today",
    );
    expect(file.content).not.toContain("hunter2hunter2");
    expect(file.content).toContain("Sunshine password for");
  });
});

describe("typed values stay text", () => {
  it("doubles the curly quotes PowerShell also reads as quotes", () => {
    expect(psQuote("it’s")).toBe("'it’’s'");
    expect(psQuote("a‘b‚c‛d'e")).toBe("'a‘‘b‚‚c‛‛d''e'");
  });

  it("keeps a curly-quoted SSH key from ending its string", () => {
    const file = buildWindowsSetup(
      { ...request, sshPublicKeys: ["ssh-ed25519 AAAA a’; calc; ‘b"] },
      ally,
      "today",
    );
    expect(file.content).toContain("'ssh-ed25519 AAAA a’’; calc; ‘‘b'");
  });
});

describe("a Windows script with pasted keys and curly quotes", () => {
  it("still parses, with the typed text inside its strings (Windows PowerShell)", () => {
    const file = buildWindowsSetup(
      {
        ...request,
        sshPublicKeys: ["ssh-ed25519 AAAA a’; calc; ‘b"],
        remoteAccess: { sunshine: true },
        sunshineUser: "it’s; calc; ‘me",
      },
      ally,
      "today",
    );
    const path = join(mkdtempSync(join(tmpdir(), "bootible-quotes-")), "setup.ps1");
    // What PowerShell is given: the part of the .cmd below the mark, which the
    // file's first lines save with a byte-order mark before running it.
    const mark = file.content.indexOf("#bootible-powershell");
    expect(mark).toBeGreaterThan(0);
    writeFileSync(path, `﻿${file.content.slice(mark)}`);
    let out: string;
    try {
      out = execFileSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          "$e = $null; $t = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:BOOTIBLE_PARSE, [ref]$t, [ref]$e); $e | ForEach-Object { $_.ToString() }; ($t | Where-Object { $_.Text -eq 'calc' }).Count",
        ],
        { encoding: "utf8", env: { ...process.env, BOOTIBLE_PARSE: path } },
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return; // no PowerShell here
      throw error;
    }
    // No parse errors, and `calc` never appears as a token of its own.
    expect(out.trim()).toBe("0");
  }, 60_000);
});

describe("the Deck script finds its own file wherever it was run from", () => {
  it("resolves its path before it changes folder", () => {
    const file = buildDeckSetup(DEFAULT_DECK_CONFIG, deck, "today");
    expect(file.content).toMatch(
      /BOOTIBLE_SELF="\$\(realpath -- "\$\{BASH_SOURCE\[0\]:-\}" 2>\/dev\/null/,
    );
    expect(file.content.indexOf("BOOTIBLE_SELF=")).toBeLessThan(file.content.indexOf('cd "$HOME"'));
  });
});
