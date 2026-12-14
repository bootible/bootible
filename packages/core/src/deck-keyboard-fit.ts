/**
 * Steam's Desktop Mode keyboard, kept on screen at display scales above 100%.
 *
 * Seen on a real Deck (SteamOS 3.9.8, Plasma 6.7, 12 Dec 2026) at the default
 * 135%: Steam draws the keyboard 1.35 times the screen's width, so both edges
 * are cut off. Two causes, two fixes:
 *
 *  - Size. Steam takes its scale from Gdk/UnscaledDPI, the figure KDE publishes
 *    to X11 apps through xsettingsd. At 96 dpi (98304) the keyboard is exactly
 *    the screen's width. Steam follows a change without a restart. Steam's own
 *    switch (STEAM_FORCE_DESKTOPUI_SCALING) and Xft.dpi in xrdb change nothing.
 *  - Place. Steam then puts the keyboard where the bottom of the screen would
 *    be in scaled units, which is mid-screen. A KWin rule forces the position;
 *    "apply initially" does not hold, because Steam moves the window after.
 *
 * KDE rewrites the dpi figure at login and whenever the scale changes, so the
 * fix is a script on the Deck that a systemd path unit runs again each time.
 *
 * The cost: other X11 apps, Steam's own windows among them, read the same
 * figure and draw at 100% size while the rest of the desktop is scaled.
 */

export const KEYBOARD_FIT_SCRIPT = ".local/share/bootible/steam-keyboard-fit.sh";
export const KEYBOARD_FIT_UNIT = "bootible-steam-keyboard";
export const KEYBOARD_FIT_AUTOSTART = ".config/autostart/bootible-steam-keyboard.desktop";

/** The script kept on the Deck. No "${" in it: this is a template literal. */
export const KEYBOARD_FIT_SH = String.raw`#!/usr/bin/env bash
# bootible: keep Steam's Desktop Mode keyboard on screen at display scales above
# 100%. Run at login and whenever KDE rewrites the display scale. Remove it by
# running bootible's setup again with "Fit the Steam keyboard" off.
set -u
RULE=bootible-steam-keyboard
CONF="$HOME/.config/xsettingsd/xsettingsd.conf"
ME="$(id -u)"

# Desktop Mode only. At login the desktop can still be starting.
tries=0
until PS="$(pgrep -u "$ME" -x plasmashell | head -1)"; [ -n "$PS" ]; do
  pgrep -u "$ME" -x kwin_wayland >/dev/null 2>&1 || exit 0
  tries=$((tries + 1))
  [ "$tries" -gt 30 ] && exit 0
  sleep 1
done
# Started by systemd or over SSH, this has no display of its own: use the desktop's.
if [ -r "/proc/$PS/environ" ]; then
  while IFS= read -r -d '' kv; do
    case "$kv" in
      DISPLAY=*|XAUTHORITY=*|WAYLAND_DISPLAY=*|XDG_RUNTIME_DIR=*|DBUS_SESSION_BUS_ADDRESS=*) export "$kv" ;;
    esac
  done < "/proc/$PS/environ"
fi

kwin_reload() {
  qdbus6 org.kde.KWin /KWin reconfigure >/dev/null 2>&1 ||
    qdbus org.kde.KWin /KWin reconfigure >/dev/null 2>&1 || true
}
rules_now() { kreadconfig6 --file kwinrulesrc --group General --key rules 2>/dev/null; }
rules_write() {
  kwriteconfig6 --file kwinrulesrc --group General --key rules "$1"
  kwriteconfig6 --file kwinrulesrc --group General --key count "$(printf '%s\n' "$1" | tr ',' '\n' | grep -c .)"
}
rule_key() { kwriteconfig6 --file kwinrulesrc --group "$RULE" --key "$1" "$2"; }
rule_drop() {
  case ",$(rules_now)," in *",$RULE,"*) ;; *) return 0 ;; esac
  rules_write "$(rules_now | tr ',' '\n' | grep -vx "$RULE" | paste -sd, -)"
  for k in Description title titlematch wmclass wmclasscomplete wmclassmatch position positionrule; do
    kwriteconfig6 --file kwinrulesrc --group "$RULE" --key "$k" --delete
  done
  kwin_reload
}
rule_set() {
  list="$(rules_now)"
  case ",$list," in
    *",$RULE,"*)
      [ "$(kreadconfig6 --file kwinrulesrc --group "$RULE" --key position 2>/dev/null)" = "$1" ] && return 0 ;;
    *)
      if [ -n "$list" ]; then list="$list,$RULE"; else list="$RULE"; fi
      rules_write "$list" ;;
  esac
  rule_key Description "bootible: Steam keyboard above the panel"
  rule_key title "Steam Input On-screen Keyboard"
  rule_key titlematch 1
  rule_key wmclass steam
  rule_key wmclasscomplete true
  rule_key wmclassmatch 2
  rule_key position "$1"
  rule_key positionrule 2
  kwin_reload
}

SCALE="$(kreadconfig6 --file kwinrc --group Xwayland --key Scale 2>/dev/null)"
# At 100% Steam sizes and places the keyboard correctly by itself.
if ! awk -v s="$SCALE" 'BEGIN { exit !(s + 0 > 1.001) }'; then
  rule_drop
  exit 0
fi

# Size: Steam scales the keyboard by this figure. 98304 is 96 dpi.
if [ -f "$CONF" ] && grep -q '^Gdk/UnscaledDPI ' "$CONF" && ! grep -qx 'Gdk/UnscaledDPI 98304' "$CONF"; then
  sed -i 's|^Gdk/UnscaledDPI .*|Gdk/UnscaledDPI 98304|' "$CONF"
  pkill -HUP -u "$ME" -x xsettingsd 2>/dev/null || true
fi

# Place: just above the panel. Worked out for one screen only; with a second
# screen the rule is taken away and Steam places the keyboard itself.
# "screens width bottom", from the desktop itself, in KWin's scaled units: the
# screen's width and where the bottom panel starts. X's _NET_WORKAREA is not
# used: after a scale change it kept a stale figure on a real Deck, which put
# the keyboard off the bottom of the screen.
screen_now() {
  qdbus6 org.kde.plasmashell /PlasmaShell org.kde.PlasmaShell.evaluateScript '
    var g = screenGeometry(0), b = g.height, all = panels();
    for (var i = 0; i < all.length; i++) {
      var p = all[i];
      if (p.screen == 0 && p.location == "bottom" && p.hiding == "none") b -= p.height;
    }
    print(screenCount + " " + g.width + " " + b);' 2>/dev/null | tr -d '\r' | head -1
}
# Right after a scale change the desktop is still settling: wait until two looks agree.
SEEN="$(screen_now)"
tries=0
while sleep 1; NOW="$(screen_now)"; [ "$NOW" != "$SEEN" ] && [ "$tries" -lt 10 ]; do
  SEEN="$NOW"
  tries=$((tries + 1))
done
read -r SCREENS WIDTH BOTTOM <<EOF
$SEEN
EOF
case "$WIDTH$BOTTOM" in *[!0-9]*) WIDTH="" ;; esac
if [ "$SCREENS" = 1 ] && [ -n "$WIDTH" ] && [ -n "$BOTTOM" ]; then
  # The keyboard is 360 tall on a 1280 wide screen.
  rule_set "0,$(awk -v w="$WIDTH" -v b="$BOTTOM" 'BEGIN { y = b - int(w * 0.28125 + 0.999); if (y < 0) y = 0; printf "%d", y }')"
else
  rule_drop
fi
`;

