import { afterEach, describe, expect, it, vi } from "vitest";
import { installHostStreaming } from "./host";
import { jobs } from "./jobs";
import { InstallRefused } from "./mac-apps";

const calls = vi.hoisted(() => [] as string[][]);
const answer = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock("node:child_process", () => ({
  execFile: (cmd: string, args: string[], _o: unknown, done: (...a: unknown[]) => void) => {
    calls.push([cmd, ...args]);
    done(answer.error, "", "");
  },
}));

const both = { sunshine: true, moonlight: true };

afterEach(() => {
  calls.length = 0;
  answer.error = null;
});

describe("installing the streaming apps on this computer", () => {
  it("uses winget on Windows, where already installed is fine", async () => {
    answer.error = Object.assign(new Error("no upgrade"), { code: -1978335189 });
    const r = await installHostStreaming({ sunshine: true }, "windows");
    expect(r).toEqual({ ok: true, output: "Sunshine (server): already installed" });
    expect(calls[0]?.slice(0, 4)).toEqual(["winget", "install", "--id", "LizardByte.Sunshine"]);
  });

  it("installs the Mac's own apps on a Mac and says what Sunshine needs next", async () => {
    const asked: string[] = [];
    const r = await installHostStreaming(both, "mac", async (app) => {
      asked.push(app);
      return "installed";
    });
    expect(asked).toEqual(["Sunshine", "Moonlight"]);
    expect(r.ok).toBe(true);
    expect(r.output).toBe("Sunshine (server): installed\nMoonlight (client): installed");
    const steps = r.next?.steps.join("\n");
    expect(steps).toMatch(/screen recording.*Quit & Reopen.*username and password.*PIN/s);
    expect(r.next?.page.url).toBe("https://localhost:47990");
  });

  it("gives no Sunshine steps when it was already installed, or only Moonlight was", async () => {
    const had = await installHostStreaming(both, "mac", async () => "already-installed");
    expect(had).not.toHaveProperty("next");
    const only = await installHostStreaming({ moonlight: true }, "mac", async () => "installed");
    expect(only).not.toHaveProperty("next");
  });

  it("uses Flathub for Moonlight on Linux and never winget", async () => {
    const r = await installHostStreaming(both, "linux");
    expect(calls.map((c) => c[0])).toEqual(["flatpak", "flatpak"]);
    expect(calls[1]).toContain("com.moonlight_stream.Moonlight");
    expect(r.ok).toBe(false);
    expect(r.output).toMatch(/Sunshine needs the package made for your Linux distribution/);
    expect(r.output).toMatch(/Moonlight \(client\): installed/);
  });

  it("gives a refusal's own reason, and still installs the other app", async () => {
    const r = await installHostStreaming(both, "mac", async (app) => {
      if (app === "Sunshine") throw new InstallRefused("Sunshine needs macOS 15.0 or newer.");
      return "already-installed";
    });
    expect(r.error?.message).toBe("Sunshine needs macOS 15.0 or newer.");
    expect(r.output).toMatch(/Moonlight \(client\): already installed/);
  });

  it("stops when it is cancelled, without calling it a failure", async () => {
    const r = await installHostStreaming(both, "mac", async () => {
      await jobs.cancelAll();
      throw new Error("aborted");
    });
    expect(r.error).toBeUndefined();
    expect(r.output.match(/not installed \(cancelled\)/g)).toHaveLength(2);
  });
});
