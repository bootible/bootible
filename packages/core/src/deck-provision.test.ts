import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
import { BEACON_PORT } from "./beacon";
import { DECKY_PLUGIN_PINS, flatpakRefs } from "./deck-apps";
import { generateDeckProvision, ZIP_MODES_PY } from "./deck-provision";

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

describe.skipIf(!BASH)("Decky Loader install (executed under bash)", () => {
  // Decky's installer picks stable or pre-release from its own file name; piped
  // into sh it re-ran itself through sudo and installed v4.0.0-pre1 on a real
  // Deck, which never loaded in Steam.
  it("runs the installer as root from a file named install_release.sh, on the stable channel", () => {
    const s = generateDeckProvision({ decky: { enabled: true, plugins: [] } });
    expect(s).not.toMatch(/install_release\.sh \| *(ba)?sh/);
    const start = s.indexOf('DECKY_TMP="$(mktemp -d)"');
    const end = s.indexOf("esac", start) + "esac".length;
    const block = s.slice(start, end);

    const root = mkdtempSync(join(tmpdir(), "bootible-decky-"));
    const home = join(root, "home");
    const bin = join(root, "bin");
    mkdirSync(join(home, "homebrew/settings"), { recursive: true });
    mkdirSync(join(home, "homebrew/services"), { recursive: true });
    mkdirSync(bin);
    // A re-run over the broken install: pre-release channel and version.
    writeFileSync(join(home, "homebrew/settings/loader.json"), '{\n    "branch": 1\n}\n');
    writeFileSync(join(home, "homebrew/services/.loader.version"), "v4.0.0-pre1");
    const trace = join(root, "trace").replace(/\\/g, "/");
    const tool = (name: string, body: string) => {
      writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    };
    // The "download" is an installer that records the name it runs under.
    tool(
      "curl",
      `out=""; prev=""; for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
printf '%s\\n' 'echo "installer: $(basename "$0")" >> "${trace}"' > "$out"`,
    );
    tool("sudo", `echo "sudo $1" >> "${trace}"; "$@"`);
    tool("systemctl", `echo "systemctl $*" >> "${trace}"`);
    const script = join(root, "decky.sh");
    writeFileSync(script, `warn() { echo "WARN $*"; }\n${block}\n`);
    const r = spawnSync(BASH as string, [script], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}` },
    });

    const ran = readFileSync(trace, "utf8");
    expect(ran).toContain("sudo bash");
    expect(ran).toContain("installer: install_release.sh");
    // Decky writes its in-memory settings back on any change, so it must be
    // stopped before the channel is edited (seen on the Deck: branch reverted).
    const stop = ran.indexOf("systemctl stop plugin_loader");
    expect(stop).toBeGreaterThan(-1);
    expect(stop).toBeLessThan(ran.indexOf("sudo sed"));
    expect(readFileSync(join(home, "homebrew/settings/loader.json"), "utf8")).toContain(
      '"branch": 0',
    );
    // The stub left the pre-release in place, so the run says so.
    expect(r.stdout).toContain(
      "WARN Decky Loader v4.0.0-pre1 is a pre-release, not the stable release",
    );
  });
});

/** A temp HOME + stub bin dir, a trace file the stubs append to, and a runner. */
function sandbox(prefix: string) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const home = join(root, "home");
  const bin = join(root, "bin");
  mkdirSync(home, { recursive: true });
  mkdirSync(bin);
  const trace = join(root, "trace").replace(/\\/g, "/");
  writeFileSync(trace, "");
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const run = (block: string) => {
    const script = join(root, "block.sh");
    writeFileSync(script, `ok() { echo "OK $*"; }\nwarn() { echo "WARN $*"; }\n${block}\n`);
    return spawnSync(BASH as string, [script], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, USER: "deck", PATH: `${bin}:${process.env.PATH ?? ""}` },
    });
  };
  return { root, home, bin, trace, tool, run };
}

/** The slice of the generated script from `start` through the end of `endMarker`. */
function slice(s: string, start: string, endMarker: string): string {
  const a = s.indexOf(start);
  const b = s.indexOf(endMarker, a);
  expect(a, `start marker ${start}`).toBeGreaterThan(-1);
  expect(b, `end marker ${endMarker}`).toBeGreaterThan(a);
  return s.slice(a, b + endMarker.length);
}

// A run on a Deck that already had Decky reinstalled it and restarted the loader,
// which stops every plugin for a moment (7 Dec, real Deck: Sunshine with it).
describe.skipIf(!BASH)("Decky already on the Deck (executed under bash)", () => {
  function deckWithDecky(plugins: Record<string, string>) {
    const sb = sandbox("bootible-decky-have-");
    mkdirSync(join(sb.home, "homebrew/services"), { recursive: true });
    mkdirSync(join(sb.home, "homebrew/settings"), { recursive: true });
    mkdirSync(join(sb.home, ".bootible"), { recursive: true });
    writeFileSync(join(sb.home, "homebrew/services/PluginLoader"), "#!/bin/sh\n");
    writeFileSync(join(sb.home, "homebrew/services/.loader.version"), "v3.3.1");
    writeFileSync(join(sb.home, "homebrew/settings/loader.json"), '{\n    "branch": 0\n}\n');
    for (const [dir, name] of Object.entries(plugins)) {
      mkdirSync(join(sb.home, "homebrew/plugins", dir), { recursive: true });
      writeFileSync(
        join(sb.home, "homebrew/plugins", dir, "plugin.json"),
        JSON.stringify({ name }),
      );
    }
    sb.tool("sudo", `echo "sudo $*" >> "${sb.trace}"; "$@"`);
    sb.tool("systemctl", `echo "systemctl $*" >> "${sb.trace}"`);
    sb.tool("curl", `echo "curl $*" >> "${sb.trace}"; echo '[]'`);
    return sb;
  }
  const pluginBlock = (s: string) =>
    `BOOTIBLE_DIR="$HOME/.bootible"\n${slice(
      s,
      'DECKY_FAILED="$BOOTIBLE_DIR/plugins-failed"',
      "sudo systemctl restart plugin_loader 2>/dev/null || true\nfi",
    )}`;

  it("leaves a stable Decky Loader as it is", () => {
    const s = generateDeckProvision({ decky: { enabled: true, plugins: [] } });
    const sb = deckWithDecky({});
    const r = sb.run(slice(s, 'DECKY_KEEP=""', "esac"));
    expect(r.stdout).toContain("OK Decky Loader v3.3.1 is already installed; left as it is");
    const ran = readFileSync(sb.trace, "utf8");
    expect(ran).not.toContain("curl");
    expect(ran).not.toContain("sudo bash");
    expect(ran).not.toContain("systemctl stop");
  });

  it("keeps the loader running when every chosen plugin is already there", () => {
    const s = generateDeckProvision({
      decky: { enabled: true, plugins: ["PowerTools", "TabMaster"] },
    });
    const sb = deckWithDecky({ PowerTools: "PowerTools", tabmaster: "TabMaster" });
    const r = sb.run(pluginBlock(s));
    expect(r.stdout).toContain("OK plugin: PowerTools is already installed; left as it is");
    expect(r.stdout).toContain("OK plugin: TabMaster is already installed; left as it is");
    expect(readFileSync(sb.trace, "utf8")).toBe("");
  });

  // A failed install can leave a plugin half overwritten, so it is not "there".
  it("installs a plugin again when the last run failed on it", () => {
    const s = generateDeckProvision({
      decky: { enabled: true, plugins: ["PowerTools", "TabMaster"] },
    });
    const sb = deckWithDecky({ PowerTools: "PowerTools", tabmaster: "TabMaster" });
    writeFileSync(join(sb.home, ".bootible/plugins-failed"), "TabMaster\n");
    const r = sb.run(pluginBlock(s));
    expect(r.stdout).toContain("OK plugin: PowerTools is already installed; left as it is");
    expect(r.stdout).not.toContain("TabMaster is already installed");
    const ran = readFileSync(sb.trace, "utf8");
    expect(ran).toContain("sudo systemctl stop plugin_loader");
    expect(ran).toContain("curl -fsSL https://plugins.deckbrew.xyz/plugins");
    expect(ran).toContain("sudo systemctl restart plugin_loader");
  });

  // A store zip can list a helper program for the installer to download instead
  // of carrying it. Game Theme Music came out without yt-dlp (real Deck, 11 Dec).
  describe("a plugin that lists a helper program to download", () => {
    const script = generateDeckProvision({
      decky: { enabled: true, plugins: ["Game Theme Music"] },
    });
    const HELPER = "#!/bin/sh\necho helper\n";
    const sha = createHash("sha256").update(HELPER).digest("hex");
    const pkg = (sha256hash: string) =>
      JSON.stringify({
        remote_binary: [{ name: "yt-dlp", url: "https://example.test/yt-dlp", sha256hash }],
      });

    it("is installed again when the helper is missing from the Deck", () => {
      const sb = deckWithDecky({ "SDH-GameThemeMusic": "Game Theme Music" });
      const dir = join(sb.home, "homebrew/plugins/SDH-GameThemeMusic");
      writeFileSync(join(dir, "package.json"), pkg(sha));
      expect(sb.run(pluginBlock(script)).stdout).not.toContain("is already installed");
      mkdirSync(join(dir, "bin"));
      writeFileSync(join(dir, "bin/yt-dlp"), HELPER);
      expect(sb.run(pluginBlock(script)).stdout).toContain(
        "OK plugin: Game Theme Music is already installed; left as it is",
      );
    });

    /** Unpack a plugin whose package.json names `sha256hash`, then fetch its helpers. */
    function fetchHelpers(sha256hash: string) {
      const sb = deckWithDecky({});
      const unpacked = join(sb.root, "unpacked").replace(/\\/g, "/");
      mkdirSync(join(unpacked, "SDH-GameThemeMusic"), { recursive: true });
      writeFileSync(join(unpacked, "SDH-GameThemeMusic/package.json"), pkg(sha256hash));
      // curl -fsSL <url> -o <file>: writes the helper where it is told to.
      sb.tool(
        "curl",
        `echo "curl $2" >> "${sb.trace}"; printf '#!/bin/sh\\necho helper\\n' > "$4"`,
      );
      const fn = slice(script, "decky_bins() {", "rm -f /tmp/decky-bins.list\n}");
      const r = sb.run(`${fn}\ndecky_bins "${unpacked}" && echo FETCHED || echo REFUSED`);
      return { out: r.stdout, file: join(unpacked, "SDH-GameThemeMusic/bin/yt-dlp"), sb };
    }

    it("downloads the helper into the plugin's bin folder", () => {
      const { out, file, sb } = fetchHelpers(sha);
      expect(out).toContain("FETCHED");
      expect(readFileSync(file, "utf8")).toBe(HELPER);
      expect(readFileSync(sb.trace, "utf8")).toContain("curl https://example.test/yt-dlp");
    });

    it("does not keep a helper that fails the plugin's checksum", () => {
      const { out, file } = fetchHelpers("0".repeat(64));
      expect(out).toContain("REFUSED");
      expect(existsSync(file)).toBe(false);
    });

    it("fetches helpers before the plugin is copied into place", () => {
      expect(script.indexOf('decky_bins "$PTMP" &&')).toBeGreaterThan(-1);
      expect(script.indexOf('decky_bins "$PTMP" &&')).toBeLessThan(
        script.indexOf('sudo cp -a --remove-destination "$PTMP/."'),
      );
    });
  });

  // The store's Emuchievements 2.0.5 crashes Game Mode on the current Steam
  // client (real Deck, 3 Dec 2026, and again after a factory restore on 11 Dec).
  describe("a plugin whose store build is broken", () => {
    const pin = DECKY_PLUGIN_PINS.find((p) => p.name === "Emuchievements");
    const script = generateDeckProvision({
      decky: { enabled: true, plugins: ["Emuchievements"] },
    });
    /** A Deck with Emuchievements at `installed`, and a store offering `inStore`. */
    function deck(installed: string | null, inStore: string) {
      const sb = deckWithDecky(installed ? { Emuchievements: "Emuchievements" } : {});
      if (installed)
        writeFileSync(
          join(sb.home, "homebrew/plugins/Emuchievements/package.json"),
          JSON.stringify({ version: installed }),
        );
      const store = JSON.stringify([
        { name: "Emuchievements", versions: [{ name: inStore, hash: "storehash" }] },
      ]);
      // The store answers; every download fails, so nothing is unpacked.
      sb.tool(
        "curl",
        `echo "curl $*" >> "${sb.trace}"\ncase "$*" in *plugins.deckbrew.xyz*) echo '${store}' ;; *) exit 1 ;; esac`,
      );
      const r = sb.run(`say() { echo "SAY $*"; }\n${pluginBlock(script)}`);
      return { out: r.stdout, ran: readFileSync(sb.trace, "utf8") };
    }

    it("is pinned to a build with a checksum", () => {
      expect(pin?.url).toMatch(/^https:\/\/github\.com\/.+\/releases\/download\/v2\.0\.14\//);
      expect(pin?.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(script).toContain(`sha256sum -c --status`);
    });

    it("installs the fixed build on a Deck that has none", () => {
      const { out, ran } = deck(null, "2.0.5");
      expect(out).toContain(
        "SAY plugin: the store's Emuchievements 2.0.5 is broken; installing the fixed 2.0.14",
      );
      expect(ran).toContain(`curl -fsSL ${pin?.url}`);
      expect(ran).not.toContain("storehash");
    });

    it("replaces the broken version on a Deck that already has it", () => {
      const { out, ran } = deck("2.0.5", "2.0.5");
      expect(out).not.toContain("is already installed");
      expect(ran).toContain(`curl -fsSL ${pin?.url}`);
    });

    it("leaves the fixed build alone once it is there", () => {
      const { out, ran } = deck("2.0.14", "2.0.5");
      expect(out).toContain("OK plugin: Emuchievements is already installed; left as it is");
      expect(ran).toBe("");
    });

    it("goes back to the store once the store has moved on", () => {
      const { out, ran } = deck("2.0.5", "2.4.0");
      expect(out).not.toContain("is broken");
      expect(ran).toContain("versions/storehash.zip");
      expect(ran).not.toContain("github.com");
    });
  });

  // The store's Game Theme Music 1.7.1-1 does not load on the current Steam
  // client (real Deck, 11 Dec 2026). The fixed build's zip unpacks into
  // "Game Theme Music", where the store's unpacks into "SDH-GameThemeMusic".
  describe("a fixed build that unpacks into a differently named folder", () => {
    const pin = DECKY_PLUGIN_PINS.find((p) => p.name === "Game Theme Music");
    const script = generateDeckProvision({
      decky: { enabled: true, plugins: ["Game Theme Music"] },
    });

    it("is pinned for Game Theme Music, with a checksum", () => {
      expect(pin?.brokenStoreVersion).toBe("1.7.1-1");
      expect(pin?.url).toMatch(/^https:\/\/github\.com\/.+\/releases\/download\/1\.8\.2-1\//);
      expect(pin?.sha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it("installs the fixed build while the store offers the broken one", () => {
      const sb = deckWithDecky({ "SDH-GameThemeMusic": "Game Theme Music" });
      writeFileSync(
        join(sb.home, "homebrew/plugins/SDH-GameThemeMusic/package.json"),
        JSON.stringify({ version: "1.7.1-1" }),
      );
      const store = JSON.stringify([
        { name: "Game Theme Music", versions: [{ name: "1.7.1-1", hash: "storehash" }] },
      ]);
      sb.tool(
        "curl",
        `echo "curl $*" >> "${sb.trace}"\ncase "$*" in *plugins.deckbrew.xyz*) echo '${store}' ;; *) exit 1 ;; esac`,
      );
      const out = sb.run(`say() { echo "SAY $*"; }\n${pluginBlock(script)}`).stdout;
      expect(out).toContain(
        "SAY plugin: the store's Game Theme Music 1.7.1-1 is broken; installing the fixed 1.8.2-1",
      );
      expect(readFileSync(sb.trace, "utf8")).toContain(`curl -fsSL ${pin?.url}`);
    });

    /** Plugins on the Deck, then a zip unpacked into `unpackedAs`; what is left. */
    function dropOld(unpackedAs: string) {
      const sb = deckWithDecky({
        "SDH-GameThemeMusic": "Game Theme Music",
        "SDH-CssLoader": "CSS Loader",
      });
      const unpacked = join(sb.root, "unpacked").replace(/\\/g, "/");
      mkdirSync(join(unpacked, unpackedAs), { recursive: true });
      const fn = slice(script, "decky_drop_old() {", "rm -f /tmp/decky-old.list\n}");
      const r = sb.run(`${fn}\ndecky_drop_old "Game Theme Music" "${unpacked}" && echo DONE`);
      expect(r.stdout).toContain("DONE");
      return ["SDH-GameThemeMusic", "SDH-CssLoader"].filter((d) =>
        existsSync(join(sb.home, "homebrew/plugins", d)),
      );
    }

    it("removes the old copy of that plugin, and no other plugin", () => {
      expect(dropOld("Game Theme Music")).toEqual(["SDH-CssLoader"]);
    });

    it("removes nothing when the folder name is the same", () => {
      expect(dropOld("SDH-GameThemeMusic")).toEqual(["SDH-GameThemeMusic", "SDH-CssLoader"]);
    });

    it("clears the old copy before the new one is copied into place", () => {
      expect(script.indexOf('decky_drop_old "$NAME" "$PTMP" &&')).toBeGreaterThan(-1);
      expect(script.indexOf('decky_drop_old "$NAME" "$PTMP" &&')).toBeLessThan(
        script.indexOf('sudo cp -a --remove-destination "$PTMP/."'),
      );
    });
  });
});

// The Deck never took a wallpaper: only Windows had the choice (Gavin, 11 Dec 2026).
describe.skipIf(!BASH)("Desktop Mode wallpaper (executed under bash)", () => {
  const script = generateDeckProvision({ wallpaperPath: "wallpaper.png" });
  const block = () => slice(script, 'say "Desktop wallpaper"', 'from Desktop Mode"\nfi');
  /** Run the block from a folder that does or doesn't hold the image. */
  function run(opts: { image: boolean; desktop: boolean }) {
    const sb = sandbox("bootible-wallpaper-");
    if (opts.image) writeFileSync(join(sb.root, "wallpaper.png"), "PNG");
    sb.tool(
      "plasma-apply-wallpaperimage",
      `echo "apply $*" >> "${sb.trace}"; exit ${opts.desktop ? 0 : 1}`,
    );
    const out = sb.run(`say() { echo "SAY $*"; }\n${block()}`).stdout;
    const onDeck = join(sb.home, ".local/share/wallpapers/bootible-wallpaper.png");
    return { out, onDeck, ran: readFileSync(sb.trace, "utf8") };
  }

  it("copies the image onto the Deck and sets it", () => {
    const { out, onDeck, ran } = run({ image: true, desktop: true });
    expect(out).toContain("OK wallpaper set (Desktop Mode)");
    expect(readFileSync(onDeck, "utf8")).toBe("PNG");
    expect(ran).toMatch(/^apply .*\.local\/share\/wallpapers\/bootible-wallpaper\.png$/m);
  });

  it("warns, keeping the image, when the desktop is not running", () => {
    const { out, onDeck } = run({ image: true, desktop: false });
    expect(out).toContain("WARN wallpaper: the image is at");
    expect(out).toContain("run this script from Desktop Mode");
    expect(existsSync(onDeck)).toBe(true);
  });

  it("warns when the image is not beside the script", () => {
    const { out, ran } = run({ image: false, desktop: true });
    expect(out).toContain("WARN wallpaper: the image is not beside this script");
    expect(ran).toBe("");
  });

  it("is left out when no image is picked, and from a script made on the web", () => {
    expect(generateDeckProvision({})).not.toContain("wallpaper");
    expect(
      generateDeckProvision(
        { wallpaperPath: "wallpaper.png" },
        { detect: undefined, deviceName: "Steam Deck", madeOn: "11 December 2026" },
      ),
    ).not.toContain("plasma-apply-wallpaperimage");
  });
});

describe.skipIf(!BASH)("Sunshine settings (executed under bash)", () => {
  const CONF = ".var/app/dev.lizardbyte.app.Sunshine/config/sunshine/sunshine.conf";
  const withDecky = generateDeckProvision({
    sunshine: { enabled: true },
    decky: { enabled: true, plugins: ["Decky Sunshine"] },
    staticIp: { iface: "wifi", ip: "10.90.101.88", prefix: 24 },
  });

  // On the real Deck Sunshine auto-picked hevc_vulkan and Moonlight showed black
  // in both modes; VA-API streamed. Root's copy is what Decky Sunshine reads.
  it("sets VA-API, the web UI's allowed origins and (for root) no tray, once each", () => {
    const sb = sandbox("bootible-sun-");
    const rootHome = join(sb.root, "roothome").replace(/\\/g, "/");
    const block = slice(
      withDecky,
      "sun_set() {",
      `couldn't write Decky Sunshine's settings"`,
    ).replaceAll("/root/", `${rootHome}/`);
    sb.tool("uname", 'echo "VengeanceDeck"');
    sb.tool("ip", "echo '3: wlan0    inet 192.168.1.7/24 brd 192.168.1.255 scope global wlan0'");
    sb.tool("sudo", `echo "sudo $1" >> "${sb.trace}"; "$@"`);
    // A config from before: Vulkan picked, plus a setting of the user's own.
    mkdirSync(join(sb.home, CONF, ".."), { recursive: true });
    writeFileSync(join(sb.home, CONF), "encoder = vulkan\nsunshine_name = MyDeck\n");

    const first = sb.run(block);
    const second = sb.run(block); // a re-run must not stack duplicate lines
    expect(first.stdout).toContain("OK Sunshine streaming settings");
    expect(first.stdout).toContain("OK Sunshine streaming settings (Decky Sunshine)");
    expect(second.stdout).not.toContain("WARN");

    const user = readFileSync(join(sb.home, CONF), "utf8");
    expect(user.match(/^encoder = vaapi$/gm)).toHaveLength(1);
    expect(user).not.toContain("vulkan");
    expect(user).toContain("sunshine_name = MyDeck");
    expect(user).toContain("adapter_name = /dev/dri/renderD128");
    expect(user).toMatch(
      /^csrf_allowed_origins = https:\/\/localhost, https:\/\/VengeanceDeck, https:\/\/VengeanceDeck\.local, https:\/\/10\.90\.101\.88, https:\/\/192\.168\.1\.7$/m,
    );
    expect(user).not.toContain("system_tray");

    const rootConf = readFileSync(join(rootHome, CONF), "utf8");
    expect(rootConf.match(/^encoder = vaapi$/gm)).toHaveLength(1);
    expect(rootConf.match(/^system_tray = false$/gm)).toHaveLength(1);
    expect(readFileSync(sb.trace, "utf8")).toContain("sudo mkdir");
  });

  it("leaves root's config alone when Decky Sunshine isn't chosen", () => {
    const s = generateDeckProvision({
      sunshine: { enabled: true },
      decky: { enabled: true, plugins: [] },
    });
    expect(s).toContain('sun_conf "$HOME/');
    expect(s).not.toContain("/root/.var");
  });
});

