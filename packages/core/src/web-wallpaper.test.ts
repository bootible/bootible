import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_DECK_CONFIG } from "./deck-config";
import { generateDeckProvision } from "./deck-provision";
import { generateDeckVerify } from "./deck-verify";
import { planLines } from "./plan-description";
import type { DeviceEntry } from "./registry";
import { buildDeckSetup } from "./web-setup";

// A script made on bootible.dev is one file, so its Desktop Mode wallpaper is
// carried inside it (Gavin, 12 Dec 2026). The app's stick carries a file instead.

const deck: DeviceEntry = {
  id: "steamdeck",
  name: "Steam Deck",
  provisioning_models: ["on-device"],
  os: "steamos",
};

/** Long enough to wrap over several lines of the script. */
const PICTURE = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from(Array.from({ length: 400 }, (_, i) => (i * 37) % 256)),
]);
const BASE64 = PICTURE.toString("base64");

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

describe("a Deck script made on the web, with a wallpaper", () => {
  const file = buildDeckSetup(
    { ...DEFAULT_DECK_CONFIG, wallpaperPath: "C:\\Users\\someone\\Pictures\\holiday.png" },
    deck,
    "12 December 2026",
    BASE64,
  );

  it("carries the picture inside the one file, and says so in the list", () => {
    expect(file.content).toContain("<<'BOOTIBLE_WALLPAPER'");
    expect(file.content.replace(/\n/g, "")).toContain(BASE64);
    expect(planLines(file.plan).join("\n")).toContain("Your Desktop Mode wallpaper");
  });

  it("keeps the path on the other computer out of the file", () => {
    expect(file.content).not.toContain("someone");
    expect(file.content).not.toContain("holiday");
  });

  it("keeps every line of the picture short enough for any editor", () => {
    const start = file.content.indexOf("<<'BOOTIBLE_WALLPAPER'");
    const end = file.content.indexOf("\nBOOTIBLE_WALLPAPER\n", start);
    const lines = file.content.slice(start, end).split("\n").slice(1);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line).toMatch(/^[A-Za-z0-9+/=]{1,76}$/);
  });

  it("saves the name Verify looks for", () => {
    const manifest =
      /printf '%s' '([A-Za-z0-9+/=]+)' \| base64 -d > "\$BOOTIBLE_DIR\/build\.json"/.exec(
        file.content,
      )?.[1];
    const saved = JSON.parse(Buffer.from(manifest ?? "", "base64").toString("utf8"));
    expect(saved.deck.wallpaperPath).toBe("wallpaper.jpg");
    expect(generateDeckVerify(saved.deck)).toContain("bootible-wallpaper.jpg");
  });

  it("sets no wallpaper when no picture was chosen, whatever the choices say", () => {
    const none = buildDeckSetup(
      { ...DEFAULT_DECK_CONFIG, wallpaperPath: "wallpaper.png" },
      deck,
      "12 December 2026",
    );
    expect(none.content).not.toContain("wallpaper");
    expect(planLines(none.plan).join("\n")).not.toContain("wallpaper");
  });

  it("refuses text that is not base64, which could end the picture early", () => {
    for (const bad of ["abc\nBOOTIBLE_WALLPAPER\nid", "$(id)", "ab cd", " "]) {
      expect(() => buildDeckSetup(DEFAULT_DECK_CONFIG, deck, "today", bad)).toThrow("not base64");
    }
  });
});

describe.skipIf(!BASH)("the carried wallpaper (executed under bash)", () => {
  const script = generateDeckProvision(
    {},
    { detect: undefined, deviceName: "Steam Deck", madeOn: "12 December 2026" },
    BASE64,
  );
  const start = script.indexOf('say "Desktop wallpaper"');
  const endMarker = 'from Desktop Mode"\nfi';
  const block = script.slice(start, script.indexOf(endMarker, start) + endMarker.length);

  function run(desktop: boolean) {
    const root = mkdtempSync(join(tmpdir(), "bootible-web-wallpaper-"));
    const home = join(root, "home");
    const bin = join(root, "bin");
    mkdirSync(home);
    mkdirSync(bin);
    const trace = join(root, "trace").replace(/\\/g, "/");
    writeFileSync(trace, "");
    const tool = join(bin, "plasma-apply-wallpaperimage");
    writeFileSync(
      tool,
      `#!/usr/bin/env bash\necho "apply $*" >> "${trace}"; exit ${desktop ? 0 : 1}\n`,
    );
    chmodSync(tool, 0o755);
    const file = join(root, "block.sh");
    writeFileSync(
      file,
      `say() { echo "SAY $*"; }\nok() { echo "OK $*"; }\nwarn() { echo "WARN $*"; }\n${block}\n`,
    );
    const out = spawnSync(BASH as string, [file], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}` },
    }).stdout;
    const onDeck = join(home, ".local/share/wallpapers/bootible-wallpaper.jpg");
    return { out, onDeck, ran: readFileSync(trace, "utf8") };
  }

  it("is there to run", () => {
    expect(start).toBeGreaterThan(-1);
  });

  it("writes the picture onto the Deck byte for byte and sets it", () => {
    const { out, onDeck, ran } = run(true);
    expect(out).toContain("OK wallpaper set (Desktop Mode)");
    expect(readFileSync(onDeck).equals(PICTURE)).toBe(true);
    expect(ran).toMatch(/^apply .*\.local\/share\/wallpapers\/bootible-wallpaper\.jpg$/m);
  });

  it("warns, keeping the picture, when the desktop is not running", () => {
    const { out, onDeck } = run(false);
    expect(out).toContain("WARN wallpaper: the image is at");
    expect(out).toContain("run this script from Desktop Mode");
    expect(existsSync(onDeck)).toBe(true);
  });
});
