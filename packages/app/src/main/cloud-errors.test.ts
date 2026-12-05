import { describe, expect, it } from "vitest";
import {
  cloudFailure,
  httpFailure,
  OFFLINE,
  RATE_LIMITED,
  SERVICE_DOWN,
  SIGNED_OUT,
  TIMED_OUT,
  UNEXPECTED,
} from "./cloud-errors";

describe("cloudFailure", () => {
  it("maps a dropped connection to the offline line, never 'fetch failed'", () => {
    const msg = cloudFailure(new TypeError("fetch failed"));
    expect(msg).toBe(OFFLINE);
    expect(msg).not.toMatch(/fetch failed/i);
  });

  it("maps a timeout", () => {
    const timeout = new Error("The operation was aborted due to timeout");
    timeout.name = "TimeoutError";
    expect(cloudFailure(timeout)).toBe(TIMED_OUT);
    const aborted = new Error("This operation was aborted");
    aborted.name = "AbortError";
    expect(cloudFailure(aborted)).toBe(TIMED_OUT);
  });

  it("maps an error that carries an HTTP status", () => {
    const withStatus = (status: number): Error => Object.assign(new Error("getKeys"), { status });
    expect(cloudFailure(withStatus(500))).toBe(SERVICE_DOWN);
    expect(cloudFailure(withStatus(503))).toBe(SERVICE_DOWN);
    expect(cloudFailure(withStatus(429))).toBe(RATE_LIMITED);
    expect(cloudFailure(withStatus(401))).toBe(SIGNED_OUT);
    expect(cloudFailure(withStatus(418))).toBe(UNEXPECTED);
  });

  it("never passes raw text through", () => {
    expect(cloudFailure(new Error("ECONNRESET at TLSSocket.onConnectEnd"))).toBe(UNEXPECTED);
    expect(cloudFailure("boom")).toBe(UNEXPECTED);
    expect(cloudFailure(undefined)).toBe(UNEXPECTED);
  });
});

describe("httpFailure", () => {
  it("keeps the server's message for a mistake the user can fix", () => {
    expect(httpFailure(401, "Invalid email or password", "Sign-in failed.")).toBe(
      "Invalid email or password",
    );
    expect(httpFailure(422, "  User already exists  ", "Couldn't create it.")).toBe(
      "User already exists",
    );
  });

  it("never shows a server fault's own text or a bare status code", () => {
    const msg = httpFailure(500, "Internal Server Error", "Sign-in failed.");
    expect(msg).toBe(SERVICE_DOWN);
    expect(msg).not.toMatch(/500|HTTP/);
    expect(httpFailure(429, "Too many requests", "Sign-in failed.")).toBe(RATE_LIMITED);
  });

  it("falls back when the server says nothing", () => {
    expect(httpFailure(400, undefined, "That code didn't match.")).toBe("That code didn't match.");
    expect(httpFailure(400, "", "That code didn't match.")).toBe("That code didn't match.");
    expect(httpFailure(401, undefined, "Sign-in failed.")).toBe("Sign-in failed.");
  });
});
