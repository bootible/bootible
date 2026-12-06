import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_DECK_CONFIG, type DeckConfig } from "./deck-config";
import { generateDeckProvision } from "./deck-provision";
import { describeDeckPlan, planLines } from "./plan-description";
import { NOTHING_CHANGED, NOTHING_YET, PRESS_Y, type StandaloneOptions } from "./standalone";

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

const full: Partial<DeckConfig> = {
  ...DEFAULT_DECK_CONFIG,
  buildId: "fixture",
  hostname: "deck",
  flatpakApps: ["flatseal", "discord", "firefox"],
  defaultBrowser: "firefox",
  decky: { enabled: true, plugins: ["PowerTools"] },
  proton: { ge: true, protonUpQt: true, protontricks: false },
  ssh: { enabled: true, port: 22, authorizedKeys: ["ssh-ed25519 AAAA one"] },
  sunshine: { enabled: true, user: "deck", promptPass: true },
};

const deck: StandaloneOptions = {
  deviceName: "Steam Deck",
  detect: undefined,
  madeOn: "5 December 2026",
};

/** Everything before the key is read and accepted. */
function beforeYes(script: string): string {
  const end = script.indexOf("y|Y)");
  expect(end).toBeGreaterThan(0);
  return script.slice(0, end);
}

describe("generateDeckProvision without the standalone option", () => {
  it("is unchanged by the standalone work", () => {
    // Both changed on purpose on 7 December 2026: a Decky Loader and plugins
    // that are already on the Deck are now left as they are.
    expect(sha(generateDeckProvision({}))).toBe(
      "125dccaab1d4e7eca549c35c6ecbb38d8953c31faf9e76767063e0f949b38aea",
    );
    expect(sha(generateDeckProvision(full))).toBe(
      "6eb6bda43702ffb22ab10bf5e59cf87a666dd7c1b7a3bd5f167b250a4dfda16b",
    );
  });
});

describe("generateDeckProvision, standalone", () => {
  const script = generateDeckProvision(full, deck);

  it("previews exactly the plan, then asks once, from the terminal", () => {
    const head = beforeYes(script);
    const lines = planLines(describeDeckPlan(full));
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) expect(head, line).toContain(`'${line}'`);
    expect(head).toContain(NOTHING_YET);
    expect(head).toContain(PRESS_Y);
    expect(head).toContain("Made on bootible.dev, 5 December 2026");
    expect(head).toMatch(/read [^\n]*< \/dev\/tty/);
    expect(script).toContain(NOTHING_CHANGED);
  });

  it("changes nothing before the Y", () => {
    const head = beforeYes(script);
    for (const writer of ["mkdir", "tee", "exec >", "sudo", "flatpak", "hostnamectl", ": >"]) {
      expect(head, writer).not.toContain(writer);
    }
  });

  it("stops when there is no terminal to ask in", () => {
    const head = beforeYes(script);
    expect(head).toMatch(/\/dev\/tty[\s\S]{0,200}exit 1/);
  });

  it("checks for SteamOS and stops on anything else", () => {
    const head = beforeYes(script);
    expect(head).toContain("ID=steamos");
    expect(head).toContain("This script was made for a Steam Deck. This does not look like one.");
    expect(head.indexOf("does not look like one")).toBeLessThan(head.indexOf(PRESS_Y));
  });

  it("sends nothing out, and closes on a key", () => {
    expect(script).not.toContain("beacon");
    expect(script).not.toContain("SO_BROADCAST");
    expect(script.trimEnd().split("\n").slice(-3).join("\n")).toContain("/dev/tty");
  });

  it("keeps a hostile name literal", () => {
    const name = "Kieran's $(reboot) `Deck`";
    const s = generateDeckProvision(
      { ...DEFAULT_DECK_CONFIG, hostname: name },
      { ...deck, deviceName: name },
    );
    expect(s).toContain("'This script was made for a Kieran'\\''s $(reboot) `Deck`.");
    expect(beforeYes(s)).not.toMatch(/"[^"\n]*reboot/);
  });

  it("removes itself afterwards only when it carries a password", () => {
    expect(script).not.toContain('rm -f -- "$BOOTIBLE_SELF"');
    const s = generateDeckProvision(
      { ...full, sunshine: { enabled: true, user: "deck", pass: "hunter2hunter2" } },
      deck,
    );
    expect(s).toContain('rm -f -- "$BOOTIBLE_SELF"');
  });
});

function bashPath(): string | null {
  for (const cmd of ["bash", "C:/Program Files/Git/bin/bash.exe"]) {
    try {
      execFileSync(cmd, ["-c", "exit 0"], { stdio: "ignore" });
      return cmd;
    } catch {}
  }
  return null;
}
const BASH = bashPath();

// Skipped where there is no bash to run it with.
describe.skipIf(!BASH)("generateDeckProvision, standalone (run by bash)", () => {
  const dir = mkdtempSync(join(tmpdir(), "bootible-standalone-deck-"));
  const file = join(dir, "bootible-setup.sh");
  writeFileSync(file, generateDeckProvision(full, deck));

  it("has no syntax errors", () => {
    const r = spawnSync(BASH as string, ["-n", file], { encoding: "utf8", timeout: 30_000 });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  }, 40_000);

  // The machine running the tests is not SteamOS, so the device check is what stops it.
  it.skipIf(existsSync("/etc/os-release"))(
    "stops on a machine that is not the device, having written nothing",
    () => {
      const home = mkdtempSync(join(tmpdir(), "bootible-home-"));
      const r = spawnSync(BASH as string, [file], {
        encoding: "utf8",
        timeout: 30_000,
        env: { ...process.env, HOME: home },
      });
      expect(r.status).toBe(1);
      expect(r.stdout).toContain("This does not look like one.");
      expect(r.stdout).toContain(NOTHING_CHANGED);
      expect(existsSync(join(home, ".bootible"))).toBe(false);
    },
    40_000,
  );
});
