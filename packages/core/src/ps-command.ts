import { redactSecrets } from "./bootible-config";

/** Single-quote a value for PowerShell (literal; doubles embedded quotes).
 *  PowerShell also ends a single-quoted string at the curly quotes a phone
 *  keyboard types (U+2018, U+2019, U+201A, U+201B), so those are doubled too. */
export function psQuote(value: string): string {
  return `'${value.replace(/['‘’‚‛]/g, "$&$&")}'`;
}

/** Quote one argument the way Windows programs split their command line
 *  (CommandLineToArgvW): backslashes only escape when they precede a quote. */
function windowsArg(arg: string): string {
  if (arg !== "" && !/[\s"]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      backslashes++;
      continue;
    }
    out += ch === '"' ? `${"\\".repeat(backslashes * 2 + 1)}"` : `${"\\".repeat(backslashes)}${ch}`;
    backslashes = 0;
  }
  return `${out}${"\\".repeat(backslashes * 2)}"`;
}

/** Join arguments into one Windows command line. */
export function windowsCommandLine(args: string[]): string {
  return args.map(windowsArg).join(" ");
}

function isStatement(cmd: string[]): boolean {
  return cmd[0] === "powershell" && cmd[1] === "-Command" && !!cmd[2];
}

/** Render one command array as a PowerShell statement. */
export function toPowerShellLine(cmd: string[]): string {
  // A `powershell -Command "<stmt>"` array is already a PowerShell statement
  // (e.g. Checkpoint-Computer) — emit it inline rather than nesting powershell.
  if (isStatement(cmd)) return cmd[2] as string;
  const [exe = "", ...args] = cmd;
  // Windows PowerShell 5.1 passes a native argument's embedded " through
  // unescaped, and only wraps it in quotes when it has a space outside quotes,
  // so reg.exe got a broken command line and the Steam Big Picture Run entry
  // was never written. Start-Process with one string hands the command line
  // over verbatim, the same on 5.1 and 7.
  if (args.some((a) => a.includes('"'))) {
    return `$global:LASTEXITCODE = (Start-Process -FilePath ${psQuote(exe)} -ArgumentList ${psQuote(windowsCommandLine(args))} -NoNewWindow -Wait -PassThru).ExitCode`;
  }
  const quoted = args.map(psQuote).join(" ");
  return `& ${psQuote(exe)}${quoted ? ` ${quoted}` : ""}`;
}

/**
 * Turn off QuickEdit for the script's console window. With it on, a tap or
 * click on the window starts a text selection, and the next write to the
 * console waits until Esc: on an Ally, winget sat 14 minutes after VS Code had
 * installed because the window had been touched. The installers share the
 * console, so this covers them too. With no console (SSH, a hidden task)
 * there is nothing to change, so a failure here is ignored.
 */
export function generateNoQuickEdit(): string {
  const api = [
    '[DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int h);',
    '[DllImport("kernel32.dll")] public static extern bool GetConsoleMode(IntPtr h, out uint m);',
    '[DllImport("kernel32.dll")] public static extern bool SetConsoleMode(IntPtr h, uint m);',
  ].join(" ");
  return [
    "# A tap on this window would pause setup until Esc (QuickEdit); turn that off.",
    "try {",
    `  Add-Type -Namespace Bootible -Name ConsoleMode -MemberDefinition ${psQuote(api)}`,
    "  $cIn = [Bootible.ConsoleMode]::GetStdHandle(-10); $cMode = [uint32]0",
    // Clear ENABLE_QUICK_EDIT_MODE (0x40); ENABLE_EXTENDED_FLAGS (0x80) makes it stick.
    "  if ([Bootible.ConsoleMode]::GetConsoleMode($cIn, [ref]$cMode)) { [void][Bootible.ConsoleMode]::SetConsoleMode($cIn, [uint32](($cMode -band 0xFFFFFFBF) -bor 0x80)) }",
    '} catch { Write-Verbose "QuickEdit left as it was: $_" }',
  ].join("\n");
}

/** winget's exit code for "no applicable update found": the app is already installed. */
export const WINGET_NOTHING_TO_DO = -1978335189;

/** One logged, fault-tolerant script step: log the line (secrets masked), run
 *  it, and log a failure. A native command's non-zero exit is logged too:
 *  try/catch never sees it, so a reg.exe "Invalid syntax" used to pass silently.
 *  With `wingetResults`, a `winget install` that had nothing to do says so:
 *  winget exits -1978335189 (0x8a15002b) for an app that is already there, and on a
 *  real Ally that read as a failed Sunshine install. `fail` is the function a
 *  failure is logged with (the log function unless given), so a script can tell
 *  which of its steps had one (Write-BootibleProblem, apply-progress.ts). */
export function psStep(
  cmd: string[],
  log: string,
  secrets: string[],
  wingetResults = false,
  fail = log,
): string {
  const line = toPowerShellLine(cmd);
  const failed = `($LASTEXITCODE) { ${fail} "  exit code $LASTEXITCODE" }`;
  const wingetInstall = wingetResults && cmd[0] === "winget" && cmd[1] === "install";
  const exitCheck = isStatement(cmd)
    ? ""
    : wingetInstall
      ? `; if ($LASTEXITCODE -eq ${WINGET_NOTHING_TO_DO}) { ${log} "  already installed" } elseif ${failed}`
      : `; if ${failed}`;
  return `${log} ${psQuote(redactSecrets(line, secrets))}\ntry { ${line}${exitCheck} } catch { ${fail} "  failed: $_" }`;
}
