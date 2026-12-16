import { readFileSync } from "node:fs";
import { getDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONNECT_ATTEMPT_MS } from "./network";

describe("connecting on a poor network", () => {
  it("waits long enough for a lost packet to be sent again", () => {
    // Linux, macOS and Windows all resend the first packet within 3 seconds.
    expect(CONNECT_ATTEMPT_MS).toBeGreaterThan(3000);
    // fetch gives up on the whole connection at 10 seconds.
    expect(CONNECT_ATTEMPT_MS).toBeLessThan(10_000);
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBe(CONNECT_ATTEMPT_MS);
  });

  it("is set in every process that downloads", () => {
    const config = readFileSync(join(__dirname, "../../electron.vite.config.ts"), "utf8");
    const entries = [...config.matchAll(/"(src\/main\/[\w-]+\.ts)"/g)].map((m) => m[1] as string);
    expect(entries.length).toBeGreaterThan(1);
    for (const entry of entries) {
      const code = readFileSync(join(__dirname, "../..", entry), "utf8");
      expect(code, entry).toContain('import "./network";');
    }
  });
});
