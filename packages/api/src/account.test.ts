import { describe, expect, it } from "vitest";
import { appAgent, deviceName, findSignIn, signInId, signInRows } from "./account";

describe("deviceName", () => {
  it.each([
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Chrome on Windows",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "Edge on Windows",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      "Safari on iPhone",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      "Chrome on Android",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0",
      "Firefox on Mac",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Chrome on Linux",
    ],
    ["bootible/0.4.0 (Windows)", "The bootible app on Windows"],
    ["bootible/0.4.0 (Linux)", "The bootible app on Linux"],
    ["bootible/0.4.0 (Mac OS X)", "The bootible app on Mac"],
    ["bootible/0.4.0", "The bootible app"],
    ["node", "The bootible app"],
    ["curl/8.9.1", "Unknown device"],
    ["", "Unknown device"],
    [null, "Unknown device"],
  ])("reads %s as %s", (userAgent, name) => {
    expect(deviceName(userAgent)).toBe(name);
  });
});

describe("appAgent", () => {
  it.each([
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0", "Mac"],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", "Linux"],
  ])("records the app on the system of the browser %s", (browser, system) => {
    expect(deviceName(appAgent(browser))).toBe(`The bootible app on ${system}`);
  });

  it("records the app alone when the browser names no system", () => {
    expect(deviceName(appAgent(undefined))).toBe("The bootible app");
  });
});

describe("signInRows", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  const at = (day: number) => new Date(Date.UTC(2026, 11, day, 12)).toISOString();
  const stored = [
    { token: "a", userAgent: "node", createdAt: at(1), updatedAt: at(10), expiresAt: at(20) },
    { token: "b", userAgent: null, createdAt: at(12), updatedAt: at(12), expiresAt: at(20) },
    { token: "c", userAgent: "node", createdAt: at(2), updatedAt: at(11), expiresAt: at(20) },
    { token: "gone", userAgent: "node", createdAt: at(1), updatedAt: at(2), expiresAt: at(13) },
  ];

  it("puts the asking sign-in first, then the latest used, and drops any that ran out", async () => {
    const rows = await signInRows(stored, "a", now);
    expect(rows.map((r) => [r.id, r.current])).toEqual([
      [await signInId("a"), true],
      [await signInId("b"), false],
      [await signInId("c"), false],
    ]);
  });

  it("gives each a short id that is not its token, and the days as text", async () => {
    const [row] = await signInRows(stored.slice(0, 1), "other", now);
    expect(row?.id).toMatch(/^[0-9a-f]{16}$/);
    expect(row).toMatchObject({ startedAt: at(1), lastUsedAt: at(10), current: false });
    expect(JSON.stringify(row)).not.toContain('"token"');
  });

  it("finds a stored sign-in by the id it was given, and nothing by any other", async () => {
    expect((await findSignIn(stored, await signInId("c")))?.token).toBe("c");
    expect(await findSignIn(stored, "c")).toBeNull();
    expect(await findSignIn(stored, "")).toBeNull();
  });
});
