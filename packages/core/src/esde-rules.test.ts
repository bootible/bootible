import { describe, expect, it } from "vitest";
import {
  ESDE_FORKS,
  ESDE_PROBE,
  esdeRulesHold,
  esdeRulesLines,
  esdeRulesPath,
  parseEsde,
} from "./esde-rules";

/** What `cmd package resolve-activity --brief -n` prints for one that is there
 *  (read off an AYN Thor, Android 13). */
const resolved = (component: string) =>
  `priority=0 preferredOrder=0 match=0x0 specificIndex=-1 isDefault=false\n${component}`;

describe("parseEsde", () => {
  it("reads ES-DE's folder and the EmuDeck builds the device has", () => {
    const out = [
      "dir=/sdcard/ES-DE",
      resolved("emudeck.retroarch/com.retroarch.browser.retroactivity.RetroActivityFuture"),
      "No activity found",
      // The device may cut the class short when it sits under the package.
      resolved("emudeck.cemu.cemu/.emulation.EmulationActivity"),
    ].join("\n");
    expect(parseEsde(out)).toEqual({
      dir: "/sdcard/ES-DE",
      rules: { kind: "none" },
      forks: ["RETROARCH", "CEMU"],
    });
  });

  it("finds nothing on a device with neither", () => {
    // What an AYN Thor with neither printed for the probe.
    expect(parseEsde("No activity found\nNo activity found\nNo activity found\n")).toEqual({
      dir: "",
      rules: { kind: "none" },
      forks: [],
    });
  });

  it("is not fooled by the ordinary build of the same emulator", () => {
    const out = `dir=/sdcard/ES-DE\n${resolved("com.retroarch.aarch64/com.retroarch.browser.retroactivity.RetroActivityFuture")}`;
    expect(parseEsde(out).forks).toEqual([]);
  });

  it("tells bootible's rules file from one of the person's own", () => {
    expect(parseEsde("dir=/sdcard/ES-DE\nown\n").rules).toEqual({ kind: "own", names: [] });
    // The EmuDeck builds the person's own file names, in bootible's order.
    expect(parseEsde("dir=/sdcard/ES-DE\nown\nnames=CEMU\nnames=RETROARCH\n").rules).toEqual({
      kind: "own",
      names: ["RETROARCH", "CEMU"],
    });
    const [, mark] = esdeRulesLines(["RETROARCH", "DOLPHIN"]);
    expect(parseEsde(`dir=/sdcard/ES-DE\n${mark}\n`).rules).toEqual({
      kind: "bootible",
      holds: "RETROARCH DOLPHIN",
    });
  });
});

describe("esdeRulesLines", () => {
  it("puts EmuDeck's build first and keeps the entries ES-DE ships with", () => {
    const text = esdeRulesLines(["DOLPHIN"]).join("\n");
    expect(text).toContain('<emulator name="DOLPHIN">');
    expect(text.indexOf("emudeck.dolphinemu.dolphinemu/")).toBeGreaterThan(0);
    expect(text.indexOf("emudeck.dolphinemu.dolphinemu/")).toBeLessThan(
      text.indexOf("<entry>org.dolphinemu.dolphinemu/.ui.main.TvMainActivity</entry>"),
    );
    expect(text).not.toContain("RETROARCH");
    expect(text.startsWith('<?xml version="1.0"?>')).toBe(true);
    expect(text.endsWith("</ruleList>")).toBe(true);
  });

  it("holds no single quote, so each line can sit inside single quotes", () => {
    const all = esdeRulesLines(ESDE_FORKS.map((f) => f.emulator));
    expect(all.join("\n")).not.toContain("'");
    expect(ESDE_PROBE).toContain("emudeck.cemu.cemu/info.cemu.cemu.emulation.EmulationActivity");
  });

  it("marks the file with what it holds, read back the same way", () => {
    const emulators = ["RETROARCH", "CEMU"];
    const [, mark] = esdeRulesLines(emulators);
    const facts = parseEsde(`dir=/sdcard/ES-DE\n${mark}\n`);
    expect(esdeRulesHold(facts, emulators)).toBe(true);
    expect(esdeRulesHold(facts, ["RETROARCH"])).toBe(false);
    expect(esdeRulesHold(parseEsde("dir=/sdcard/ES-DE\nown\n"), emulators)).toBe(false);
  });

  it("goes in ES-DE's folder for the person's own rules", () => {
    expect(esdeRulesPath("/storage/1A2B-3C4D/ES-DE")).toBe(
      "/storage/1A2B-3C4D/ES-DE/custom_systems/es_find_rules.xml",
    );
  });
});
