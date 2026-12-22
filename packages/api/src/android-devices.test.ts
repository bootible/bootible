import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ANDROID_DEVICE_IDS } from "./android-devices";

const registry = fileURLToPath(new URL("../../../registry/devices/", import.meta.url));

/** A top-level `key: value` of a registry file. */
const field = (text: string, key: string): string =>
  new RegExp(`^${key}:\\s*(\\S+)`, "m").exec(text)?.[1] ?? "";

describe("the Android handhelds the server knows", () => {
  it("are the registry's devices whose os is android", () => {
    const devices = readdirSync(registry)
      .filter((name) => name.endsWith(".yml"))
      .map((name) => readFileSync(`${registry}${name}`, "utf8"));
    expect(devices.length).toBeGreaterThan(0);
    const android = devices
      .filter((text) => field(text, "os") === "android")
      .map((text) => field(text, "id"));
    expect([...ANDROID_DEVICE_IDS].sort()).toEqual(android.sort());
  });
});
