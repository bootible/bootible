import { describe, it, expect } from "vitest";
import { linkLost, sshArgs, scpArgs } from "./remote.mts";

describe("remote argv builders", () => {
  it("ssh uses the key, disables host-key prompts, no tty by default", () => {
    const a = sshArgs("K", "test-infra", "172.30.90.13").join(" ");
    expect(a).toContain("-i K");
    expect(a).toContain("StrictHostKeyChecking=accept-new");
    expect(a).toContain("test-infra@172.30.90.13");
    expect(a).not.toContain("-tt");
  });
  it("ssh adds -tt only when tty requested", () => {
    expect(sshArgs("K", "u", "1.1.1.1", { tty: true })).toContain("-tt");
  });
  it("scp targets user@ip:dst", () => {
    expect(scpArgs("K", "a.sh", "u", "1.1.1.1", "~/a.sh").join(" ")).toContain("u@1.1.1.1:~/a.sh");
  });
});

describe("linkLost", () => {
  it("is a lost link when ssh fails before the command reports its exit", () => {
    expect(linkLost({ code: 255, out: "Read from remote host 10.77.0.10: Connection reset by peer" })).toBe(true);
    expect(linkLost({ code: 255, out: "Timeout, server 10.77.0.10 not responding." })).toBe(true);
  });

  it("is not a lost link once the command has reported, whatever its exit", () => {
    expect(linkLost({ code: 0, out: "EXIT=0" })).toBe(false);
    expect(linkLost({ code: 0, out: "EXIT=1" })).toBe(false);
    expect(linkLost({ code: 255, out: "EXIT=3\nConnection closed" })).toBe(false);
    expect(linkLost({ code: 1, out: "permission denied" })).toBe(false);
  });
});