describe.skipIf(!BASH)("KDE Remote Desktop (executed under bash)", () => {
  const s = generateDeckProvision({ rdp: true });
  const block = slice(s, "if command -v krdpserver", `isn't on this SteamOS"; fi`);

  it("makes a lasting certificate, signs in as the Deck's user and starts with Desktop Mode", () => {
    const sb = sandbox("bootible-rdp-");
    sb.tool("krdpserver", "exit 0");
    sb.tool("uname", 'echo "VengeanceDeck"');
    sb.tool("kwriteconfig6", `echo "kwriteconfig6 $*" >> "${sb.trace}"`);
    sb.tool("systemctl", `echo "systemctl $*" >> "${sb.trace}"`);
    // No certificate yet: x509 fails, req records its args and writes the files.
    sb.tool(
      "openssl",
      `echo "openssl $*" >> "${sb.trace}"
[ "$1" = x509 ] && exit 1
prev=""; for a in "$@"; do case "$prev" in -keyout|-out) : > "$a" ;; esac; prev="$a"; done`,
    );

    const r = sb.run(block);
    const ran = readFileSync(sb.trace, "utf8");
    expect(r.stdout).toContain(
      "OK Remote Desktop on: connect to VengeanceDeck and sign in as deck",
    );
    expect(r.stdout).not.toContain("WARN");
    expect(ran).toMatch(/openssl req -x509 .*-days 3650 .*-subj \/CN=VengeanceDeck/);
    expect(ran).toContain("--key SystemUserEnabled true");
    expect(ran).toContain("--key Autostart true");
    expect(ran).toMatch(/--key Certificate \S*krdpserver\/krdp\.crt/);
    expect(ran).toContain("systemctl --user enable --now app-org.kde.krdpserver.service");
  });

  it("keeps a certificate that still has more than 30 days left", () => {
    const sb = sandbox("bootible-rdp-");
    sb.tool("krdpserver", "exit 0");
    sb.tool("kwriteconfig6", "exit 0");
    sb.tool("systemctl", "exit 0");
    sb.tool("openssl", `echo "openssl $1" >> "${sb.trace}"; exit 0`);
    sb.run(block);
    expect(readFileSync(sb.trace, "utf8")).not.toContain("openssl req");
  });

  it("warns instead of failing on a SteamOS without krdpserver", () => {
    const sb = sandbox("bootible-rdp-");
    const r = sb.run(block.replace("command -v krdpserver", "command -v krdpserver-not-here"));
    expect(r.stdout).toContain("WARN KDE Remote Desktop (krdpserver) isn't on this SteamOS");
  });
});

