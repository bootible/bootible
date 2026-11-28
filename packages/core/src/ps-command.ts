import { redactSecrets } from "./config";

/** Single-quote a value for PowerShell (literal; doubles embedded quotes). */
export function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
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

/** One logged, fault-tolerant script step: log the line (secrets masked), run
 *  it, and log a failure. A native command's non-zero exit is logged too:
 *  try/catch never sees it, so a reg.exe "Invalid syntax" used to pass silently. */
export function psStep(cmd: string[], log: string, secrets: string[]): string {
  const line = toPowerShellLine(cmd);
  const exitCheck = isStatement(cmd)
    ? ""
    : `; if ($LASTEXITCODE) { ${log} "  exit code $LASTEXITCODE" }`;
  return `${log} ${psQuote(redactSecrets(line, secrets))}\ntry { ${line}${exitCheck} } catch { ${log} "  failed: $_" }`;
}
