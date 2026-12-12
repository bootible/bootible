import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  deckCarriedPassword,
  PASSWORD_NOT_REMOVED,
  PASSWORD_REMOVED,
  WINDOWS_REMOVE_AFTER_USE,
  WINDOWS_REMOVE_FROM_DOWNLOAD,
  WINDOWS_REMOVE_PASSWORD,
  windowsCarriedPrompt,
} from "./carried-password";
import { DEFAULT_DECK_CONFIG } from "./deck-config";
import { SAVED_SIGN_IN } from "./plan-description";
import type { DeviceEntry } from "./registry";
import { buildDeckSetup, buildWindowsSetup, type WebWindowsRequest } from "./web-setup";

// A Sunshine password saved in the account and unlocked on the phone rides in
// the script, is set without a question, and comes out of the file once used.

const deck = { id: "steam-deck", name: "Steam Deck", os: "steamos" } as DeviceEntry;
const ally = { id: "rog-ally", name: "ROG Ally", os: "windows" } as DeviceEntry;
const SAVED = "correct horse battery";
// Every character that ends a quote or starts an expansion in bash or PowerShell.
const HOSTILE = 'it\'s "a" $HOME `id` $(id) %TEMP% \\ ;\nsecond line é';
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

const deckChoices = {
  ...DEFAULT_DECK_CONFIG,
  sunshine: { enabled: true, user: "deck" },
};
const windowsChoices: WebWindowsRequest = {
  modules: [],
  baseId: "raw",
  account: { mode: "local" },
  remoteAccess: { sunshine: true },
  sunshineUser: "gavin",
};

const lines = (plan: { items: string[] }[]) => plan.flatMap((section) => section.items);

describe("a Steam Deck script with a saved Sunshine password", () => {
  const file = buildDeckSetup(deckChoices, deck, "12 December 2026", undefined, SAVED);

  it("carries it once, not in plain text, and does not ask", () => {
    expect(file.content.split(b64(SAVED)).length - 1).toBe(1);
    expect(file.content).not.toContain(SAVED);
    expect(file.content).toContain(`BOOTIBLE_SUN_B64='${b64(SAVED)}'`);
  });

  it("says so in the plan, on the page and in the script", () => {
    expect(lines(file.plan)).toContain(SAVED_SIGN_IN);
    expect(file.content).toContain(SAVED_SIGN_IN);
  });

  it("keeps it out of the choices the script saves on the Deck", () => {
    const saved =
      /printf '%s' '([A-Za-z0-9+/=]+)' \| base64 -d > "\$BOOTIBLE_DIR\/build.json"/.exec(
        file.content,
      )?.[1];
    expect(saved).toBeTruthy();
    expect(Buffer.from(saved as string, "base64").toString("utf8")).not.toContain(SAVED);
  });

  it("does not remove the whole file afterwards: it can be run again", () => {
    expect(file.content).not.toContain('rm -f -- "$BOOTIBLE_SELF"');
  });

  it("asks, as before, when there is no saved password", () => {
    const plain = buildDeckSetup(deckChoices, deck, "12 December 2026");
    expect(plain.content).not.toContain("BOOTIBLE_SUN_B64");
    expect(plain.content).toContain("Sunshine password for");
    expect(lines(plain.plan)).toContain("Sunshine sign-in");
  });

  it("still never carries a password typed on the page", () => {
    const typed = buildDeckSetup(
      { ...deckChoices, sunshine: { enabled: true, user: "deck", pass: "typed-on-the-page" } },
      deck,
      "12 December 2026",
    );
    expect(typed.content).not.toContain("typed-on-the-page");
    expect(typed.content).not.toContain(b64("typed-on-the-page"));
    expect(typed.content).not.toContain("BOOTIBLE_SUN_B64");
  });

  it("carries nothing when Sunshine is off or has no user name", () => {
    for (const sunshine of [{ enabled: false, user: "deck" }, { enabled: true }]) {
      const none = buildDeckSetup(
        { ...deckChoices, sunshine },
        deck,
        "12 December 2026",
        undefined,
        SAVED,
      );
      expect(none.content).not.toContain(b64(SAVED));
      expect(lines(none.plan)).not.toContain(SAVED_SIGN_IN);
    }
  });
});