describe("Decky plugin file modes", () => {
  // zipfile's extract drops the unix modes a zip records; a fresh plugin binary
  // then isn't executable (Syncthing's watchdog: Permission denied, 28 Nov).
  it("restores each file's mode from the zip before copying the plugin in", () => {
    const s = generateDeckProvision({ decky: { enabled: true, plugins: ["Syncthing"] } });
    const extract = s.indexOf("sudo python3 -m zipfile -e");
    const modes = s.indexOf(`sudo python3 -c "${ZIP_MODES_PY}" /tmp/decky-plugin.zip "$PTMP"`);
    const copy = s.indexOf("sudo cp -a --remove-destination");
    expect(extract).toBeGreaterThan(-1);
    expect(modes).toBeGreaterThan(extract);
    expect(copy).toBeGreaterThan(modes);
    expect(ZIP_MODES_PY).not.toMatch(/["$`\\]/); // safe inside bash double quotes
  });
});

describe("flatpakRefs", () => {
  it("resolves ids to Flathub refs and drops unknowns", () => {
    expect(flatpakRefs(["discord", "nope", "vlc"])).toEqual([
      "com.discordapp.Discord",
      "org.videolan.VLC",
    ]);
  });
});

describe("generateDeckProvision", () => {
  it("emits a safe bash scaffold by default", () => {
    const s = generateDeckProvision({});
    expect(s.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(s).toContain("set -euo pipefail");
    expect(s).toContain('passwd -S "$USER"'); // password guard
    expect(s).toContain("btrfs subvolume snapshot /"); // snapshot first
    expect(s).toContain("flatpak remote-add --if-not-exists --user flathub");
    expect(s).toContain("com.github.tchx84.Flatseal"); // the one default app
  });

  it("omits the snapshot when disabled", () => {
    const s = generateDeckProvision({ createSnapshot: false });
    expect(s).not.toContain("btrfs subvolume snapshot");
  });

  it("installs only the chosen flatpak apps", () => {
    const s = generateDeckProvision({ flatpakApps: ["discord"] });
    expect(s).toContain(
      "flatpak install --user --noninteractive --or-update flathub com.discordapp.Discord",
    );
    expect(s).not.toContain("org.signal.Signal"); // not chosen
  });

  it("enables sshd without touching the port at the default", () => {
    const s = generateDeckProvision({ ssh: { enabled: true, port: 22, authorizedKeys: [] } });
    expect(s).toContain("systemctl enable --now sshd");
    expect(s).not.toContain("/etc/ssh/sshd_config"); // no port edit at 22
  });

  it("sets a custom port and persists it across SteamOS updates", () => {
    const s = generateDeckProvision({ ssh: { enabled: true, port: 2222, authorizedKeys: [] } });
    expect(s).toContain("Port 2222");
    expect(s).toContain("/etc/atomic-update.conf.d/bootible-ssh.conf"); // allowlisted
    expect(s).toContain("systemctl restart sshd");
  });

  it("writes authorized keys when provided", () => {
    const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5 gavin@desk";
    const s = generateDeckProvision({ ssh: { enabled: true, port: 22, authorizedKeys: [key] } });
    expect(s).toContain('"$HOME/.ssh/authorized_keys"');
    expect(s).toContain(key);
  });

  it("fetches GitHub public keys on-device when a username is given", () => {
    const s = generateDeckProvision({
      ssh: { enabled: true, port: 22, authorizedKeys: [], githubUser: "octocat" },
    });
    expect(s).toContain('curl -fsSL "https://github.com/octocat.keys"');
    expect(s).toContain('>> "$HOME/.ssh/authorized_keys"');
  });

  it("bakes the Sunshine password when provided", () => {
    const s = generateDeckProvision({
      sunshine: { enabled: true, user: "me", pass: "s3cret" },
    });
    expect(s).toContain("--creds 'me' 's3cret'");
    expect(s).not.toContain("read -rs");
  });

  it("prompts for the Sunshine password on-device when deferred (keeps it off the USB)", () => {
    const s = generateDeckProvision({
      sunshine: { enabled: true, user: "me", pass: "s3cret", promptPass: true },
    });
    expect(s).not.toContain("s3cret"); // never written to the USB
    expect(s).toContain("read -rs _sunpass");
    expect(s).toContain("--creds 'me' \"$_sunpass\"");
  });

  it("sets the hostname only when given", () => {
    expect(generateDeckProvision({ hostname: "vengeance" })).toContain("hostnamectl set-hostname");
    expect(generateDeckProvision({})).not.toContain("hostnamectl");
  });

  it("installs Decky + chosen plugins (store names) and restarts the loader", () => {
    const s = generateDeckProvision({ decky: { enabled: true, plugins: ["PowerTools"] } });
    expect(s).toContain("decky-installer");
    expect(s).toContain("'PowerTools'"); // store name single-quote-escaped, passed to the loop
    expect(s).toContain("plugins.deckbrew.xyz/plugins");
    expect(s).toContain("systemctl restart plugin_loader"); // the v1 fix
    // The plugin name MUST be an env-var PREFIX (N="$NAME" python3 …), not a
    // trailing arg — otherwise os.environ['N'] throws and set -e kills the run
    // (caught on real hardware, 29 Jun).
    expect(s).toContain('N="$NAME" python3');
    expect(s).not.toMatch(/python3 -c "[^"]*" N="\$NAME"/);
    // plugins extract as root — the loader service owns ~/homebrew/plugins, so a
    // non-sudo extract hits Permission denied (caught on real hardware, 29 Jun).
    expect(s).toContain("sudo python3 -m zipfile -e");
    // loader stopped before extract so a re-run can't hit ETXTBSY on a live plugin
    // backend, then restarted after (caught re-running on hardware, 29 Jun).
    expect(s).toContain("systemctl stop plugin_loader");
    expect(s).toContain("systemctl restart plugin_loader");
  });

  it("skips Decky when disabled", () => {
    const s = generateDeckProvision({ decky: { enabled: false, plugins: [] } });
    expect(s).not.toContain("decky-installer");
  });

  it("installs Proton tools + Proton-GE", () => {
    const s = generateDeckProvision({ proton: { ge: true, protonUpQt: true, protontricks: true } });
    expect(s).toContain("net.davidotek.pupgui2"); // ProtonUp-Qt
    expect(s).toContain("com.github.Matoking.protontricks");
    expect(s).toContain("proton-ge-custom/releases/latest");
    expect(s).toContain("compatibilitytools.d");
    // Must skip the ARM tarball — x86_64 device (caught on hardware, 29 Jun).
    expect(s).toContain("$GE_TAG-x86_64.tar.gz");
    expect(s).not.toContain("aarch64.tar.gz");
  });

  it("stages EmuDeck folders + launcher", () => {
    const s = generateDeckProvision({ emudeck: true });
    expect(s).toContain("emudeck.com/EmuDeck.desktop");
    expect(s).toContain("for d in roms bios saves states");
  });

  it("sets a static IP via nmcli on the chosen interface", () => {
    const s = generateDeckProvision({
      staticIp: {
        iface: "ethernet",
        ip: "192.168.1.50",
        prefix: 24,
        gateway: "192.168.1.1",
        dns: "1.1.1.1",
      },
    });
    expect(s).toContain('$2=="802-3-ethernet"');
    expect(s).toContain("nmcli connection modify");
    expect(s).toContain("ipv4.addresses '192.168.1.50/24'");
    expect(s).toContain("ipv4.gateway '192.168.1.1'");
    expect(s).toContain("ipv4.dns '1.1.1.1'");
  });

  it("skips the static IP step when the address is invalid", () => {
    const s = generateDeckProvision({ staticIp: { iface: "wifi", ip: "not-an-ip", prefix: 24 } });
    expect(s).not.toContain("nmcli connection modify");
  });

  it("installs Sunshine + Tailscale (via the SteamOS-native deck-tailscale installer)", () => {
    const s = generateDeckProvision({ sunshine: { enabled: true }, tailscale: true });
    expect(s).toContain("dev.lizardbyte.app.Sunshine");
    // The generic tailscale.com/install.sh refuses on SteamOS — use deck-tailscale.
    expect(s).toContain("tailscale-dev/deck-tailscale");
    expect(s).not.toContain("tailscale.com/install.sh");
    // No more contradictory "ok installed" after a failure — it's gated on success.
    expect(s).toContain("Tailscale install failed — install manually");
  });

  it("StickDeck picks the non-Windows .zip asset and unzips it (was the linux-filter bug)", () => {
    const s = generateDeckProvision({ stickdeck: true });
    expect(s).toContain("DiscreteTom/stickdeck-rs");
    expect(s).toContain("/stickdeck-$SD_TAG.zip"); // the Deck asset has no "linux"
    expect(s).not.toContain('stickdeck-win"');
    expect(s).toContain("zipfile"); // it's a .zip, not a tarball
    expect(s).not.toContain("tar -xzf /tmp/stickdeck");
  });

  it("pre-sets Sunshine credentials with --creds when provided", () => {
    const s = generateDeckProvision({ sunshine: { enabled: true, user: "deck", pass: "pw" } });
    expect(s).toContain("--creds 'deck' 'pw'");
  });

  it("stages the Waydroid installer when enabled", () => {
    const s = generateDeckProvision({ waydroid: true });
    expect(s).toContain("SteamOS-Waydroid-Installer");
    // Seen on a real Deck: the project's main branch holds no installer, and the
    // launcher had a literal $HOME in it. The branch follows the SteamOS version,
    // and nothing is called staged unless the installer file is there.
    expect(s).toContain('git ls-remote --exit-code --heads "$WD_URL" "$WD_VER"');
    expect(s).toContain("WD_BRANCH=testing");
    expect(s).toContain("Exec=$WD_DIR/steamos-waydroid-installer.sh");
    expect(s).not.toContain("Exec=$HOME");
    expect(s).toMatch(
      /if \[ -f "\$WD_DIR\/steamos-waydroid-installer\.sh" \]; then[\s\S]*ok "Waydroid installer staged[\s\S]*else\n\s+warn "couldn't get the Waydroid installer/,
    );
  });

  it("installs StickDeck when enabled", () => {
    const s = generateDeckProvision({ stickdeck: true });
    expect(s).toContain("DiscreteTom/stickdeck-rs/releases/latest");
    expect(s).toContain("StickDeck.desktop");
  });

  it("installs password managers via Flatpak", () => {
    const s = generateDeckProvision({
      passwordManagers: { managers: ["bitwarden", "1password"], method: "flatpak" },
    });
    expect(s).toContain("com.bitwarden.desktop");
    expect(s).toContain("1Password.flatpakref"); // 1Password uses a flatpakref URL
    expect(s).not.toContain("distrobox create");
  });

  // Seen on a real Deck: a second run called 1Password a failure, because flatpak
  // refuses a .flatpakref for an app that is already there.
  it("updates 1Password when it is already installed, without calling that a failure", () => {
    const s = generateDeckProvision({
      passwordManagers: { managers: ["1password"], method: "flatpak" },
    });
    expect(s).toContain(
      "if flatpak info --user com.onepassword.OnePassword >/dev/null 2>&1; then flatpak update --user --noninteractive com.onepassword.OnePassword",
    );
    expect(s).toMatch(
      /else flatpak install --user --noninteractive https:\S+1Password\.flatpakref/,
    );
  });

  // Flathub retired the old id; an install of it lands on the new one.
  it("installs Thunderbird by the id Flathub now uses", () => {
    const s = generateDeckProvision({ flatpakApps: ["thunderbird"] });
    expect(s).toContain("flathub org.mozilla.thunderbird_esr");
    expect(s).not.toContain("org.mozilla.Thunderbird");
  });

  it("installs password managers via Distrobox (full features)", () => {
    const s = generateDeckProvision({
      passwordManagers: { managers: ["1password"], method: "distrobox" },
    });
    expect(s).toContain("distrobox create -i archlinux:latest -n arch");
    expect(s).toContain("yay -S --noconfirm 1password");
    expect(s).toContain("distrobox-export --app 1password");
  });

  it("omits password managers when none chosen", () => {
    expect(generateDeckProvision({})).not.toContain("Password managers");
  });

  // ── injection hardening: user values reach generated bash run under sudo, and
  //    can arrive from an imported/cloud profile, so they must be neutralized. ──
  it("neutralizes a hostile hostname — no raw command substitution", () => {
    const s = generateDeckProvision({ hostname: "$(touch pwned)" });
    expect(s).not.toContain("$(touch"); // sanitized to [A-Za-z0-9-], then single-quoted
    expect(s).toContain("hostnamectl set-hostname 'touchpwned'");
  });

  it("single-quote-escapes Decky plugin names — no command substitution", () => {
    const s = generateDeckProvision({ decky: { enabled: true, plugins: ["$(evil)"] } });
    expect(s).toContain("'$(evil)'"); // literal inside single quotes
    expect(s).not.toContain('"$(evil)"'); // never the unsafe double-quoted form
  });

  it("drops an out-of-range or non-integer ssh port to 22", () => {
    expect(
      generateDeckProvision({ ssh: { enabled: true, port: 99999, authorizedKeys: [] } }),
    ).not.toContain("99999");
    // a port smuggled as a string via an untyped profile is coerced/dropped too
    const evil = generateDeckProvision({
      ssh: { enabled: true, port: "22; rm -rf ~" as unknown as number, authorizedKeys: [] },
    });
    expect(evil).not.toContain("rm -rf");
  });

  it("broadcasts a completion beacon when a buildId is set", () => {
    const s = generateDeckProvision({ buildId: "deadbeef" });
    // Mirrors the ROG beacon: a bounded python3 UDP broadcast on BEACON_PORT.
    expect(s).toContain(` ${BEACON_PORT} `);
    expect(s).toContain("python3");
    expect(s).toContain("'status': 'done'"); // the python source builds the payload
    expect(s).toContain("'bootible': 1");
    expect(s).toContain("'os': 'linux'"); // so Watch's Verify runs the bash probe
    // buildId is passed as an argv (not interpolated into the python source).
    expect(s).toContain("'deadbeef'");
    // Detached + bounded so it isn't a permanent agent.
    expect(s).toContain("nohup");
    expect(s).toContain("range(120)");
  });

  it("omits the beacon when no buildId is set", () => {
    const s = generateDeckProvision({});
    expect(s).not.toContain(String(BEACON_PORT));
    expect(s).not.toContain("BOOTIBLE_BEACON");
  });

  it("single-quote-escapes a hostile buildId into the argv", () => {
    const s = generateDeckProvision({ buildId: "a'b" });
    expect(s).toContain("'a'\\''b'");
  });
});

// At the default 135% Steam drew its Desktop Mode keyboard 1.35 times the screen's
// width and, once sized right, half way up the screen (real Deck, 12 Dec 2026).
describe.skipIf(!BASH)("Steam keyboard fit (executed under bash)", () => {
  const script = generateDeckProvision({});
  const fitScript = () =>
    slice(
      script,
      "#!/usr/bin/env bash\n# bootible: keep Steam's Desktop Mode keyboard",
      "\nBOOTIBLE_KEYBOARD_FIT\n",
    ).replace("\nBOOTIBLE_KEYBOARD_FIT\n", "\n");
  const CONF = ".config/xsettingsd/xsettingsd.conf";

  /** Run the on-Deck script against a fake desktop: `scale` is KDE's X11 scale,
   *  `screen` what the desktop answers ("screens width bottom"), `rules` the
   *  window rules already there, `position` the keyboard rule's saved place. */
  function fit(opts: {
    scale: string;
    screen?: string;
    rules?: string;
    position?: string;
    desktop?: boolean;
  }) {
    const sb = sandbox("bootible-kbfit-");
    mkdirSync(join(sb.home, CONF, ".."), { recursive: true });
    writeFileSync(join(sb.home, CONF), "Gdk/UnscaledDPI 132710\nGdk/WindowScalingFactor 1\n");
    sb.tool(
      "pgrep",
      opts.desktop === false ? "exit 1" : 'case "$*" in *plasmashell*) echo 4242 ;; esac',
    );
    sb.tool("pkill", `echo "pkill $*" >> "${sb.trace}"`);
    sb.tool("sleep", "exit 0");
    sb.tool(
      "qdbus6",
      `case "$*" in *evaluateScript*) echo "${opts.screen ?? "1 948 543"}" ;; *) echo "reload" >> "${sb.trace}" ;; esac`,
    );
    sb.tool(
      "kreadconfig6",
      `case "$*" in *Xwayland*) echo "${opts.scale}" ;; *"--key rules"*) echo "${opts.rules ?? "1"}" ;; *"--key position"*) echo "${opts.position ?? ""}" ;; esac`,
    );
    sb.tool("kwriteconfig6", `echo "write $*" >> "${sb.trace}"`);
    writeFileSync(join(sb.root, "fit.sh"), fitScript());
    const r = sb.run(`bash "${join(sb.root, "fit.sh").replace(/\\/g, "/")}"`);
    return {
      status: r.status,
      conf: readFileSync(join(sb.home, CONF), "utf8"),
      ran: readFileSync(sb.trace, "utf8"),
    };
  }

  it("is valid bash, and is installed with a watcher that runs it again when the scale changes", () => {
    const sb = sandbox("bootible-kbfit-syntax-");
    writeFileSync(join(sb.root, "fit.sh"), fitScript());
    expect(spawnSync(BASH as string, ["-n", join(sb.root, "fit.sh")]).status).toBe(0);
    expect(script).toContain("PathChanged=%h/.config/xsettingsd/xsettingsd.conf");
    expect(script).toContain("PathChanged=%h/.config/kwinrc");
    expect(script).toContain("systemctl --user enable --now bootible-steam-keyboard.path");
  });

  it("at 135% sets 96 dpi for X11 apps and pins the keyboard just above the panel", () => {
    const { conf, ran } = fit({ scale: "1.35" });
    expect(conf).toBe("Gdk/UnscaledDPI 98304\nGdk/WindowScalingFactor 1\n");
    expect(ran).toContain("pkill -HUP");
    // 948 wide: the keyboard is 267 tall, and the panel starts at 543.
    expect(ran).toContain("--group bootible-steam-keyboard --key position 0,276");
    expect(ran).toContain("--key positionrule 2");
    expect(ran).toContain("--group General --key rules 1,bootible-steam-keyboard");
    expect(ran).toContain("--group General --key count 2");
    expect(ran).toContain("reload");
  });

  it("works the place out again for another scale", () => {
    expect(fit({ scale: "1.5", screen: "1 853 483" }).ran).toContain("--key position 0,243");
  });

  it("writes nothing when the rule is already right", () => {
    const { ran } = fit({ scale: "1.35", rules: "1,bootible-steam-keyboard", position: "0,276" });
    expect(ran).not.toContain("write ");
    expect(ran).not.toContain("reload");
  });

  it("at 100% leaves the dpi alone and takes its rule away", () => {
    const { conf, ran } = fit({
      scale: "1",
      rules: "1,bootible-steam-keyboard",
      position: "0,276",
    });
    expect(conf).toContain("Gdk/UnscaledDPI 132710");
    expect(ran).toContain("--group General --key rules 1\n");
    expect(ran).toContain("--group bootible-steam-keyboard --key position --delete");
  });

  it("with a second screen fixes the size but leaves the place to Steam", () => {
    const { conf, ran } = fit({ scale: "1.35", screen: "2 948 543" });
    expect(conf).toContain("Gdk/UnscaledDPI 98304");
    expect(ran).not.toContain("--key position 0,");
  });

  it("does nothing outside Desktop Mode", () => {
    const { status, conf, ran } = fit({ scale: "1.35", desktop: false });
    expect(status).toBe(0);
    expect(conf).toContain("Gdk/UnscaledDPI 132710");
    expect(ran).toBe("");
  });

  it("is taken away again by a run with the choice off, and only where it was installed", () => {
    const off = generateDeckProvision({ keyboardFit: false });
    expect(off).not.toContain("BOOTIBLE_KEYBOARD_FIT");
    const block = slice(
      off,
      'if [ -f "$HOME/.local/share/bootible/steam-keyboard-fit.sh" ]',
      'after the next login)"\nfi',
    );
    const sb = sandbox("bootible-kbfit-off-");
    sb.tool("systemctl", `echo "systemctl $*" >> "${sb.trace}"`);
    expect(sb.run(`say() { echo "SAY $*"; }\n${block}`).stdout).toBe("");
    mkdirSync(join(sb.home, ".local/share/bootible"), { recursive: true });
    writeFileSync(join(sb.home, ".local/share/bootible/steam-keyboard-fit.sh"), "#!/bin/sh\n");
    expect(sb.run(`say() { echo "SAY $*"; }\n${block}`).stdout).toContain(
      "OK Steam keyboard fit removed",
    );
    expect(existsSync(join(sb.home, ".local/share/bootible/steam-keyboard-fit.sh"))).toBe(false);
    expect(readFileSync(sb.trace, "utf8")).toContain(
      "systemctl --user disable --now bootible-steam-keyboard.path",
    );
  });
});

// A run on a busy network got HTTP 403 for Proton-GE: GitHub's API allows 60
// lookups an hour per address without a sign-in (real Deck, 12 Dec 2026).
describe.skipIf(!BASH)("Proton-GE (executed under bash)", () => {
  const script = generateDeckProvision({
    proton: { ge: true, protonUpQt: false, protontricks: false },
  });
  const block = () => slice(script, "gh_latest() {", "rm -f /tmp/proton-ge.tar.gz\nfi");
  const DIR = ".steam/root/compatibilitytools.d";

  /** `latest` is where github.com sends releases/latest; `files` the release
   *  files that exist; `api` the file names GitHub's API lists (it answers 403
   *  when there are none). */
  function run(opts: { latest: string; files?: string[]; have?: string; api?: string[] }) {
    const sb = sandbox("bootible-ge-");
    if (opts.have) {
      mkdirSync(join(sb.home, DIR, opts.have), { recursive: true });
      writeFileSync(join(sb.home, DIR, opts.have, "proton"), "");
    }
    const have = (opts.files ?? []).map((f) => `*/${f}" "*`).join("|") || "__none__";
    const listing = join(sb.home, "api.json");
    writeFileSync(
      listing,
      JSON.stringify({
        assets: (opts.api ?? []).map((name) => ({
          name,
          browser_download_url: `https://github.com/GloriousEggroll/proton-ge-custom/releases/download/GE-Proton11-17/${name}`,
        })),
      }),
    );
    sb.tool(
      "curl",
      `echo "curl $*" >> "${sb.trace}"
case "$*" in
  *-fsSLI*) printf '%s' "${opts.latest}" ;;
  *api.github.com*) ${opts.api ? `cat "${listing}"` : "exit 22"} ;;
  ${have}) exit 0 ;;
  *) exit 22 ;;
esac`,
    );
    sb.tool("tar", `echo "tar $*" >> "${sb.trace}"`);
    return { out: sb.run(block()).stdout, ran: readFileSync(sb.trace, "utf8") };
  }
  const TAG = "https://github.com/GloriousEggroll/proton-ge-custom/releases/tag/GE-Proton11-17";

  it("downloads the x86_64 build of the newest release, without asking GitHub's API", () => {
    const { out, ran } = run({ latest: TAG, files: ["GE-Proton11-17-x86_64.tar.gz"] });
    expect(out).toContain("OK Proton-GE GE-Proton11-17 installed");
    expect(ran).toContain("releases/download/GE-Proton11-17/GE-Proton11-17-x86_64.tar.gz");
    expect(ran).not.toContain("aarch64");
    expect(ran).not.toContain("api.github.com");
    expect(ran).toContain("tar -xzf");
  });

  it("asks the API for the file list when the release's files were renamed", () => {
    const { out, ran } = run({
      latest: TAG,
      files: ["proton-ge-11-17-linux64.tar.gz"],
      api: [
        "proton-ge-11-17-aarch64.tar.gz",
        "proton-ge-11-17-linux64.sha512sum",
        "proton-ge-11-17-linux64.tar.gz",
      ],
    });
    expect(out).toContain("OK Proton-GE GE-Proton11-17 installed");
    expect(ran).toContain("api.github.com/repos/GloriousEggroll/proton-ge-custom/releases/latest");
    expect(ran).toContain("GE-Proton11-17/proton-ge-11-17-linux64.tar.gz -o");
    expect(ran).not.toContain("aarch64.tar.gz -o");
  });

  it("asks the API when the newest release's tag can't be read", () => {
    const { out, ran } = run({
      latest: "https://github.com/login",
      files: ["GE-Proton11-17-x86_64.tar.gz"],
      api: ["GE-Proton11-17-aarch64.tar.gz", "GE-Proton11-17-x86_64.tar.gz"],
    });
    expect(out).toContain("OK Proton-GE GE-Proton11-17 installed");
    expect(ran).toContain("api.github.com");
  });

  it("does not ask the API when the newest release is already on the Deck", () => {
    const { ran } = run({ latest: TAG, have: "GE-Proton11-17-x86_64" });
    expect(ran).not.toContain("api.github.com");
  });

  it("takes the unsuffixed file of a release from before the ARM build", () => {
    const { out, ran } = run({
      latest: "https://github.com/GloriousEggroll/proton-ge-custom/releases/tag/GE-Proton9-1",
      files: ["GE-Proton9-1.tar.gz"],
    });
    expect(out).toContain("OK Proton-GE GE-Proton9-1 installed");
    expect(ran).toContain("GE-Proton9-1/GE-Proton9-1.tar.gz");
  });

  it("leaves the newest release alone when it is already on the Deck", () => {
    const { out, ran } = run({ latest: TAG, have: "GE-Proton11-17-x86_64" });
    expect(out).toContain("OK Proton-GE GE-Proton11-17 is already installed; left as it is");
    expect(ran).not.toContain("releases/download");
  });

  it("StickDeck asks the API only when its named file is not there", () => {
    const sd = generateDeckProvision({ stickdeck: true });
    const sdBlock = slice(sd, "gh_latest() {", "couldn't download the newest release\"\nfi");
    const base = "https://github.com/DiscreteTom/stickdeck-rs/releases";
    function runSd(files: string, api: string[] | null) {
      const sb = sandbox("bootible-sd-");
      const listing = join(sb.home, "api.json");
      writeFileSync(
        listing,
        JSON.stringify({
          assets: (api ?? []).map((name) => ({
            name,
            browser_download_url: `${base}/download/v9/${name}`,
          })),
        }),
      );
      sb.tool(
        "curl",
        `echo "curl $*" >> "${sb.trace}"
case "$*" in
  *-fsSLI*) printf '%s' "${base}/tag/v9" ;;
  *api.github.com*) ${api ? `cat "${listing}"` : "exit 22"} ;;
  ${files}) exit 0 ;;
  *) exit 22 ;;
esac`,
      );
      return { out: sb.run(sdBlock).stdout, ran: readFileSync(sb.trace, "utf8") };
    }

    const named = runSd('*/stickdeck-v9.zip" "*', null);
    expect(named.ran).toContain("download/v9/stickdeck-v9.zip -o");
    expect(named.ran).not.toContain("api.github.com");
    expect(named.out).not.toContain("couldn't download");

    const renamed = runSd('*/stickdeck-deck-v9.zip" "*', [
      "stickdeck-win-v9.zip",
      "stickdeck-deck-v9.zip",
    ]);
    expect(renamed.ran).toContain("api.github.com/repos/DiscreteTom/stickdeck-rs/releases/latest");
    expect(renamed.ran).toContain("download/v9/stickdeck-deck-v9.zip -o");
    expect(renamed.ran).not.toContain("stickdeck-win-v9.zip -o");
    expect(renamed.out).not.toContain("couldn't download");

    expect(runSd("__none__", null).out).toContain(
      "WARN StickDeck: couldn't download the newest release",
    );
  });

  it("warns, pointing at ProtonUp-Qt, when the newest release can't be found or downloaded", () => {
    expect(run({ latest: "https://github.com/login" }).out).toContain(
      "WARN Proton-GE: couldn't find the newest release; install it with ProtonUp-Qt",
    );
    expect(run({ latest: TAG }).out).toContain(
      "WARN Proton-GE: the download failed; install it with ProtonUp-Qt",
    );
  });
});
