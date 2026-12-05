// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { accountSkipped, choosePlatform, session, setAccountSkipped } from "./session";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("session", () => {
  it("starts with no device and no default model name", () => {
    expect(session.deviceId).toBe("");
    expect(session.deviceName).toBe("");
  });

  it("keeps the chosen platform for a reload", () => {
    choosePlatform("windows");
    expect(session.platformId).toBe("windows");
    expect(sessionStorage.getItem("bootible.platform")).toBe("windows");
    choosePlatform("");
    expect(sessionStorage.getItem("bootible.platform")).toBeNull();
  });
});

describe("accountSkipped", () => {
  it("is false until the user continues without an account", () => {
    expect(accountSkipped()).toBe(false);
    setAccountSkipped(true);
    expect(accountSkipped()).toBe(true);
  });

  it("is forgotten again on sign-in or sign-out", () => {
    setAccountSkipped(true);
    setAccountSkipped(false);
    expect(accountSkipped()).toBe(false);
    expect(localStorage.getItem("bootible.skipAccount")).toBeNull();
  });
});