/** The setup step: put the script on the Deck, have it run at login and on every
 *  scale change, and run it once now. With the choice off, take it all away. */
export function keyboardFitBlock(on: boolean): string {
  const unit = KEYBOARD_FIT_UNIT;
  if (!on) {
    return `if [ -f "$HOME/${KEYBOARD_FIT_SCRIPT}" ]; then
  say "Steam keyboard fit: removing"
  systemctl --user disable --now ${unit}.path >/dev/null 2>&1 || true
  rm -f "$HOME/${KEYBOARD_FIT_SCRIPT}" "$HOME/${KEYBOARD_FIT_AUTOSTART}" "$HOME/.config/systemd/user/${unit}.path" "$HOME/.config/systemd/user/${unit}.service"
  systemctl --user daemon-reload >/dev/null 2>&1 || true
  ok "Steam keyboard fit removed (the display scale applies to it again after the next login)"
fi`;
  }
  return `say "Steam keyboard fit (Desktop Mode)"
KB="$HOME/${KEYBOARD_FIT_SCRIPT}"
mkdir -p "$(dirname -- "$KB")" "$HOME/.config/systemd/user" "$HOME/.config/autostart"
cat > "$KB" <<'BOOTIBLE_KEYBOARD_FIT'
${KEYBOARD_FIT_SH}BOOTIBLE_KEYBOARD_FIT
chmod +x "$KB"
cat > "$HOME/.config/systemd/user/${unit}.service" <<'BOOTIBLE_UNIT'
[Unit]
Description=bootible: keep Steam's Desktop Mode keyboard on screen

[Service]
Type=oneshot
ExecStart=%h/${KEYBOARD_FIT_SCRIPT}
BOOTIBLE_UNIT
cat > "$HOME/.config/systemd/user/${unit}.path" <<'BOOTIBLE_UNIT'
[Unit]
Description=bootible: watch the display scale for Steam's keyboard

[Path]
PathChanged=%h/.config/xsettingsd/xsettingsd.conf
PathChanged=%h/.config/kwinrc

[Install]
WantedBy=default.target
BOOTIBLE_UNIT
cat > "$HOME/${KEYBOARD_FIT_AUTOSTART}" <<BOOTIBLE_UNIT
[Desktop Entry]
Type=Application
Name=bootible: Steam keyboard fit
Exec=$KB
NoDisplay=true
BOOTIBLE_UNIT
if systemctl --user daemon-reload >/dev/null 2>&1 && systemctl --user enable --now ${unit}.path >/dev/null 2>&1; then
  "$KB" >/dev/null 2>&1 || true
  ok "the Steam keyboard fits the screen at any display scale"
else
  warn "keyboard fit: couldn't turn on its watcher, so the keyboard may be cut off above 100% scale"
fi`;
}

/** Verify: the script is on the Deck and its watcher is on. */
export const KEYBOARD_FIT_CHECK = `[ -x "$HOME/${KEYBOARD_FIT_SCRIPT}" ] || { echo "its script is not on the Deck; run setup again"; return 1; }
  systemctl --user is-enabled ${KEYBOARD_FIT_UNIT}.path >/dev/null 2>&1 || { echo "its watcher is not turned on; run setup again"; return 1; }`;
