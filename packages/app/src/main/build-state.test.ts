import { beforeEach, describe, expect, it } from "vitest";
import { isLastBuild, lastBuild, rememberBuild, sawBuildAt } from "./build-state";

beforeEach(() => {
  rememberBuild({
    id: "abc123",
    username: "gavin",
    identity: "C:/keys/id_ed25519",
    hostname: "Ally-X",
    os: "windows",
    staticIp: "192.168.1.50",
  });
});

describe("isLastBuild (finding 37)", () => {
  it("matches the built device by its name, .local name or fixed IP", () => {
    expect(isLastBuild("ally-x", "gavin", "windows")).toBe(true);
    expect(isLastBuild("ALLY-X.local", "gavin", "windows")).toBe(true);
    expect(isLastBuild(" 192.168.1.50 ", undefined, "windows")).toBe(true);
  });

  it("matches an address the build's own beacon was seen at", () => {
    expect(isLastBuild("10.0.0.7", "gavin", "windows")).toBe(false);
    sawBuildAt("10.0.0.7");
    expect(isLastBuild("10.0.0.7", "gavin", "windows")).toBe(true);
  });

  it("does not match another address, account or kind of device", () => {
    expect(isLastBuild("192.168.1.99", "gavin", "windows")).toBe(false);
    expect(isLastBuild("ally-x", "someone-else", "windows")).toBe(false);
    expect(isLastBuild("ally-x", "gavin", "linux")).toBe(false);
  });

  it("a new build forgets the last one's addresses", () => {
    sawBuildAt("10.0.0.7");
    rememberBuild({ id: "def456", username: "deck", identity: "", hostname: "", os: "linux" });
    expect(isLastBuild("10.0.0.7", "deck", "linux")).toBe(false);
    expect(isLastBuild("ally-x", "deck", "linux")).toBe(false);
    expect(lastBuild.addresses.size).toBe(0);
  });

  it("matches nothing before any build", () => {
    lastBuild.id = "";
    expect(isLastBuild("ally-x", "gavin", "windows")).toBe(false);
  });
});
