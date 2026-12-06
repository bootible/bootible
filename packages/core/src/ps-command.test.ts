import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { generateNoQuickEdit, psStep, toPowerShellLine, windowsCommandLine } from "./ps-command";

function powershell(): string | null {
  try {
    execFileSync("powershell", ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" });
    return "powershell";
  } catch {
    return null;
  }
}
const PS = powershell();

/** CommandLineToArgvW, the way reg.exe and most Windows programs split their
 *  command line, so a test can check what the program will actually receive. */
function parseWindowsArgs(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    while (line[i] === " " || line[i] === "\t") i++;
    if (i >= line.length) break;
    let arg = "";
    let quoted = false;
    while (i < line.length && (quoted || (line[i] !== " " && line[i] !== "\t"))) {
      let bs = 0;
      while (line[i] === "\\") {
        bs++;
        i++;
      }
      if (line[i] === '"') {
        arg += "\\".repeat(Math.floor(bs / 2));
        if (bs % 2) arg += '"';
        else quoted = !quoted;
        i++;
      } else {
        arg += "\\".repeat(bs);
        if (i < line.length && (quoted || (line[i] !== " " && line[i] !== "\t"))) arg += line[i++];
      }
    }
    out.push(arg);
  }
  return out;
}

const BIG_PICTURE = '"C:\\Program Files (x86)\\Steam\\steam.exe" -start steam://open/bigpicture';

describe("windowsCommandLine", () => {
  it("round-trips arguments a Windows program will split back exactly", () => {
    const args = [
      "add",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
      "/d",
      BIG_PICTURE,
      '"C:\\Program Files\\x.exe"',
      "C:\\dir\\",
      "a b\\",
      'x\\"y',
      "",
      "start=",
    ];
    expect(parseWindowsArgs(windowsCommandLine(args))).toEqual(args);
  });
});

describe("toPowerShellLine", () => {
  it("calls a native command with literal single-quoted arguments", () => {
    expect(toPowerShellLine(["powercfg", "/change", "standby-timeout-ac", "0"])).toBe(
      "& 'powercfg' '/change' 'standby-timeout-ac' '0'",
    );
  });

  it("hands an argument holding double quotes over verbatim (Windows PowerShell mangles them)", () => {
    const line = toPowerShellLine(["reg", "add", "HKCU\\Run", "/d", BIG_PICTURE, "/f"]);
    expect(line).toContain("Start-Process -FilePath 'reg' -ArgumentList ");
    expect(line).toContain("-NoNewWindow -Wait -PassThru");
    expect(line).toContain(
      `'add HKCU\\Run /d "\\"C:\\Program Files (x86)\\Steam\\steam.exe\\" -start steam://open/bigpicture" /f'`,
    );
  });

  it("emits a powershell -Command statement inline", () => {
    expect(toPowerShellLine(["powershell", "-Command", "Checkpoint-Computer -Description x"])).toBe(
      "Checkpoint-Computer -Description x",
    );
  });
});

describe("psStep", () => {
  it("logs a native command's non-zero exit code, which try/catch never sees", () => {
    const step = psStep(["reg", "add", "HKCU\\X", "/f"], "Write-Bootible", []);
    expect(step).toContain('if ($LASTEXITCODE) { Write-Bootible "  exit code $LASTEXITCODE" }');
    expect(step).toContain('catch { Write-Bootible "  failed: $_" }');
  });

  // Seen on a real Ally: Sunshine was already there, and the log said
  // "exit code -1978335189" under its install line.
  it("says already installed when asked to read winget's results", () => {
    const install = ["winget", "install", "--id", "LizardByte.Sunshine", "--silent"];
    const step = psStep(install, "Write-Strip", [], true);
    expect(step).toContain(
      'if ($LASTEXITCODE -eq -1978335189) { Write-Strip "  already installed" } elseif ($LASTEXITCODE) { Write-Strip "  exit code $LASTEXITCODE" }',
    );
    expect(psStep(install, "Write-Strip", [])).not.toContain("already installed");
    expect(psStep(["reg", "add", "HKCU\\X", "/f"], "Write-Strip", [], true)).not.toContain(
      "already installed",
    );
  });

  it("doesn't read a stale exit code after a PowerShell statement", () => {
    const step = psStep(["powershell", "-Command", "Enable-ComputerRestore"], "Write-Strip", []);
    expect(step).not.toContain("LASTEXITCODE");
  });

  it("masks secrets in the logged line but not in the command it runs", () => {
    const step = psStep(["sunshine.exe", "--creds", "me", "hunter2"], "Write-Bootible", [
      "hunter2",
    ]);
    expect(step).toContain("Write-Bootible '& ''sunshine.exe'' ''--creds'' ''me'' ''***'''");
    expect(step).toContain("& 'sunshine.exe' '--creds' 'me' 'hunter2'");
  });
});

describe("generateNoQuickEdit", () => {
  const block = generateNoQuickEdit();

  it("clears QuickEdit on the console's input handle", () => {
    // A tap on the window starts a selection and setup waits until Esc.
    expect(block).toContain("GetStdHandle(-10)");
    expect(block).toContain("-band 0xFFFFFFBF");
    expect(block).toContain("-bor 0x80");
  });

  it.skipIf(!PS)("runs cleanly where there is no console window", () => {
    const r = spawnSync(PS as string, ["-NoProfile", "-Command", `${block}\n'done'`], {
      encoding: "utf8",
    });
    expect(r.stderr.trim()).toBe("");
    expect(r.stdout.trim()).toBe("done");
  });
});
