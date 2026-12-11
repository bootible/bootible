import { describe, expect, it } from "vitest";
import { BEACON_PORT } from "./beacon";
import { buildDeckBundle } from "./deck-bundle";

describe("buildDeckBundle", () => {
  it("emits provision.sh, config.json and a README under bootible/", () => {
    const files = buildDeckBundle({});
    const paths = files.map((f) => f.path).sort();
    expect(paths).toEqual(["bootible/README.txt", "bootible/config.json", "bootible/provision.sh"]);
  });

  it("provision.sh is the generated runner; config.json round-trips the config", () => {
    const files = buildDeckBundle({ flatpakApps: ["discord"], emudeck: true });
    const sh = files.find((f) => f.path === "bootible/provision.sh");
    const json = files.find((f) => f.path === "bootible/config.json");
    expect(sh?.content).toContain("#!/usr/bin/env bash");
    expect(sh?.content).toContain("com.discordapp.Discord");
    const cfg = JSON.parse(json?.content ?? "{}");
    expect(cfg.flatpakApps).toContain("discord");
    expect(cfg.emudeck).toBe(true);
  });

  // Windows' Remote Desktop never prompts with KRdp: it sends an empty password
  // and the window opens black, then closes (real Deck, 30 Nov 2026).
  it("README tells Windows users to save the Deck login before Remote Desktop", () => {
    const readme = (cfg: Parameters<typeof buildDeckBundle>[0]) =>
      buildDeckBundle(cfg).find((f) => f.path === "bootible/README.txt")?.content ?? "";
    const on = readme({ rdp: true, hostname: "VengeanceDeck" });
    expect(on).toContain("cmdkey /generic:TERMSRV/VengeanceDeck /user:deck /pass");
    expect(on).toContain("mstsc /v:VengeanceDeck");
    expect(readme({ rdp: false })).not.toContain("cmdkey");
  });

  it("carries a profile's old VNC choice over to Remote Desktop", () => {
    const cfg = (input: object) =>
      JSON.parse(
        buildDeckBundle(input).find((f) => f.path === "bootible/config.json")?.content ?? "{}",
      );
    expect(cfg({ vnc: true }).rdp).toBe(true);
    expect(cfg({ vnc: true, rdp: false }).rdp).toBe(false);
    expect(cfg({}).rdp).toBe(false);
    expect(cfg({ vnc: true })).not.toHaveProperty("vnc");
  });

  it("README tailors the finish steps to what's enabled", () => {
    const withEmu = buildDeckBundle({ emudeck: true }).find(
      (f) => f.path === "bootible/README.txt",
    );
    expect(withEmu?.content).toContain("EmuDeck wizard");
    const noEmu = buildDeckBundle({ emudeck: false }).find((f) => f.path === "bootible/README.txt");
    expect(noEmu?.content).not.toContain("EmuDeck wizard");
  });

  it("points at the BOOTIBLE partition in the run instructions", () => {
    const readme = buildDeckBundle({}).find((f) => f.path === "bootible/README.txt");
    expect(readme?.content).toContain("/run/media/*/BOOTIBLE/bootible/provision.sh");
  });

  it("sets a password before running the script (it needs sudo)", () => {
    const text = buildDeckBundle({}).find((f) => f.path === "bootible/README.txt")?.content ?? "";
    expect(text.indexOf("passwd")).toBeGreaterThan(-1);
    expect(text.indexOf("passwd")).toBeLessThan(text.indexOf("provision.sh"));
  });

  it("explains the Desktop Mode keyboard and the scaling fix for it being cut off", () => {
    const text = buildDeckBundle({}).find((f) => f.path === "bootible/README.txt")?.content ?? "";
    expect(text).toContain("Steam + X");
    expect(text).toContain("135%");
  });

  it("threads a buildId into the beacon and config.json", () => {
    const files = buildDeckBundle({ buildId: "feedface" });
    const sh = files.find((f) => f.path === "bootible/provision.sh");
    const json = files.find((f) => f.path === "bootible/config.json");
    expect(sh?.content).toContain("'feedface'"); // beacon broadcasts this token
    expect(sh?.content).toContain(String(BEACON_PORT));
    expect(JSON.parse(json?.content ?? "{}").buildId).toBe("feedface");
  });

  // The Deck never took a wallpaper: only Windows had the choice (Gavin, 11 Dec 2026).
  describe("with a Desktop Mode wallpaper picked", () => {
    const picked = "C:\\Users\\someone\\Pictures\\My Deck.PNG";
    const files = buildDeckBundle({ wallpaperPath: picked });

    it("carries the image beside provision.sh, copied as it is", () => {
      expect(files.find((f) => f.path === "bootible/wallpaper.png")).toMatchObject({
        copyFrom: picked,
        content: "",
      });
    });

    it("names the image by its file name on the stick, never the PC's path", () => {
      const json = files.find((f) => f.path === "bootible/config.json")?.content ?? "{}";
      expect(JSON.parse(json).wallpaperPath).toBe("wallpaper.png");
      for (const f of files) expect(f.content).not.toContain("someone");
    });

    it("has the script set it", () => {
      const sh = files.find((f) => f.path === "bootible/provision.sh")?.content ?? "";
      expect(sh).toContain("plasma-apply-wallpaperimage");
      expect(sh).toContain("'wallpaper.png'");
    });

    it("adds no file and no step when none is picked", () => {
      const plain = buildDeckBundle({});
      expect(plain.map((f) => f.path)).toEqual([
        "bootible/provision.sh",
        "bootible/config.json",
        "bootible/README.txt",
      ]);
      expect(plain[0]?.content).not.toContain("wallpaper");
    });

    it("falls back to .jpg for an extension the desktop cannot show", () => {
      expect(buildDeckBundle({ wallpaperPath: "/x/pic.heic$(id)" }).at(-1)?.path).toBe(
        "bootible/wallpaper.jpg",
      );
    });
  });

  it("omits the beacon when no buildId is set (hand-built carrier)", () => {
    const sh = buildDeckBundle({}).find((f) => f.path === "bootible/provision.sh");
    expect(sh?.content).not.toContain(String(BEACON_PORT));
  });
});
