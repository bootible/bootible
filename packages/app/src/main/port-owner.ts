import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** The PowerShell that prints the name of the program holding a UDP port: its
 *  description ("World of Warcraft") when it has one, else its process name. */
export function udpPortOwnerCommand(port: number): string {
  return [
    `$e = Get-NetUDPEndpoint -LocalPort ${Math.trunc(port)} -ErrorAction SilentlyContinue | Select-Object -First 1;`,
    "if ($e) { $p = Get-Process -Id $e.OwningProcess -ErrorAction SilentlyContinue;",
    "if ($p) { if ($p.Description) { $p.Description } else { $p.ProcessName } } }",
  ].join(" ");
}

/** A program's name as the system printed it, made safe to show: one line, no
 *  control characters, not overlong. Null when there is nothing left. */
export function cleanProgramName(printed: string): string | null {
  const name = (printed.split(/\r?\n/).find((line) => line.trim()) ?? "")
    .replace(/\p{Cc}/gu, "")
    .trim()
    .slice(0, 60);
  return name || null;
}

/** The program's name out of lsof's field output ("p123", "cSunshine", "f12"). */
export function lsofProgram(printed: string): string | null {
  const line = printed.split("\n").find((l) => l.startsWith("c"));
  return line ? cleanProgramName(line.slice(1)) : null;
}

/** The program holding a UDP port on this computer, or null when it can't be told
 *  (nothing holds it, it belongs to another person, or the lookup failed). Never
 *  throws. */
export async function udpPortOwner(port: number): Promise<string | null> {
  try {
    if (process.platform !== "win32") {
      const args = ["-nP", `-iUDP:${Math.trunc(port)}`, "-Fc"];
      const { stdout } = await execFileAsync("lsof", args, { timeout: 8000 });
      return lsofProgram(stdout);
    }
    const { stdout } = await execFileAsync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", udpPortOwnerCommand(port)],
      { windowsHide: true, timeout: 8000 },
    );
    return cleanProgramName(stdout);
  } catch {
    return null;
  }
}