describe("a Windows script with a saved Sunshine password", () => {
  const file = buildWindowsSetup(
    { ...windowsChoices, savedSunshinePass: SAVED },
    ally,
    "12 December 2026",
  );

  it("carries it once, not in plain text, on a line of its own", () => {
    expect(file.content.split(b64(SAVED)).length - 1).toBe(1);
    expect(file.content).not.toContain(SAVED);
    expect(file.content).toContain(`\r\n$bootSunB64 = '${b64(SAVED)}'\r\n`);
  });

  it("takes it out of the download and out of the running copy", () => {
    expect(file.content).toContain("function Remove-BootibleSunPass($bootFile)");
    expect(file.content).toContain("Remove-BootibleSunPass $env:BOOTIBLE_CMD");
    expect(file.content).toContain("Remove-BootibleSunPass $PSCommandPath");
    // The download loses it only once Windows has let the second window start.
    expect(file.content.indexOf("Start-Process powershell -Verb RunAs")).toBeLessThan(
      file.content.indexOf("Remove-BootibleSunPass $env:BOOTIBLE_CMD"),
    );
  });

  it("says so in the plan, on the page and in the script", () => {
    expect(lines(file.plan)).toContain(SAVED_SIGN_IN);
    expect(file.content).toContain(SAVED_SIGN_IN);
  });

  it("does not remove the whole file afterwards: it can be run again", () => {
    expect(file.content).not.toContain("so it has removed itself");
  });

  it("asks, as before, when there is no saved password", () => {
    const plain = buildWindowsSetup(windowsChoices, ally, "12 December 2026");
    expect(plain.content).not.toContain("bootSunB64");
    expect(plain.content).not.toContain("Remove-BootibleSunPass");
    expect(plain.content).toContain("Choose a Sunshine password");
    expect(lines(plain.plan)).toContain("Sunshine sign-in");
  });

  it("still never carries a password typed on the page", () => {
    const typed = buildWindowsSetup(
      { ...windowsChoices, sunshinePass: "typed-on-the-page" },
      ally,
      "12 December 2026",
    );
    expect(typed.content).not.toContain("typed-on-the-page");
    expect(typed.content).not.toContain(b64("typed-on-the-page"));
    expect(typed.content).not.toContain("bootSunB64");
  });

  it("carries nothing when Sunshine is off or has no user name", () => {
    for (const over of [{ remoteAccess: { sunshine: false } }, { sunshineUser: "" }]) {
      const none = buildWindowsSetup(
        { ...windowsChoices, ...over, savedSunshinePass: SAVED },
        ally,
        "12 December 2026",
      );
      expect(none.content).not.toContain(b64(SAVED));
      expect(none.content).not.toContain("Remove-BootibleSunPass");
    }
  });
});

function bashPath(): string | null {
  for (const cmd of ["bash", "C:/Program Files/Git/bin/bash.exe"]) {
    try {
      execFileSync(cmd, ["-c", "exit 0"], { stdio: "ignore" });
      return cmd;
    } catch {}
  }
  return null;
}
const BASH = bashPath();

