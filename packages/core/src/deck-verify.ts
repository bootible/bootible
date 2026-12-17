import { catalogApp } from "./catalog";
import {
  DECKY_PLUGIN_PINS,
  FLATPAK_APPS,
  passwordManagerAppId,
  passwordManagers,
} from "./deck-apps";
import { type DeckConfig, deckWallpaperFile, normalizeDeckConfig } from "./deck-config";
import { KEYBOARD_FIT_CHECK } from "./deck-keyboard-fit";
import { WEB_APP_BROWSER, webAppEntry } from "./deck-release";
import { shq } from "./shell-quote";
import { CHECK_MARKER, type CheckSpec, SKIP_CODE } from "./verify";

/**
 * Deep verify for a Steam Deck: from the config the Deck was provisioned with,
 * generate a bash script that checks every chosen item against the real system
 * (flatpak, systemd, NetworkManager, the filesystem). Runs as `deck` over SSH with
 * no sudo. Each check mirrors what deck-provision.ts does for that field; where an
 * end state depends on a value only known at provision time (the EmuDeck path, the
 * NM connection, the snapshot) the receipt line that recorded it is the anchor.
 */

const PRELUDE = `set -u
R="$HOME/.bootible/receipt"
emit() { printf '${CHECK_MARKER}\\t%s\\t%s\\t%s\\t%s\\n' "$1" "$2" "$3" "$4"; }
run() {
  local id="$1" label="$2" fn="$3" out rc
  out=$("$fn" 2>&1); rc=$?
  out=$(printf '%s' "$out" | tail -n1 | tr '\\t\\r' '  ')
  if [ "$rc" -eq 0 ]; then emit pass "$id" "$label" ""
  elif [ "$rc" -eq ${SKIP_CODE} ]; then emit skip "$id" "$label" "$out"
  else emit fail "$id" "$label" "\${out:-check failed}"; fi
}
fp() { flatpak info --user "$1" >/dev/null 2>&1 || { echo "$1 not installed"; return 1; }; }
unit_on() {
  systemctl is-enabled "$1" >/dev/null 2>&1 || { echo "$1 isn't enabled"; return 1; }
  systemctl is-active "$1" >/dev/null 2>&1 || { echo "$1 isn't running"; return 1; }
}
`;

function flatpakCheck(id: string, ref: string, name: string): CheckSpec {
  return { id: `flatpak:${id}`, label: `${name} (Flatpak)`, body: `fp ${shq(ref)}` };
}

