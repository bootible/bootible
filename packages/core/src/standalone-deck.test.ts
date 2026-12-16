import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_DECK_CONFIG, type DeckConfig } from "./deck-config";
import { DECK_ASK, generateDeckProvision } from "./deck-provision";
import { describeDeckPlan, planLines } from "./plan-description";
import {
  NOTHING_CHANGED,
  NOTHING_YET,
  PRESS_A,
  PRESS_Y,
  type StandaloneOptions,
} from "./standalone";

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
  const end = script.indexOf("if ! bootible_ask");
  expect(end).toBeGreaterThan(0);
  return script.slice(0, end);
}

describe("generateDeckProvision without the standalone option", () => {
  it("is unchanged by the standalone work", () => {
    // Both changed on purpose on 7 December 2026: a Decky Loader and plugins
    // that are already on the Deck are now left as they are. And again on
    // 11 December 2026: a plugin whose store build is broken (Emuchievements
    // 2.0.5) is installed from a pinned fixed build, and a helper program a
    // plugin lists for the installer to download is downloaded. Game Theme Music
    // is pinned too, and a fixed build's differently named folder replaces the old.
    // And on 12 December 2026: the Steam keyboard fit is a new step, on by default,
    // and Proton-GE and StickDeck ask GitHub's API for their newest release only as a fallback.
    // And the port the device announces on moved from 50474 to 24474.
    // And on 16 December 2026: the closing lines say "your computer", not "your
    // PC", and name the app's "Find my device".
    expect(sha(generateDeckProvision({}))).toBe(
      "96209dc864267e6832ca6a5a76374fbc5d96e3aff86f63c3205c083ca396546d",
    );
    expect(sha(generateDeckProvision(full))).toBe(
      "6933b0df062b67ebff0be85ae004a65e0a91940fcf8d7a732a0db924a20e2956",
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

// The Deck's own A and B answer the question, beside the keyboard. Run for real,
// with the controller and the keyboard replaced by scripted stand-ins.
describe.skipIf(!BASH)("answering with the Deck's buttons (run by bash)", () => {
  const A = "80";
  const B = "20";
  const X = "40";
  // Each case: what each look at the controller's byte and at the keyboard finds, in
  // turn. "-" is no key; "enter" is the empty key Enter gives.
  const cases: Array<{ name: string; pads: string[]; keys?: string[]; want: boolean }> = [
    { name: "A is yes", pads: ["00", A], want: true },
    { name: "B is no", pads: ["00", B], want: false },
    { name: "a button already held is not an answer", pads: [A, A, "00", B], want: false },
    { name: "other buttons are not answers", pads: ["00", X, "00", A], want: true },
    { name: "Y is yes", pads: ["00"], keys: ["-", "y"], want: true },
    { name: "N is no", pads: ["00"], keys: ["-", "n"], want: false },
    { name: "Escape is no", pads: ["00"], keys: ["-", "esc"], want: false },
    {
      // Steam types Enter when A is pressed in Desktop Mode.
      name: "Enter and other keys are not answers",
      pads: ["00"],
      keys: ["-", "enter", "x", "y"],
      want: true,
    },
    {
      name: "a controller that stops answering leaves it to the keyboard",
      pads: ["00", ""],
      want: false,
    },
  ];
  const words = (list: string[]) => `(${list.map((w) => `'${w}'`).join(" ")})`;
  const harness = [
    "set -euo pipefail",
    DECK_ASK,
    // Past the end of a list, the last look repeats.
    "bootible_pad_byte() { local i=$PI; [ $i -lt ${#PADS[@]} ] || i=$((${#PADS[@]} - 1)); PI=$((PI + 1)); BOOTIBLE_PAD_HEX=${PADS[$i]}; }",
    "bootible_key_wait() { BOOTIBLE_KEY=''; }",
    "bootible_key() {",
    "  local k=-",
    "  [ $KI -ge ${#KEYS[@]} ] || k=${KEYS[$KI]}",
    "  KI=$((KI + 1)); TAKEN=$((TAKEN + 1)); BOOTIBLE_KEY=''",
    '  case "$k" in',
    "    -) return 1 ;;",
    "    enter) return 0 ;;",
    "    esc) BOOTIBLE_KEY=\"$(printf '\\033')\"; return 0 ;;",
    '    *) BOOTIBLE_KEY="$k"; return 0 ;;',
    "  esac",
    "}",
    ...cases.map(
      (c, i) =>
        `PADS=${words(c.pads)}; KEYS=${words(c.keys ?? ["-"])}; PI=0; KI=0; TAKEN=0; if bootible_ask /dev/stand-in < /dev/null; then echo "${i}=yes"; else echo "${i}=no"; fi`,
    ),
    // After A, the Enter that Steam types is taken before anything else is asked.
    "PADS=('00' '80'); KEYS=('-' '-' 'enter'); PI=0; KI=0; TAKEN=0; bootible_ask /dev/stand-in < /dev/null; echo \"taken=$TAKEN\"",
  ].join("\n");

  it("takes A or Y as yes and B, N or Escape as no", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-deck-ask-"));
    const file = join(dir, "ask.sh");
    writeFileSync(file, `${harness}\n`);
    const r = spawnSync(BASH as string, [file], { encoding: "utf8", timeout: 30_000 });
    expect(r.stderr).toBe("");
    cases.forEach((c, i) => {
      expect(r.stdout, c.name).toContain(`${i}=${c.want ? "yes" : "no"}`);
    });
    // Two looks for the press, then six more for what Steam typed.
    expect(r.stdout).toContain("taken=8");
  }, 40_000);

  it("asks for A only where the Deck's controller is found", () => {
    const s = generateDeckProvision(full, deck);
    expect(s).toContain(PRESS_A);
    expect(s).toContain(PRESS_Y);
    expect(s.indexOf('if [ -n "$BOOTIBLE_PAD" ]')).toBeLessThan(s.indexOf(PRESS_A));
    expect(s).toContain("HID_ID=0003:000028DE:00001205");
  });
});
