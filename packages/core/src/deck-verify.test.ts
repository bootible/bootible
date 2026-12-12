import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DeckConfig } from "./deck-config";
import { KEYBOARD_FIT_SCRIPT } from "./deck-keyboard-fit";
import { deckVerifyChecks, generateDeckVerify } from "./deck-verify";
import { parseVerifyOutput } from "./verify";

const CFG: Partial<DeckConfig> = {
  hostname: "VengeanceDeck",
  createSnapshot: true,
  flatpakApps: ["spotify", "chrome", "not-a-real-app"],
  defaultBrowser: "chrome",
  decky: { enabled: true, plugins: ["TabMaster"] },
  proton: { ge: true, protonUpQt: false, protontricks: false },
  ssh: { enabled: true, port: 22, authorizedKeys: ["ssh-ed25519 AAAAkey me@pc"] },
};

const ids = (cfg: Partial<DeckConfig>) => deckVerifyChecks(cfg).map((c) => c.id);

describe("deckVerifyChecks", () => {
  it("checks exactly what was chosen, skipping unknown app ids", () => {
    expect(ids(CFG)).toEqual([
      "receipt",
      "snapshot",
      "hostname",
      "flathub",
      "flatpak:spotify",
      "flatpak:chrome",
      "default-browser",
      "decky",
      "plugin:TabMaster",
      "proton-ge",
      "sshd",
      "ssh-keys",
      "keyboard-fit",
    ]);
  });

  it("adds checks for every optional feature that's switched on", () => {
    const all = ids({
      emudeck: true,
      sunshine: { enabled: true, user: "me", promptPass: true },
      rdp: true,
      tailscale: true,
      stickdeck: true,
      waydroid: true,
      staticIp: { iface: "wifi", ip: "10.0.0.5", prefix: 24 },
      ssh: { enabled: true, port: 2222, authorizedKeys: [], githubUser: "someone" },
      passwordManagers: { managers: ["bitwarden"], method: "distrobox" },
    });
    for (const id of [
      "emudeck",
      "flatpak:sunshine",
      "sunshine-creds",
      "sunshine-encoder",
      "rdp",
      "tailscale",
      "flatpak:trayscale",
      "stickdeck",
      "waydroid",
      "static-ip",
      "ssh-port",
      "ssh-github",
      "pm:bitwarden",
    ]) {
      expect(all).toContain(id);
    }
  });

  it("checks Decky Sunshine's root settings through the receipt (no sudo over SSH)", () => {
    const body = (plugins: string[]) =>
      deckVerifyChecks({ sunshine: { enabled: true }, decky: { enabled: true, plugins } }).find(
        (c) => c.id === "sunshine-encoder",
      )?.body ?? "";
    expect(body([])).toContain("encoder *= *vaapi");
    expect(body([])).not.toContain("Decky Sunshine");
    expect(body(["Decky Sunshine"])).toContain(
      "^ok   Sunshine streaming settings (Decky Sunshine)",
    );
  });

  // KRdp only runs inside the Plasma session; in Gaming Mode "not running" is
  // expected, not a fault.
  it("only requires Remote Desktop to be running while Desktop Mode is up", () => {
    const body = deckVerifyChecks({ rdp: true }).find((c) => c.id === "rdp")?.body ?? "";
    const gate = body.indexOf("pgrep -x kwin_wayland >/dev/null 2>&1 || return 0");
    expect(gate).toBeGreaterThan(-1);
    expect(body.indexOf("is-active")).toBeGreaterThan(gate);
    expect(body.indexOf("is-enabled")).toBeLessThan(gate);
  });

  it("checks the 1Password flatpak by its app id, not the .flatpakref URL", () => {
    const c = deckVerifyChecks({
      passwordManagers: { managers: ["1password"], method: "flatpak" },
    });
    expect(c.find((x) => x.id === "flatpak:1password")?.body).toContain(
      "com.onepassword.OnePassword",
    );
  });

  it("leaves out Decky plugins when Decky is off", () => {
    expect(ids({ decky: { enabled: false, plugins: ["TabMaster"] } })).not.toContain(
      "plugin:TabMaster",
    );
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

/** Build a fake $HOME that looks like a fully provisioned Deck for CFG, put
 *  stubs for flatpak/systemctl/xdg-mime/uname/python3 first on PATH, run the
 *  generated script, and parse what it reports. `fail` names a stub that should
 *  report failure (exit 1) instead. */
function runVerify(
  cfg: Partial<DeckConfig>,
  fail?: string,
  receipt = "ok   snapshot: /x\nDONE provision finished; 0 warning(s)\n",
  /** Extra files under the fake $HOME; realPython runs the script's python3
   *  bodies for real instead of stubbing them to pass. */
  opts: { files?: Record<string, string>; realPython?: boolean } = {},
) {
  if (!BASH) throw new Error("no bash");
  const root = mkdtempSync(join(tmpdir(), "bootible-verify-"));
  const home = join(root, "home");
  const bin = join(root, "bin");
  for (const d of [
    ".bootible",
    ".ssh",
    "homebrew/services",
    "homebrew/plugins/tabmaster",
    ".steam/root/compatibilitytools.d/GE-Proton9-1/proton",
  ])
    mkdirSync(join(home, d), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(home, ".bootible/receipt"), receipt);
  writeFileSync(
    join(home, ".ssh/authorized_keys"),
    "# Managed by bootible\nssh-ed25519 AAAAkey me@pc\n",
  );
  // MSYS bash only treats a file as executable (-x) when it starts with #!
  writeFileSync(join(home, "homebrew/services/PluginLoader"), "#!/bin/sh\n");
  chmodSync(join(home, "homebrew/services/PluginLoader"), 0o755);
  mkdirSync(join(home, ".local/share/bootible"), { recursive: true });
  writeFileSync(join(home, KEYBOARD_FIT_SCRIPT), "#!/bin/sh\n");
  chmodSync(join(home, KEYBOARD_FIT_SCRIPT), 0o755);
  for (const [path, body] of Object.entries(opts.files ?? {})) {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), body);
  }

  const stub = (name: string, body: string) => {
    const p = join(bin, name);
    writeFileSync(p, `#!/usr/bin/env bash\n${name === fail ? "exit 1" : body}\n`);
    chmodSync(p, 0o755);
  };
  stub("flatpak", 'case "$1" in remotes) echo flathub ;; esac; exit 0');
  stub("systemctl", "exit 0");
  stub("xdg-mime", "echo com.google.Chrome.desktop");
  stub("uname", "echo VengeanceDeck");
  if (!opts.realPython) stub("python3", "cat >/dev/null; exit 0");
  // /.snapshots is outside $HOME; point the check at a fake by stubbing ls.
  stub("ls", "exit 0");

  const script = join(root, "verify.sh");
  writeFileSync(script, generateDeckVerify(cfg));
  const r = spawnSync(BASH, [script], {
    encoding: "utf8",
    // USERPROFILE too: Windows Python's expanduser("~") reads it, not HOME.
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
    },
  });
  return { checks: parseVerifyOutput(r.stdout), root, stderr: r.stderr };
}

describe.skipIf(!BASH)("generateDeckVerify (executed under bash)", () => {
  it("is valid bash", () => {
    const root = mkdtempSync(join(tmpdir(), "bootible-verify-"));
    const f = join(root, "v.sh");
    writeFileSync(f, generateDeckVerify(CFG));
    expect(spawnSync(BASH as string, ["-n", f]).status).toBe(0);
  });

  it("reports every check as passing on a device that matches the config", () => {
    const { checks, stderr } = runVerify(CFG);
    expect(checks.map((c) => c.id)).toEqual(ids(CFG));
    const failed = checks.filter((c) => c.status !== "pass");
    expect(failed, stderr).toEqual([]);
  });

  it("fails each Flatpak check with a reason when the app isn't installed", () => {
    const { checks } = runVerify(CFG, "flatpak");
    const spotify = checks.find((c) => c.id === "flatpak:spotify");
    expect(spotify?.status).toBe("fail");
    expect(spotify?.detail).toBe("com.spotify.Client not installed");
    expect(checks.find((c) => c.id === "hostname")?.status).toBe("pass");
  });

  it("counts a run's warnings once (its own summary line is a WARN too)", () => {
    const { checks } = runVerify(
      CFG,
      undefined,
      "WARN plugin failed: Syncthing\nDONE provision finished; 1 warning(s)\nWARN 1 step(s) had warnings — see ~/.bootible/receipt\n",
    );
    expect(checks.find((c) => c.id === "receipt")).toMatchObject({
      status: "fail",
      detail: "1 warning(s), first: plugin failed: Syncthing",
    });
  });

  it("fails a plugin the last run failed to install, even though its folder is there", () => {
    const { checks } = runVerify(
      CFG,
      undefined,
      "WARN plugin failed: TabMaster\nDONE provision finished; 1 warning(s)\n",
    );
    expect(checks.find((c) => c.id === "plugin:TabMaster")).toMatchObject({
      status: "fail",
      detail: "the last setup run failed to install it, so it may be a mix of old and new files",
    });
  });

  it("fails a pre-release Decky Loader, which can run yet never load in Steam", () => {
    // A real Deck got v4.0.0-pre1 from Decky's piped installer; its service was
    // active, so the check passed while Decky was missing from Steam.
    const pre = runVerify(CFG, undefined, undefined, {
      files: { "homebrew/services/.loader.version": "v4.0.0-pre1" },
    });
    expect(pre.checks.find((c) => c.id === "decky")).toMatchObject({
      status: "fail",
      detail: "Decky Loader v4.0.0-pre1 is a pre-release, not the stable release",
    });
    const stable = runVerify(CFG, undefined, undefined, {
      files: { "homebrew/services/.loader.version": "v3.3.1" },
    });
    expect(stable.checks.find((c) => c.id === "decky")?.status).toBe("pass");
  });

  it("names the wrong hostname", () => {
    const { checks } = runVerify({ ...CFG, hostname: "OtherDeck" });
    expect(checks.find((c) => c.id === "hostname")).toMatchObject({
      status: "fail",
      detail: "hostname is VengeanceDeck",
    });
  });

  it("never executes a config value (a hostile plugin name stays data)", () => {
    const evil = "x'; touch PWNED; echo '";
    const { checks, root } = runVerify({ ...CFG, decky: { enabled: true, plugins: [evil] } });
    expect(existsSync(join(root, "home", "PWNED"))).toBe(false);
    expect(checks.find((c) => c.id === `plugin:${evil}`)).toBeDefined();
  });
});

const PYTHON = !!BASH && spawnSync(BASH, ["-c", "python3 -c 'import glob, json'"]).status === 0;

describe.skipIf(!PYTHON)("Decky plugin check (real python3)", () => {
  const ONLY = { decky: { enabled: true, plugins: ["Syncthing"] } };
  const PLUGIN = { "homebrew/plugins/decky-syncthing/plugin.json": '{"name": "Syncthing"}' };
  // The line Decky logs when a plugin's _main() raises (real Deck, 28 Nov).
  const CRASH =
    "future: <Task finished name='Task-1' coro=<Plugin._main() done, defined at /x/main.py:91> exception=PermissionError(13, 'Permission denied')>\n";
  const plugin = (files: Record<string, string>) =>
    runVerify(ONLY, undefined, undefined, { realPython: true, files }).checks.find(
      (c) => c.id === "plugin:Syncthing",
    );

  it("fails a plugin whose last start crashed, naming the error", () => {
    expect(
      plugin({ ...PLUGIN, "homebrew/logs/decky-syncthing/2026-11-28 07.33.07.log": CRASH }),
    ).toMatchObject({
      status: "fail",
      detail: "it crashed on its last start: PermissionError(13, 'Permission denied')",
    });
  });

  it("passes once a later start is clean, ignoring the plugin's own newer logs", () => {
    expect(
      plugin({
        ...PLUGIN,
        "homebrew/logs/decky-syncthing/2026-11-28 07.33.07.log": CRASH,
        "homebrew/logs/decky-syncthing/2026-11-28 07.45.00.log": "INFO started\n",
        "homebrew/logs/decky-syncthing/watchdog.log": CRASH,
      })?.status,
    ).toBe("pass");
  });

  // Present is not working: the store's Emuchievements 2.0.5 crashes Game Mode
  // on the current Steam client (real Deck, 3 and 11 Dec 2026).
  it("fails a plugin at a version known to be broken, and passes the fixed one", () => {
    const emu = (version: string) =>
      runVerify({ decky: { enabled: true, plugins: ["Emuchievements"] } }, undefined, undefined, {
        realPython: true,
        files: {
          "homebrew/plugins/Emuchievements/plugin.json": '{"name": "Emuchievements"}',
          "homebrew/plugins/Emuchievements/package.json": JSON.stringify({ version }),
        },
      }).checks.find((c) => c.id === "plugin:Emuchievements");
    expect(emu("2.0.5")).toMatchObject({
      status: "fail",
      detail:
        "version 2.0.5 is installed, which crashes Game Mode on the current Steam; run setup again for the fixed build",
    });
    expect(emu("2.0.14")?.status).toBe("pass");
  });

  // The store's Game Theme Music 1.7.1-1 does not load at all on the current
  // Steam client (real Deck, 11 Dec 2026); the fixed build sits in its own folder.
  it("says what is wrong with each broken version in its own words", () => {
    const music = (dir: string, version: string) =>
      runVerify({ decky: { enabled: true, plugins: ["Game Theme Music"] } }, undefined, undefined, {
        realPython: true,
        files: {
          [`homebrew/plugins/${dir}/plugin.json`]: '{"name": "Game Theme Music"}',
          [`homebrew/plugins/${dir}/package.json`]: JSON.stringify({ version }),
        },
      }).checks.find((c) => c.id === "plugin:Game Theme Music");
    expect(music("SDH-GameThemeMusic", "1.7.1-1")).toMatchObject({
      status: "fail",
      detail:
        "version 1.7.1-1 is installed, which does not load on the current Steam; run setup again for the fixed build",
    });
    expect(music("Game Theme Music", "1.8.2-1")?.status).toBe("pass");
  });

  // Steam can refuse a plugin that is installed and whose own start was clean:
  // Decky then writes this line to Steam's log (real Deck, 11 Dec 2026).
  describe("a plugin Steam could not load", () => {
    const STEAM_LOG = ".local/share/Steam/logs/cef_log.txt";
    const said = (text: string) =>
      `[5912:5912:1211/210716.187069:INFO:CONSOLE(1)] "%c Decky %c PluginLoader %c background: #16a085; color: black; background: #1abc9c; background: transparent; ${text}", source: https://steamloopback.host/library.js (1)\n`;
    const REFUSED = said(
      "Error loading plugin Game Theme Music (v1.7.1-1) TypeError: Cannot convert a Symbol value to a string",
    );
    const music = (version: string, log: string) =>
      runVerify({ decky: { enabled: true, plugins: ["Game Theme Music"] } }, undefined, undefined, {
        realPython: true,
        files: {
          "homebrew/plugins/Game Theme Music/plugin.json": '{"name": "Game Theme Music"}',
          "homebrew/plugins/Game Theme Music/package.json": JSON.stringify({ version }),
          [STEAM_LOG]: log,
        },
      }).checks.find((c) => c.id === "plugin:Game Theme Music");

    it("fails, with Steam's own reason", () => {
      expect(
        music("1.9.0", said("Error loading plugin Game Theme Music (v1.9.0) Boom")),
      ).toMatchObject({ status: "fail", detail: "Steam could not load it: Boom" });
    });

    it("passes when the line is about a version that is no longer installed", () => {
      expect(music("1.8.2-1", REFUSED)?.status).toBe("pass");
    });

    it("passes when Steam loaded it after the error", () => {
      const log = `${said("Error loading plugin Game Theme Music (v1.9.0) Boom")}${said("Loaded Game Theme Music")}`;
      expect(music("1.9.0", log)?.status).toBe("pass");
    });

    // Decky's own wording, from its plugin-loader.tsx (read 12 Dec 2026).
    it("passes on Decky's real load line, which carries the version and the time", () => {
      const log = `${said("Error loading plugin Game Theme Music (v1.9.0) Boom")}${said("Loaded Game Theme Music (v1.9.0) in 41.5ms")}`;
      expect(music("1.9.0", log)?.status).toBe("pass");
    });

    it("passes on the load line of a plugin with no version", () => {
      const log = `${said("Error loading plugin Game Theme Music (v1.9.0) Boom")}${said("Loaded Game Theme Music in 41.5ms")}`;
      expect(music("1.9.0", log)?.status).toBe("pass");
    });

    it("does not take Decky's count of loaded plugins for a load", () => {
      const log = `${said("Error loading plugin Game Theme Music (v1.9.0) Boom")}${said("Loaded 12 plugins in 800ms")}`;
      expect(music("1.9.0", log)?.status).toBe("fail");
    });

    it("does not take another plugin's real load line for this one's", () => {
      const log = `${said("Error loading plugin Game Theme Music (v1.9.0) Boom")}${said("Loaded Game Theme Music Extra (v2.0.0) in 12ms")}`;
      expect(music("1.9.0", log)?.status).toBe("fail");
    });

    it("does not take another plugin's lines for this one's", () => {
      const log = `${said("Error loading plugin Game Theme Music Extra (v1.9.0) Boom")}${said("Error loading plugin Game Theme Music (v1.9.0) Boom")}${said("Loaded Game Theme Music Extra")}`;
      expect(music("1.9.0", log)?.status).toBe("fail");
    });

    it("passes when Steam has no log to read", () => {
      expect(
        runVerify({ decky: { enabled: true, plugins: ["Syncthing"] } }, undefined, undefined, {
          realPython: true,
          files: PLUGIN,
        }).checks.find((c) => c.id === "plugin:Syncthing")?.status,
      ).toBe("pass");
    });
  });

  // A store zip can list a helper for the installer to download. Game Theme
  // Music came out without yt-dlp and Verify passed it (real Deck, 11 Dec 2026).
  it("fails a plugin missing a helper program it lists, and passes once it is there", () => {
    const dir = "homebrew/plugins/SDH-GameThemeMusic";
    const files = {
      [`${dir}/plugin.json`]: '{"name": "Game Theme Music"}',
      [`${dir}/package.json`]: JSON.stringify({
        version: "1.8.2-1",
        remote_binary: [{ name: "yt-dlp", url: "https://example.test/yt-dlp" }],
      }),
    };
    const music = (extra: Record<string, string>) =>
      runVerify({ decky: { enabled: true, plugins: ["Game Theme Music"] } }, undefined, undefined, {
        realPython: true,
        files: { ...files, ...extra },
      }).checks.find((c) => c.id === "plugin:Game Theme Music");
    expect(music({})).toMatchObject({
      status: "fail",
      detail: "its helper yt-dlp is missing, so it cannot work; run setup again to fetch it",
    });
    expect(music({ [`${dir}/bin/yt-dlp`]: "#!/bin/sh\n" })?.status).toBe("pass");
  });

  // The Deck never took a wallpaper: only Windows had the choice (11 Dec 2026).
  it("checks the Desktop Mode wallpaper is on the Deck and in use", () => {
    const image = ".local/share/wallpapers/bootible-wallpaper.png";
    const desktop = ".config/plasma-org.kde.plasma.desktop-appletsrc";
    const wallpaper = (files: Record<string, string>) =>
      runVerify({ wallpaperPath: "wallpaper.png" }, undefined, undefined, { files }).checks.find(
        (c) => c.id === "wallpaper",
      );
    expect(wallpaper({})).toMatchObject({ status: "fail", detail: "the image is not on the Deck" });
    expect(wallpaper({ [image]: "PNG", [desktop]: "Image=/usr/share/x.jpg\n" })).toMatchObject({
      status: "fail",
      detail:
        "the image is on the Deck but the desktop does not use it; run setup again from Desktop Mode",
    });
    expect(
      wallpaper({
        [image]: "PNG",
        [desktop]: "Image=file:///home/deck/.local/share/wallpapers/bootible-wallpaper.png\n",
      })?.status,
    ).toBe("pass");
    expect(runVerify({}).checks.some((c) => c.id === "wallpaper")).toBe(false);
  });

  // At the default 135% Steam drew its keyboard wider than the screen (12 Dec 2026).
  it("checks the keyboard fit is on the Deck and watching, unless it is switched off", () => {
    const fit = (fail?: string) => runVerify({}, fail).checks.find((c) => c.id === "keyboard-fit");
    expect(fit()?.status).toBe("pass");
    expect(fit("systemctl")).toMatchObject({
      status: "fail",
      detail: "its watcher is not turned on; run setup again",
    });
    expect(runVerify({ keyboardFit: false }).checks.some((c) => c.id === "keyboard-fit")).toBe(
      false,
    );
  });

  it("fails a plugin that isn't installed", () => {
    expect(plugin({})).toMatchObject({ status: "fail", detail: "not in ~/homebrew/plugins" });
  });
});
