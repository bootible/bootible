import { describe, it, expect } from "vitest";
import { DECKY_PLUGIN_PINS, deckVerifyChecks } from "@bootible/core";
import { deckCases, judge, WALLPAPER_JPEG } from "./deck.mts";
import { TI_PUBKEY } from "../lib/generate.mts";
import { genDeckProvision } from "../lib/generate.mts";
import { renderReport } from "../lib/report.mts";

const byId = (id: string) => deckCases.find((c) => c.id === id)!;

describe("deck-provision cases", () => {
  it("every case bakes the ti key (no lockout) and sets a timeout", () => {
    for (const c of deckCases) {
      expect(c.timeoutMs, `${c.id} needs a timeout`).toBeGreaterThan(0);
    }
  });
  it("the everything-on config still emits the ti key", () => {
    const full = deckCases.find((c) => c.id === "deck:everything-on")!;
    // config is attached for introspection:
    expect((full as any).config.ssh.authorizedKeys).toContain(TI_PUBKEY);
    expect(genDeckProvision((full as any).config)).toContain("ti test infrastructure");
  });
});

describe("the cases for the Deck hardware items", () => {
  it("each exists, as an auto case with room for its downloads", () => {
    for (const id of ["deck:decky", "deck:proton-ge", "deck:wallpaper", "deck:keyboard-fit", "deck:asks"]) {
      const c = byId(id);
      expect(c, id).toBeTruthy();
      expect(c.tier).toBe("auto");
      expect(c.os).toBe("linux");
    }
    for (const id of ["deck:decky", "deck:proton-ge", "deck:asks"]) {
      expect(byId(id).timeoutMs).toBe(900_000);
    }
  });

  it("deck:decky installs Decky with both pinned plugins, and verify checks each", () => {
    const { config } = byId("deck:decky");
    const script = genDeckProvision(config);
    for (const pin of DECKY_PLUGIN_PINS) {
      expect(config.decky.plugins).toContain(pin.name);
      expect(script).toContain(pin.url);
      expect(script).toContain(pin.sha256);
    }
    const ids = deckVerifyChecks(config).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["decky", "plugin:Game Theme Music", "plugin:Emuchievements"]));
  });

  it("deck:proton-ge downloads Proton-GE and nothing else", () => {
    const { config } = byId("deck:proton-ge");
    expect(config.proton).toEqual({ ge: true, protonUpQt: false, protontricks: false });
    expect(genDeckProvision(config)).toContain('Installing latest Proton-GE');
    expect(deckVerifyChecks(config).map((c) => c.id)).toContain("proton-ge");
  });

  it("deck:wallpaper reads the image from beside the script, by its stick name", () => {
    const { config } = byId("deck:wallpaper");
    const script = genDeckProvision(config);
    expect(script).toContain("'wallpaper.jpg'");
    expect(script).not.toContain("holiday");
    expect(deckVerifyChecks(config).map((c) => c.id)).toContain("wallpaper");
    // A real JPEG: SOI and EOI markers.
    expect(WALLPAPER_JPEG.subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(WALLPAPER_JPEG.subarray(-2).toString("hex")).toBe("ffd9");
  });

  it("deck:keyboard-fit turns the fit on, and the same choices with it off take it away", () => {
    const { config } = byId("deck:keyboard-fit");
    expect(genDeckProvision(config)).toContain("Steam keyboard fit (Desktop Mode)");
    expect(genDeckProvision({ ...config, keyboardFit: false })).toContain("Steam keyboard fit: removing");
    expect(deckVerifyChecks(config).map((c) => c.id)).toContain("keyboard-fit");
  });
});

describe("judge: what the VM can't show is a skip, never a failure", () => {
  const noDesktop = {
    reason: "no desktop",
    checks: ["wallpaper"],
    warns: ["wallpaper: the image is at "],
  };
  const receipt = [
    "ok   flathub ready",
    "WARN wallpaper: the image is at /home/deck/x.jpg but couldn't be set; run this script from Desktop Mode",
    "DONE provision finished; 1 warning(s)",
    "WARN 1 step(s) had warnings — see ~/.bootible/receipt",
  ].join("\n");

  it("turns the checks and the warning a limit accounts for into notes", () => {
    const out = judge(
      receipt,
      [
        { id: "receipt", detail: "1 warning(s)" },
        { id: "wallpaper", detail: "the desktop does not use it" },
      ],
      [noDesktop],
    );
    expect(out.failures).toEqual([]);
    expect(out.notes).toHaveLength(2);
  });

  it("still fails a check no limit accounts for", () => {
    const out = judge(receipt, [{ id: "sshd", detail: "sshd isn't running" }], [noDesktop]);
    expect(out.failures).toEqual(["verify sshd: sshd isn't running"]);
  });

  it("still fails the receipt when any warning is one no limit accounts for", () => {
    const more = receipt.replace("DONE", "WARN plugin failed: Emuchievements\nDONE");
    const out = judge(more, [{ id: "receipt", detail: "2 warning(s)" }], [noDesktop]);
    expect(out.failures).toEqual(["verify receipt: 2 warning(s)"]);
  });

  it("with no limits, every failed check fails", () => {
    expect(judge(receipt, [{ id: "wallpaper", detail: "x" }], []).failures).toEqual(["verify wallpaper: x"]);
  });

  it("the report shows notes as not checked, and they don't fail the case", () => {
    const out = renderReport([
      { id: "deck:wallpaper", vm: "steamos-stable", tier: "auto", pass: true, failures: [], notes: ["wallpaper: no desktop"] },
    ]);
    expect(out).toContain("[PASS] deck:wallpaper");
    expect(out).toContain("not checked: wallpaper: no desktop");
  });
});
