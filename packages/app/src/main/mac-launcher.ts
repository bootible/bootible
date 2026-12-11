/**
 * Starts the macOS writer as root: one password prompt from macOS, then
 * mac-writer-runner.js run by the app's own binary in Node mode.
 *
 * osascript's `do shell script … with administrator privileges` shows the prompt
 * and waits for the command, so, like the Windows launcher, its exit says the
 * writer has finished, or (non-zero, nothing written to the progress file) that
 * the prompt was cancelled. The command reaches AppleScript as an argument, never
 * inside AppleScript source, so no path needs AppleScript quoting.
 */

/** Single-quote a value for /bin/sh. */
export function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The command the prompt runs as root. */
export function runnerCommand(execPath: string, runnerScript: string, jobFile: string): string {
  return `ELECTRON_RUN_AS_NODE=1 ${shQuote(execPath)} ${shQuote(runnerScript)} ${shQuote(jobFile)}`;
}

/** The words macOS shows in its password prompt. */
export const PASSWORD_PROMPT = "bootible needs your password to write the USB drive.";

/** osascript's arguments for running a command as root behind the password prompt. */
export function osascriptArgs(command: string, prompt = PASSWORD_PROMPT): string[] {
  return [
    "-e",
    "on run argv",
    "-e",
    "do shell script (item 1 of argv) with prompt (item 2 of argv) with administrator privileges",
    "-e",
    "end run",
    command,
    prompt,
  ];
}
