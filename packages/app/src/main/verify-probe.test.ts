import { describe, expect, it } from "vitest";
import {
  noKeyAccepted,
  noKnownHosts,
  refusedKeys,
  signInAttempts,
  splitProbe,
  sshReachable,
  unreachable,
  verifyProbe,
} from "./verify-probe";

describe("unreachable", () => {
  const blocked = "ssh: connect to host 10.0.0.5 port 22: No route to host\r\n";

  it("says where to allow the local network when a Mac may be blocking it", () => {
    const r = unreachable(blocked, "mac");
    expect(r.reachable).toBe(false);
    expect(r.error?.message).toMatch(/Check it is on.*Local Network/);
    expect(r.error?.link?.label).toBe("Open Privacy & Security settings");
  });

  it("doesn't blame macOS for other failures, or on other systems", () => {
    expect(unreachable("Permission denied (publickey).", "mac")).not.toHaveProperty("error");
    expect(unreachable(blocked, "windows")).not.toHaveProperty("error");
    expect(unreachable("", "linux")).toEqual({ reachable: false, output: "connection failed" });
  });
});

describe("signInAttempts", () => {
  it("lets ssh choose first, then tries every key this computer has", () => {
    expect(signInAttempts("", ["/h/id_rsa", "/h/id_github_personal"])).toEqual([
      [],
      ["-i", "/h/id_rsa", "-i", "/h/id_github_personal", "-o", "IdentitiesOnly=yes"],
    ]);
  });

  it("starts with the key the device was built with, and doesn't try it twice", () => {
    expect(signInAttempts("/h/a", ["/h/a", "/h/b"])).toEqual([
      ["-i", "/h/a", "-o", "IdentitiesOnly=yes"],
      ["-i", "/h/b", "-o", "IdentitiesOnly=yes"],
    ]);
  });

  it("shows a server fewer keys at once than it puts up with", () => {
    const own = Array.from({ length: 9 }, (_, i) => `/h/${i}`);
    const shown = signInAttempts("", own).map((a) => a.filter((x) => x === "-i").length);
    expect(shown).toEqual([0, 5, 4]);
  });

  it("goes on to the next keys only when the device refused these", () => {
    expect(refusedKeys("sam@10.0.0.5: Permission denied (publickey).")).toBe(true);
    expect(refusedKeys("Received disconnect: Too many authentication failures")).toBe(true);
    expect(refusedKeys("ssh: connect to host 10.0.0.5 port 22: Connection refused")).toBe(false);
  });

  it("says the device answered when no key signed in", () => {
    const r = noKeyAccepted("Permission denied (publickey).\n");
    expect(r).toMatchObject({ reachable: false, output: "Permission denied (publickey)." });
    expect(r.error?.message).toMatch(/The device answered.*Check the account name/);
  });
});

describe("noKnownHosts", () => {
  it("names each system's own nowhere", () => {
    expect(noKnownHosts("windows")).toBe("NUL");
    expect(noKnownHosts("mac")).toBe("/dev/null");
    expect(noKnownHosts("linux")).toBe("/dev/null");
  });
});

describe("verifyProbe", () => {
  it("never calls `hostname` on Linux — SteamOS doesn't ship it (exit 127 on a real Deck)", () => {
    expect(verifyProbe("linux")).not.toContain("hostname");
    expect(verifyProbe("linux")).toContain("uname -n");
    expect(verifyProbe("linux")).toContain("~/.bootible/receipt");
  });

  it("reads the Windows bootstrap status + receipt", () => {
    expect(verifyProbe("windows")).toContain("C:\\bootible\\receipt.txt");
  });
});

describe("splitProbe", () => {
  it("separates the receipt from the manifest that follows the marker", () => {
    expect(splitProbe('ok x\r\nDeck\r\nBOOTIBLE-MANIFEST\r\n{"schema":1}\r\n')).toEqual({
      receipt: "ok x\nDeck",
      manifest: '{"schema":1}',
    });
  });

  it("treats output without the marker as receipt only", () => {
    expect(splitProbe("done\nbootible configured")).toEqual({
      receipt: "done\nbootible configured",
      manifest: "",
    });
  });
});

describe("sshReachable", () => {
  it("treats ssh's own failure code (255) as unreachable", () => {
    expect(sshReachable(255)).toBe(false);
  });

  it("treats any remote exit code as reachable — we connected", () => {
    expect(sshReachable(0)).toBe(true);
    expect(sshReachable(1)).toBe(true);
    expect(sshReachable(127)).toBe(true);
  });

  it("treats no exit status (timeout / spawn failure) as unreachable", () => {
    expect(sshReachable(null)).toBe(false);
    expect(sshReachable(undefined)).toBe(false);
  });
});
