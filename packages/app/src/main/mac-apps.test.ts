import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { installMacApp, type MacInstallDeps, MOONLIGHT, olderThan, SUNSHINE } from "./mac-apps";

const IMAGE = "a disk image";
const sha = createHash("sha256").update(IMAGE).digest("hex");
const signal = new AbortController().signal;

function setUp(over: { digest?: string; has?: string; fails?: string } = {}) {
  const applications = join(mkdtempSync(join(tmpdir(), "bootible-apps-")), "Applications");
  mkdirSync(applications);
  const ran: string[] = [];
  const deps: MacInstallDeps = {
    arch: "arm64",
    applications: [applications],
    fetch: (async (url: string) =>
      String(url).startsWith("https://api.github.com/")
        ? Response.json({
            assets: ["Sunshine-macOS-x86_64.dmg", "Sunshine-macOS-arm64.dmg"].map((name) => ({
              name,
              browser_download_url: `https://example.test/${name}`,
              digest: over.digest ?? `sha256:${sha}`,
            })),
          })
        : new Response(IMAGE)) as typeof fetch,
    run: async (cmd, args) => {
      const tool = cmd.split("/").at(-1) as string;
      ran.push(`${tool} ${args[0]}`);
      if (tool === over.fails) throw new Error(`${tool} refused`);
      if (tool === "plutil") return "15.0\n";
      if (tool === "sw_vers") return `${over.has ?? "27.2.1"}\n`;
      if (tool === "ditto") mkdirSync(args[1] as string);
      return "";
    },
  };
  return { deps, ran, applications };
}

describe("installing a Mac app", () => {
  it("checks the download and its signature, copies it in and lets go of the image", async () => {
    const { deps, ran, applications } = setUp();
    expect(await installMacApp(SUNSHINE, signal, deps)).toBe("installed");
    expect(readdirSync(applications)).toEqual(["Sunshine.app"]);
    expect(ran.map((r) => r.split(" ")[0])).toEqual([
      "hdiutil",
      "plutil",
      "sw_vers",
      "codesign",
      "spctl",
      "ditto",
      "hdiutil",
    ]);
    expect(ran.at(-1)).toBe("hdiutil detach");
  });

  it("leaves an app that is already there alone", async () => {
    const { deps, ran, applications } = setUp();
    mkdirSync(join(applications, "Sunshine.app"));
    expect(await installMacApp(SUNSHINE, signal, deps)).toBe("already-installed");
    expect(ran).toEqual([]);
  });

  it("never opens a download that isn't the one its maker published", async () => {
    const { deps, ran } = setUp({ digest: `sha256:${"0".repeat(64)}` });
    await expect(installMacApp(SUNSHINE, signal, deps)).rejects.toThrow(/maker's checksum/);
    expect(ran).toEqual([]);
  });

  it.each(["codesign", "spctl"])("installs nothing when %s refuses it", async (fails) => {
    const { deps, ran, applications } = setUp({ fails });
    await expect(installMacApp(SUNSHINE, signal, deps)).rejects.toThrow(/couldn't confirm who/);
    expect(existsSync(join(applications, "Sunshine.app"))).toBe(false);
    expect(ran.at(-1)).toBe("hdiutil detach");
  });

  it("leaves nothing behind when the copy fails", async () => {
    const { deps, applications } = setUp({ fails: "ditto" });
    await expect(installMacApp(SUNSHINE, signal, deps)).rejects.toThrow(/ditto refused/);
    expect(readdirSync(applications)).toEqual([]);
  });

  it("says when the Mac is too old for it", async () => {
    const { deps } = setUp({ has: "14.6" });
    await expect(installMacApp(SUNSHINE, signal, deps)).rejects.toThrow(
      "Sunshine needs macOS 15.0 or newer, and this Mac has 14.6.",
    );
  });

  it("goes by what its makers say when the app doesn't name a macOS version", async () => {
    const recent = setUp({ fails: "plutil" });
    expect(await installMacApp(SUNSHINE, signal, recent.deps)).toBe("installed");
    const old = setUp({ fails: "plutil", has: "14.6" });
    await expect(installMacApp(SUNSHINE, signal, old.deps)).rejects.toThrow(/needs macOS 15\.0/);
  });

  it("says when the release has nothing for this Mac", async () => {
    const { deps } = setUp();
    await expect(installMacApp(MOONLIGHT, signal, deps)).rejects.toThrow(
      /no download for this Mac/,
    );
  });

  it("compares versions by number", () => {
    expect(olderThan("15.2", "15.10")).toBe(true);
    expect(olderThan("15", "15.0")).toBe(false);
    expect(olderThan("27.2.1", "15.0")).toBe(false);
  });
});