// Skipped where there is no bash to run it with.
describe.skipIf(!BASH)("the Deck's password step (run by bash)", () => {
  /** The step as the script has it, with Sunshine and the receipt stood in for. */
  function script(pass: string): string {
    return `#!/usr/bin/env bash
set -euo pipefail
BOOTIBLE_SELF="$(realpath -- "\${BASH_SOURCE[0]:-}" 2>/dev/null || true)"
ok()  { printf 'ok   %s\\n' "$1"; }
warn(){ printf 'WARN %s\\n' "$1"; }
flatpak() { printf '%s' "$5" > "$PASS_OUT"; printf 'user %s\\n' "$4"; }
${deckCarriedPassword("'deck'", pass)}
ok "the rest of the setup ran"
`;
  }

  function run(file: string, out: string, typed = "") {
    return spawnSync(BASH as string, [file], {
      encoding: "utf8",
      timeout: 30_000,
      input: typed,
      env: { ...process.env, PASS_OUT: out },
    });
  }

  for (const [name, pass] of [
    ["an ordinary password", SAVED],
    ["a password full of quotes and expansions", HOSTILE],
  ] as const) {
    it(`sets ${name} without asking, then takes it out of the file`, () => {
      const dir = mkdtempSync(join(tmpdir(), "bootible-carried-"));
      const file = join(dir, "bootible-setup.sh");
      const out = join(dir, "pass.txt");
      writeFileSync(file, script(pass));

      const first = run(file, out);
      expect(first.stderr).toBe("");
      expect(first.status).toBe(0);
      expect(readFileSync(out, "utf8")).toBe(pass);
      expect(first.stdout).not.toContain("Sunshine password for");
      expect(first.stdout).toContain(`ok   ${PASSWORD_REMOVED}`);
      expect(first.stdout).toContain("ok   the rest of the setup ran");

      const after = readFileSync(file, "utf8");
      expect(after).not.toContain(b64(pass));
      expect(after).toContain("\nBOOTIBLE_SUN_B64=''\n");
      const parsed = spawnSync(BASH as string, ["-n", file], { encoding: "utf8" });
      expect(parsed.stderr).toBe("");

      // Run again, the script asks, as one made without a saved password does.
      const second = run(file, out, "typed on the device\n");
      expect(second.status).toBe(0);
      expect(second.stdout).toContain("Sunshine password for deck");
      expect(readFileSync(out, "utf8")).toBe("typed on the device");
      expect(second.stdout).not.toContain(PASSWORD_REMOVED);
    }, 60_000);
  }

  it("warns when it cannot change its own file", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-carried-"));
    const file = join(dir, "bootible-setup.sh");
    const out = join(dir, "pass.txt");
    // Run from a pipe, the script has no file of its own to change.
    writeFileSync(file, script(SAVED).replace(/^BOOTIBLE_SELF=.*$/m, 'BOOTIBLE_SELF=""'));
    const r = run(file, out);
    expect(r.status).toBe(0);
    expect(readFileSync(out, "utf8")).toBe(SAVED);
    expect(r.stdout).toContain(`WARN ${PASSWORD_NOT_REMOVED}`);
    expect(r.stdout).toContain("ok   the rest of the setup ran");
  }, 60_000);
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
const BOM = "\uFEFF";

// Skipped where Windows PowerShell is absent: there is nothing to run it with.
describe.skipIf(!PS)("the Windows password step (run by PowerShell)", () => {
  function run(file: string, env: Record<string, string>) {
    return spawnSync(
      PS as string,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file],
      { encoding: "utf8", timeout: 60_000, env: { ...process.env, ...env } },
    );
  }

  /** The second window's part: the password step, Sunshine stood in for, then the removal. */
  const working = (pass: string) =>
    [
      "function Write-Strip($m) { Write-Output $m }",
      WINDOWS_REMOVE_PASSWORD,
      windowsCarriedPrompt(pass).trimEnd(),
      "[IO.File]::WriteAllText($env:PASS_OUT, $bootSunPass)",
      WINDOWS_REMOVE_AFTER_USE,
      "Write-Output 'the rest of the setup ran'",
    ]
      .join("\n")
      // The page makes the file with Windows line endings throughout.
      .replace(/\r?\n/g, "\r\n");

  for (const [name, pass] of [
    ["an ordinary password", SAVED],
    ["a password full of quotes and expansions", HOSTILE],
  ] as const) {
    it(`sets ${name} without asking, then takes it out of the running copy`, () => {
      const dir = mkdtempSync(join(tmpdir(), "bootible-carried-"));
      const file = join(dir, "bootible-setup.ps1");
      const out = join(dir, "pass.txt");
      writeFileSync(file, `${BOM}${working(pass)}`, "utf8");

      const first = run(file, { PASS_OUT: out });
      expect(first.status).toBe(0);
      expect(readFileSync(out, "utf8")).toBe(pass);
      expect(first.stdout).toContain(PASSWORD_REMOVED);
      expect(first.stdout).toContain("the rest of the setup ran");

      const after = readFileSync(file, "utf8");
      expect(after).not.toContain(b64(pass));
      expect(after).toContain("\r\n$bootSunB64 = ''\r\n");
      // Windows PowerShell 5.1 reads the copy as UTF-8 only with its mark.
      expect(after.startsWith(BOM)).toBe(true);

      // Run again there is nothing carried. Nobody can be asked here, so none is set.
      const second = run(file, { PASS_OUT: out });
      expect(second.status).toBe(0);
      expect(readFileSync(out, "utf8")).toBe("");
      expect(second.stdout).not.toContain(PASSWORD_REMOVED);
      expect(second.stdout).toContain("the rest of the setup ran");
    }, 120_000);
  }

  it("takes it out of the downloaded .cmd, leaving the rest as it was", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-carried-"));
    const download = join(dir, "bootible-setup.cmd");
    const made = buildWindowsSetup(
      { ...windowsChoices, savedSunshinePass: HOSTILE },
      ally,
      "12 December 2026",
    ).content;
    writeFileSync(download, made, "utf8");
    // The first window's part, run from the copy as the .cmd runs it.
    const first = join(dir, "first.ps1");
    writeFileSync(
      first,
      `${BOM}${[WINDOWS_REMOVE_PASSWORD, WINDOWS_REMOVE_FROM_DOWNLOAD].join("\r\n")}`,
      "utf8",
    );

    const r = run(first, { BOOTIBLE_CMD: download });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(PASSWORD_REMOVED);
    const after = readFileSync(download, "utf8");
    expect(after).toBe(made.replace(`'${b64(HOSTILE)}'`, "''"));
    // cmd.exe reads the first line as it is: no mark may appear in front of it.
    expect(after.startsWith("@echo off")).toBe(true);

    // A second run of the same download has nothing to take out and says nothing.
    const again = run(first, { BOOTIBLE_CMD: download });
    expect(again.stdout).not.toContain(PASSWORD_REMOVED);
    expect(again.stdout).not.toContain(PASSWORD_NOT_REMOVED);
    expect(readFileSync(download, "utf8")).toBe(after);
  }, 120_000);

  it("warns when the download cannot be changed", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-carried-"));
    const first = join(dir, "first.ps1");
    writeFileSync(
      first,
      `${BOM}${[WINDOWS_REMOVE_PASSWORD, WINDOWS_REMOVE_FROM_DOWNLOAD].join("\r\n")}`,
      "utf8",
    );
    const r = run(first, { BOOTIBLE_CMD: join(dir, "gone.cmd") });
    expect(r.stdout).toContain(PASSWORD_NOT_REMOVED);
  }, 120_000);

  it("leaves a whole script that still parses, before and after", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-carried-"));
    const made = buildWindowsSetup(
      { ...windowsChoices, savedSunshinePass: HOSTILE },
      ally,
      "12 December 2026",
    ).content;
    const body = made.slice(made.indexOf("#bootible-powershell"));
    for (const [name, text] of [
      ["before", body],
      ["after", body.replace(`'${b64(HOSTILE)}'`, "''")],
    ] as const) {
      const file = join(dir, `${name}.ps1`);
      writeFileSync(file, `${BOM}${text}`, "utf8");
      const out = execFileSync(
        PS as string,
        [
          "-NoProfile",
          "-Command",
          "$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:BOOTIBLE_PARSE, [ref]$null, [ref]$e); $e.Count",
        ],
        { encoding: "utf8", env: { ...process.env, BOOTIBLE_PARSE: file } },
      );
      expect(out.trim()).toBe("0");
    }
  }, 120_000);
});
