import type { DeckRelease } from "./catalog";
import { shq } from "./shell-quote";

/**
 * Steam Deck apps that aren't on Flathub: a Flatpak bundle or an AppImage from the
 * project's GitHub release, or a website opened in a window of its own. Like the
 * Flathub apps, all of it lives under the home folder, so a SteamOS update keeps it.
 *
 * Each install is one guarded block: a failure is a warning that names the app, and
 * the rest of the setup carries on.
 */

/** Chrome opens the web apps: Amazon supports Luna in it, and it is a Flatpak. */
export const WEB_APP_BROWSER = "com.google.Chrome";

/** gh_release_file REPO PATTERN [pre]: the address of the newest release's file
 *  whose name matches PATTERN.
 *
 *  It reads GitHub's web pages and never its API, which allows 60 lookups an hour
 *  for the whole network. Needs gh_latest. "pre" is for a project whose releases
 *  are all pre-releases: releases/latest leaves those out, and the feed lists them.
 *
 *  No "${" in it: a template literal. */
export const GH_RELEASE_FILE = String.raw`gh_release_file() {
  local tags tag url
  if [ "$3" = pre ]; then
    tags="$(curl -fsSL "https://github.com/$1/releases.atom" 2>/dev/null | grep -oE '/releases/tag/[A-Za-z0-9._+-]+' | sed 's|.*/||' | awk '!seen[$0]++' | sed -n 1,5p)"
  else
    tags="$(gh_latest "https://github.com/$1/releases/latest")"
  fi
  for tag in $tags; do
    url="$(curl -fsSL "https://github.com/$1/releases/expanded_assets/$tag" 2>/dev/null | python3 -c '
import re, sys
for path in re.findall(r"href=\"(/[^\"]+/releases/download/[^\"]+)\"", sys.stdin.read()):
    if re.search(sys.argv[1], path.rsplit("/", 1)[1]):
        print("https://github.com" + path)
        break
' "$2")"
    if [ -n "$url" ]; then printf '%s\n' "$url"; return 0; fi
  done
  return 1
}`;

/** Install one app from its GitHub release. */
export function deckReleaseInstall(name: string, release: DeckRelease): string {
  const find = `gh_release_file ${shq(release.repo)} ${shq(release.assetPattern)} ${release.prerelease ? "pre" : "stable"}`;
  const failed = (why: string) => `warn ${shq(`failed: ${name}: ${why}`)}`;
  const head = `say ${shq(`Installing ${name} from github.com/${release.repo}`)}
REL_URL="$(${find} || true)"
if [ -z "$REL_URL" ]; then
  ${failed("its GitHub page names no download")}`;
  if (release.kind === "flatpak") {
    // --or-update brings an older copy up to date, but flatpak answers a bundle of
    // the very version that is there with an error, "already installed". Only that
    // answer counts as up to date; it is asked for in English on the second try,
    // so the first one installs the runtime's files for the person's own language.
    return `${head}
else
  REL_TMP="$(mktemp -d "$HOME/.cache/bootible-XXXXXX" 2>/dev/null || mktemp -d)"
  if ! curl -fsSL --retry 2 "$REL_URL" -o "$REL_TMP/app.flatpak"; then
    ${failed("the download stopped")}
  elif flatpak install --user --noninteractive --or-update "$REL_TMP/app.flatpak" && flatpak info --user ${release.ref} >/dev/null 2>&1; then
    ok ${shq(`${name} installed`)}
  else
    case "$(LC_ALL=C flatpak install --user --noninteractive --or-update "$REL_TMP/app.flatpak" 2>&1 || true)" in
      *"already installed"*) ok ${shq(`${name} is already up to date`)} ;;
      *) ${failed("the Flatpak would not install")} ;;
    esac
  fi
  rm -f -- "$REL_TMP/app.flatpak"
  rmdir -- "$REL_TMP" 2>/dev/null || true
fi`;
  }
  const entry = `$HOME/.local/share/applications/bootible-${release.file}.desktop`;
  return `${head}
else
  REL_APP="$HOME/Applications/${release.file}.AppImage"
  mkdir -p "$HOME/Applications" "$HOME/.local/share/applications"
  # Into a file beside it first: a download that stops leaves the old copy whole.
  if curl -fsSL --retry 2 "$REL_URL" -o "$REL_APP.part" && chmod +x "$REL_APP.part" && mv -f -- "$REL_APP.part" "$REL_APP"; then
    cat > "${entry}" <<BOOTIBLE_APP
[Desktop Entry]
Type=Application
Name=${name}
Exec="$REL_APP"
Icon=applications-games
Terminal=false
Categories=Game;
BOOTIBLE_APP
    ok ${shq(`${name} installed`)}
  else
    rm -f -- "$REL_APP.part"
    ${failed("the download stopped")}
  fi
fi`;
}

/** A web app's menu entry, as a double-quoted bash path. */
export function webAppEntry(id: string): string {
  return `"$HOME/.local/share/applications/bootible-${id}.desktop"`;
}

/** A menu entry that opens a website in a Chrome window of its own. Chrome's
 *  Flatpak is also let read /run/udev, without which no page sees a controller. */
export function deckWebApp(id: string, name: string, url: string): string {
  return `if flatpak info --user ${WEB_APP_BROWSER} >/dev/null 2>&1; then
  flatpak override --user --filesystem=/run/udev:ro ${WEB_APP_BROWSER} || warn ${shq(`${name}: Chrome could not be given the controller`)}
  mkdir -p "$HOME/.local/share/applications"
  cat > ${webAppEntry(id)} <<'BOOTIBLE_APP'
[Desktop Entry]
Type=Application
Name=${name}
Exec=flatpak run ${WEB_APP_BROWSER} --app=${url}
Icon=applications-games
Terminal=false
Categories=Game;
BOOTIBLE_APP
  ok ${shq(`${name} added (opens in Chrome)`)}
else
  warn ${shq(`failed: ${name}: Chrome, which it opens in, is not installed`)}
fi`;
}
