import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bytesUnder, gbOf, longRunner } from "./long-command";
import { CANCEL_SENTINEL } from "./writer-monitor";

// Node itself is the child, so these run the same on every system.
const node = (script: string): [string, string[]] => [process.execPath, ["-e", script]];

describe("longRunner", () => {
  it("passes on what the command prints while it runs", async () => {
    const heard: string[] = [];
    await longRunner(() => false, 20)(
      ...node("console.log('21%'); setTimeout(() => {}, 400)"),
      (output) => heard.push(output.trim()),
    );
    expect(heard).toContain("21%");
  });

  it("stops the command at once when cancelled, instead of waiting for its end", async () => {
    const started = Date.now();
    await expect(
      longRunner(() => true, 20)(...node("setTimeout(() => {}, 60000)")),
    ).rejects.toThrow(CANCEL_SENTINEL);
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 30_000);

  it("fails with the command's own error output", async () => {
    await expect(
      longRunner(() => false)(...node("console.error('No space left'); process.exit(3)")),
    ).rejects.toMatchObject({
      message: expect.stringContaining("exit code 3"),
      stderr: expect.stringContaining("No space left"),
    });
  });

  it("fails when there is no such command", async () => {
    await expect(longRunner(() => false)("bootible-no-such-command", [])).rejects.toThrow();
  });
});

describe("sizes", () => {
  it("adds up a folder that is being filled, and is 0 before it exists", () => {
    const dir = mkdtempSync(join(tmpdir(), "long-command-test-"));
    mkdirSync(join(dir, "in"));
    writeFileSync(join(dir, "a"), "123");
    writeFileSync(join(dir, "in", "b"), "45");
    expect(bytesUnder(dir)).toBe(5);
    rmSync(dir, { recursive: true });
    expect(bytesUnder(dir)).toBe(0);
  });

  it("never says more was done than there is", () => {
    expect(gbOf(1.25 * 1024 ** 3, 5.6 * 1024 ** 3)).toBe("1.3 of 5.6 GB");
    expect(gbOf(9 * 1024 ** 3, 5 * 1024 ** 3)).toBe("5.0 of 5.0 GB");
  });
});
