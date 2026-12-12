import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { osascriptArgs, PASSWORD_PROMPT, runnerCommand, shQuote } from "./mac-launcher";

describe("shQuote", () => {
  it("single-quotes, closing and reopening around a quote", () => {
    expect(shQuote("/Applications/bootible.app")).toBe("'/Applications/bootible.app'");
    expect(shQuote("it's")).toBe(`'it'\\''s'`);
  });

  it.runIf(process.platform !== "win32")("survives a real shell unchanged", () => {
    for (const value of ["plain", "with space", "it's", '$HOME `id` "q" \\ ;&|']) {
      expect(
        execFileSync("/bin/sh", ["-c", `printf %s ${shQuote(value)}`], { encoding: "utf8" }),
      ).toBe(value);
    }
  });
});

describe("runnerCommand", () => {
  it("runs the runner with the app's binary in Node mode", () => {
    expect(
      runnerCommand(
        "/Applications/bootible.app/Contents/MacOS/bootible",
        "/Applications/bootible.app/Contents/Resources/app.asar/out/main/mac-writer-runner.js",
        "/var/folders/x/T/bootible-run-ab.job.json",
      ),
    ).toBe(
      "ELECTRON_RUN_AS_NODE=1 '/Applications/bootible.app/Contents/MacOS/bootible' '/Applications/bootible.app/Contents/Resources/app.asar/out/main/mac-writer-runner.js' '/var/folders/x/T/bootible-run-ab.job.json'",
    );
  });
});

describe("osascriptArgs", () => {
  it("passes the command and prompt as arguments, never inside the AppleScript", () => {
    const args = osascriptArgs("echo 'a \"b\"'");
    expect(args.slice(-2)).toEqual(["echo 'a \"b\"'", PASSWORD_PROMPT]);
    const script = args.filter((_, i) => args[i - 1] === "-e");
    expect(script.join("\n")).not.toContain("echo");
    expect(script.join("\n")).toContain("with administrator privileges");
  });
});