export function deckVerifyChecks(input: Partial<DeckConfig>): CheckSpec[] {
  const cfg = normalizeDeckConfig(input);
  const checks: CheckSpec[] = [];
  const add = (id: string, label: string, body: string) => checks.push({ id, label, body });

  add(
    "receipt",
    "Setup finished without warnings",
    `[ -f "$R" ] || { echo "no receipt — provision.sh never ran"; return 1; }
  grep -q '^DONE' "$R" || { echo "provision.sh stopped before the end"; return 1; }
  # The count on the DONE line, not grep -c '^WARN': the run's own summary
  # ("WARN N step(s) had warnings") is a WARN line too and would count twice.
  w=$(grep '^DONE' "$R" | tail -1 | sed -n 's/.*; \\([0-9][0-9]*\\) warning.*/\\1/p')
  f=$(grep '^WARN' "$R" | grep -v ' step(s) had warnings' | head -1 | cut -c6-)
  [ "\${w:-0}" = 0 ] || { echo "$w warning(s)\${f:+, first: $f}"; return 1; }`,
  );

  if (cfg.createSnapshot) {
    add(
      "snapshot",
      "Rollback snapshot",
      `grep -qE 'not btrfs|no root subvolume' "$R" 2>/dev/null && { echo "root isn't btrfs, so no snapshot is possible"; return ${SKIP_CODE}; }
  ls -d /.snapshots/pre-bootible-* >/dev/null 2>&1 || { echo "no /.snapshots/pre-bootible-*"; return 1; }`,
    );
  }

  if (cfg.hostname) {
    add(
      "hostname",
      `Hostname ${cfg.hostname}`,
      `h=$(uname -n); [ "$h" = ${shq(cfg.hostname)} ] || { echo "hostname is $h"; return 1; }`,
    );
  }

  add(
    "flathub",
    "Flathub remote",
    `flatpak remotes --user --columns=name 2>/dev/null | grep -qx flathub || { echo "the user flathub remote is missing"; return 1; }`,
  );

  const byId = new Map(FLATPAK_APPS.map((a) => [a.id, a]));
  for (const id of cfg.flatpakApps) {
    const app = byId.get(id);
    const ref = app?.ref ?? (app?.release?.kind === "flatpak" ? app.release.ref : undefined);
    if (app && ref) checks.push(flatpakCheck(id, ref, app.name));
    if (app?.release?.kind === "appimage") {
      const file = `${app.release.file}.AppImage`;
      add(
        `appimage:${id}`,
        app.name,
        `[ -x "$HOME/Applications/"${shq(file)} ] || { echo ${shq(`${file} isn't in ~/Applications`)}; return 1; }`,
      );
    }
    if (app?.webApp) {
      add(
        `webapp:${id}`,
        `${app.name} (web app)`,
        `[ -f ${webAppEntry(id)} ] || { echo "its menu entry is missing"; return 1; }
  fp ${WEB_APP_BROWSER}`,
      );
    }
  }

  const browser = cfg.defaultBrowser ? catalogApp(cfg.defaultBrowser) : undefined;
  if (browser?.flatpak && cfg.flatpakApps.includes(browser.id)) {
    const desktop = `${browser.flatpak}.desktop`;
    add(
      "default-browser",
      `Default browser ${browser.name}`,
      `d=$(xdg-mime query default x-scheme-handler/https 2>/dev/null)
  [ "$d" = ${shq(desktop)} ] || grep -q ${shq(`^x-scheme-handler/https=${desktop}`)} "$HOME/.config/mimeapps.list" 2>/dev/null || { echo "default is \${d:-unset}"; return 1; }`,
    );
  }

  if (cfg.decky.enabled) {
    add(
      "decky",
      "Decky Loader",
      // bootible installs the stable release; a pre-release (Decky's piped installer
      // bug) can sit there running yet never load in Steam.
      `[ -x "$HOME/homebrew/services/PluginLoader" ] || { echo "Decky Loader isn't installed"; return 1; }
  v="$(cat "$HOME/homebrew/services/.loader.version" 2>/dev/null)"
  case "$v" in *-pre*) echo "Decky Loader $v is a pre-release, not the stable release"; return 1 ;; esac
  unit_on plugin_loader`,
    );
    for (const name of cfg.decky.plugins) {
      add(
        `plugin:${name}`,
        `Decky plugin: ${name}`,
        // A failed install can leave the old plugin dir behind, half overwritten
        // (Syncthing on 28 Nov: new main.py, old bin/ and dist/), so being present
        // isn't enough — the last run must also have installed it.
        `grep -Fxq ${shq(`WARN plugin failed: ${name}`)} "$R" 2>/dev/null && { echo "the last setup run failed to install it, so it may be a mix of old and new files"; return 1; }
  python3 - ${shq(name)} ${shq(DECKY_PLUGIN_PINS.find((pin) => pin.name === name)?.brokenStoreVersion ?? "")} ${shq(DECKY_PLUGIN_PINS.find((pin) => pin.name === name)?.fault ?? "")} <<'BOOTIBLE_PY'
import glob, json, os, sys
home = os.path.expanduser("~/homebrew")
found = None
for f in glob.glob(home + "/plugins/*/plugin.json"):
    try:
        if json.load(open(f)).get("name") == sys.argv[1]:
            found = os.path.basename(os.path.dirname(f))
    except Exception:
        pass
if not found:
    print("not in ~/homebrew/plugins")
    sys.exit(1)
try:
    pkg = json.load(open(home + "/plugins/" + found + "/package.json"))
except Exception:
    pkg = {}
# A version known to be broken is not a working plugin, though it is present.
if sys.argv[2] and pkg.get("version", "") == sys.argv[2]:
    print("version " + sys.argv[2] + " is installed, which " + sys.argv[3] + " on the current Steam; run setup again for the fixed build")
    sys.exit(1)
# Nor is one missing a helper program it lists for the installer to download
# (Game Theme Music without yt-dlp, real Deck, 11 Dec 2026).
for b in pkg.get("remote_binary") or []:
    name = str(b.get("name", ""))
    if not os.path.exists(home + "/plugins/" + found + "/bin/" + name):
        print("its helper " + name + " is missing, so it cannot work; run setup again to fetch it")
        sys.exit(1)
# Present isn't working: Decky logs each start to logs/<dir>/<start time>.log
# ("2026-11-28 07.33.07.log", so the name sorts by time), and a plugin whose
# _main() raised is dead (Syncthing, 28 Nov: its watchdog binary had lost +x,
# so PermissionError). Only those files: a plugin may keep its own logs there
# too (Syncthing's watchdog.log), which are newer but say nothing about a start.
logs = sorted(glob.glob(home + "/logs/" + found + "/[0-9][0-9][0-9][0-9]-*.log"))
if logs:
    for line in open(logs[-1], errors="replace"):
        if "Plugin._main() done" in line and "exception=" in line:
            print("it crashed on its last start: " + line.split("exception=", 1)[1].strip().rstrip(">"))
            sys.exit(1)
# A clean start is still not working: Steam can refuse the plugin's page code,
# and Decky then writes "Error loading plugin <name> (v<version>) <reason>" to
# Steam's log for this session (Game Theme Music 1.7.1-1, real Deck, 11 Dec
# 2026). Only the installed version's line counts, and a later load clears it:
# "Loaded <name> (v<version>) in <n>ms", or "Loaded <name> in <n>ms" for a
# plugin with no version (Decky's plugin-loader.tsx, read 12 Dec 2026). No log,
# or one that can't be read, is no evidence either way.
refused = None
try:
    steam_log = open(os.path.expanduser("~/.local/share/Steam/logs/cef_log.txt"), errors="replace")
except Exception:
    steam_log = []
for line in steam_log:
    error = "Error loading plugin " + sys.argv[1] + " (v"
    if error in line:
        version, _, reason = line.split(error, 1)[1].partition(") ")
        mine = not pkg.get("version") or version == pkg.get("version")
        refused = reason.split('", source:', 1)[0].strip() if mine else None
    elif any("Loaded " + sys.argv[1] + end in line for end in (" (v", " in ", '"')):
        refused = None
if refused is not None:
    print("Steam could not load it: " + (refused or "no reason given"))
    sys.exit(1)
BOOTIBLE_PY`,
      );
    }
  }

  if (cfg.proton.ge) {
    add(
      "proton-ge",
      "Proton-GE",
      `ls -d "$HOME"/.steam/root/compatibilitytools.d/GE-Proton*/proton >/dev/null 2>&1 || { echo "no GE-Proton in ~/.steam/root/compatibilitytools.d"; return 1; }`,
    );
  }
  if (cfg.proton.protonUpQt)
    checks.push(flatpakCheck("protonupqt", "net.davidotek.pupgui2", "ProtonUp-Qt"));
  if (cfg.proton.protontricks)
    checks.push(flatpakCheck("protontricks", "com.github.Matoking.protontricks", "Protontricks"));

  if (cfg.emudeck) {
    add(
      "emudeck",
      "EmuDeck staged",
      `EMU=$(sed -n 's/^ok   EmuDeck staged at \\(.*\\) — run.*/\\1/p' "$R" 2>/dev/null | head -1)
  [ -n "$EMU" ] || { echo "receipt doesn't say where EmuDeck was staged"; return 1; }
  for d in roms bios saves states; do [ -d "$EMU/$d" ] || { echo "missing $EMU/$d"; return 1; }; done
  [ -x "$HOME/Desktop/EmuDeck.desktop" ] || { echo "no EmuDeck launcher on the Desktop"; return 1; }`,
    );
  }

  if (cfg.sunshine.enabled) {
    checks.push(flatpakCheck("sunshine", "dev.lizardbyte.app.Sunshine", "Sunshine"));
    if (cfg.sunshine.user && (cfg.sunshine.pass || cfg.sunshine.promptPass)) {
      add(
        "sunshine-creds",
        "Sunshine credentials",
        `grep -q '^ok   Sunshine credentials set' "$R" 2>/dev/null || { echo "credentials weren't set"; return 1; }`,
      );
    }
    // Without it Sunshine picks the Vulkan encoder and Moonlight shows black.
    // Root's copy (Decky Sunshine) needs sudo to read, so the receipt vouches for it.
    add(
      "sunshine-encoder",
      "Sunshine uses the VA-API encoder",
      `grep -Eq '^ *encoder *= *vaapi' "$HOME/.var/app/dev.lizardbyte.app.Sunshine/config/sunshine/sunshine.conf" 2>/dev/null || { echo "encoder isn't set to vaapi, so Moonlight may show black"; return 1; }${
        cfg.decky.enabled && cfg.decky.plugins.includes("Decky Sunshine")
          ? `
  grep -q '^ok   Sunshine streaming settings (Decky Sunshine)' "$R" 2>/dev/null || { echo "Decky Sunshine's settings weren't written"; return 1; }`
          : ""
      }`,
    );
  }

  if (cfg.rdp) {
    add(
      "rdp",
      "KDE Remote Desktop",
      `command -v krdpserver >/dev/null 2>&1 || { echo "krdpserver isn't installed"; return 1; }
  grep -q '^SystemUserEnabled=true' "$HOME/.config/krdpserverrc" 2>/dev/null || { echo "sign-in with the Deck's own user isn't on"; return 1; }
  systemctl --user is-enabled app-org.kde.krdpserver.service >/dev/null 2>&1 || { echo "it doesn't start with Desktop Mode"; return 1; }
  openssl x509 -checkend 0 -noout -in "$HOME/.local/share/krdpserver/krdp.crt" >/dev/null 2>&1 || { echo "its certificate is missing or expired"; return 1; }
  # It only runs in Desktop Mode; in Gaming Mode there's nothing to check.
  pgrep -x kwin_wayland >/dev/null 2>&1 || return 0
  systemctl --user is-active app-org.kde.krdpserver.service >/dev/null 2>&1 || { echo "it isn't running in Desktop Mode"; return 1; }`,
    );
  }

  if (cfg.tailscale) {
    add(
      "tailscale",
      "Tailscale",
      // Same rule as the provisioner: deck-tailscale's /opt binary, or a distro
      // one on PATH (Bazzite ships tailscale in /usr/bin).
      `{ [ -x /opt/tailscale/tailscale ] || command -v tailscale >/dev/null 2>&1; } || { echo "tailscale isn't installed"; return 1; }
  unit_on tailscaled`,
    );
    checks.push(flatpakCheck("trayscale", "dev.deedles.Trayscale", "Trayscale"));
  }

  if (cfg.staticIp) {
    const want = `${cfg.staticIp.ip}/${cfg.staticIp.prefix}`;
    add(
      "static-ip",
      `Static IP ${want}`,
      `CON=$(sed -n 's/^ok   static IP .* set on //p' "$R" 2>/dev/null | head -1)
  [ -n "$CON" ] || { echo "receipt doesn't name the connection it changed"; return 1; }
  [ "$(nmcli -g ipv4.method connection show "$CON" 2>/dev/null)" = manual ] || { echo "$CON isn't set to a manual address"; return 1; }
  nmcli -g ipv4.addresses connection show "$CON" 2>/dev/null | grep -qF ${shq(want)} || { echo "$CON has $(nmcli -g ipv4.addresses connection show "$CON" 2>/dev/null)"; return 1; }`,
    );
  }

  if (cfg.ssh.enabled) {
    add("sshd", "SSH server", "unit_on sshd");
    if (cfg.ssh.port !== 22) {
      add(
        "ssh-port",
        `SSH on port ${cfg.ssh.port}`,
        `ss -Htln ${shq(`sport = :${cfg.ssh.port}`)} 2>/dev/null | grep -q . || { echo "nothing listening on ${cfg.ssh.port}"; return 1; }`,
      );
    }
    if (cfg.ssh.authorizedKeys.length > 0) {
      const greps = cfg.ssh.authorizedKeys
        .map((k) => `grep -qxF ${shq(k)} "$HOME/.ssh/authorized_keys" 2>/dev/null || n=$((n+1))`)
        .join("\n  ");
      add(
        "ssh-keys",
        `SSH keys (${cfg.ssh.authorizedKeys.length})`,
        `n=0
  ${greps}
  [ "$n" = 0 ] || { echo "$n key(s) missing from ~/.ssh/authorized_keys"; return 1; }`,
      );
    }
    if (cfg.ssh.githubUser) {
      add(
        "ssh-github",
        `SSH keys from github.com/${cfg.ssh.githubUser}`,
        `grep -qF ${shq(`ok   added github.com/${cfg.ssh.githubUser} keys`)} "$R" 2>/dev/null || { echo "the GitHub keys weren't fetched"; return 1; }
  [ "$(grep -cv '^#' "$HOME/.ssh/authorized_keys" 2>/dev/null)" -gt 0 ] || { echo "~/.ssh/authorized_keys has no keys"; return 1; }`,
      );
    }
  }

  const pms = passwordManagers(cfg.passwordManagers.managers);
  for (const pm of pms) {
    if (cfg.passwordManagers.method === "flatpak") {
      checks.push(flatpakCheck(pm.id, passwordManagerAppId(pm), pm.name));
    } else {
      add(
        `pm:${pm.id}`,
        `${pm.name} (distrobox)`,
        `command -v distrobox >/dev/null 2>&1 || { echo "distrobox isn't installed"; return 1; }
  podman ps -a --format '{{.Names}}' 2>/dev/null | grep -qx arch || { echo "no 'arch' distrobox container"; return 1; }
  distrobox enter arch -- pacman -Q ${shq(pm.pkg)} >/dev/null 2>&1 || { echo "${pm.pkg} isn't installed in the arch container"; return 1; }`,
      );
    }
  }

  if (cfg.stickdeck) {
    add(
      "stickdeck",
      "StickDeck",
      `find "$HOME/Applications/stickdeck" -name launch.sh -type f 2>/dev/null | grep -q . || { echo "no launch.sh in ~/Applications/stickdeck"; return 1; }
  [ -x "$HOME/Desktop/StickDeck.desktop" ] || { echo "no StickDeck launcher on the Desktop"; return 1; }`,
    );
  }

  if (cfg.waydroid) {
    add(
      "waydroid",
      "Waydroid installer",
      `[ -x /usr/bin/waydroid ] && return 0
  [ -f "$HOME/Applications/SteamOS-Waydroid-Installer/steamos-waydroid-installer.sh" ] || { echo "installer isn't in ~/Applications"; return 1; }
  [ -x "$HOME/Desktop/Waydroid Installer.desktop" ] || { echo "no Waydroid launcher on the Desktop"; return 1; }`,
    );
  }

  if (cfg.wallpaperPath)
    add("wallpaper", "Desktop Mode wallpaper", wallpaperCheck(cfg.wallpaperPath));
  if (cfg.keyboardFit) add("keyboard-fit", "Steam keyboard fits the screen", KEYBOARD_FIT_CHECK);

  return checks;
}

/** The full bash script: prelude, one function per check, then the runs. */
/** The wallpaper check: the image is on the Deck and the desktop points at it. */
function wallpaperCheck(path: string): string {
  const name = `bootible-${deckWallpaperFile(path)}`;
  return `[ -f "$HOME/.local/share/wallpapers/"${shq(name)} ] || { echo "the image is not on the Deck"; return 1; }
  grep -Fq ${shq(name)} "$HOME/.config/plasma-org.kde.plasma.desktop-appletsrc" 2>/dev/null || { echo "the image is on the Deck but the desktop does not use it; run setup again from Desktop Mode"; return 1; }`;
}

export function generateDeckVerify(input: Partial<DeckConfig>): string {
  const checks = deckVerifyChecks(input);
  const fns = checks.map((c, i) => `c${i}() {\n  ${c.body}\n}`).join("\n");
  const runs = checks.map((c, i) => `run ${shq(c.id)} ${shq(c.label)} c${i}`).join("\n");
  return `${PRELUDE}\n${fns}\n\n${runs}\n`;
}
