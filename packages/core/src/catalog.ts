/**
 * The unified device catalog — one entry per app, carrying how it installs on
 * EACH platform it supports. Presence of an install method = availability on that
 * platform: a `winget` makes it a Windows app, a `flatpak` makes it a Steam Deck
 * app, a `module` is a bootible-managed install (e.g. EmuDeck) available wherever
 * the module runs. The per-device pickers are derived from this (see
 * windowsCatalog / deckCatalog), so adding an app once surfaces it on every
 * platform that can run it. See docs/v2/design-unified-catalog.md.
 *
 * Every winget id is from the existing Windows catalog; every flatpak ref is
 * verified live on Flathub (2026-06). Apps with only one method are genuinely
 * single-platform (PowerToys = Windows-only; RetroDeck = Linux-only).
 */

export type AppCategory =
  | "Utility"
  | "Browser"
  | "Communication"
  | "Media"
  | "AI"
  | "Frontend"
  | "Launcher"
  | "Streaming"
  | "Emulator"
  | "Controller"
  | "Dev"
  | "Productivity"
  | "Network"
  | "Remote"
  | "Password";

export interface CatalogApp {
  /** Stable slug shared across platforms + used in config selections. */
  id: string;
  name: string;
  category: AppCategory;
  desc?: string;
  note?: string;
  /** Pre-ticked when its group is enabled (the v1 recommended set). */
  recommended?: boolean;
  /** Windows install via winget (or the Microsoft Store for product-id apps). */
  winget?: {
    id: string;
    source?: "msstore";
    /** Other winget ids the same app is listed under once installed. Verify
     *  takes any of them as the app being there. */
    also?: string[];
    /** winget only starts the maker's own installer, which the person finishes
     *  on the device: winget reports success before anything is installed. */
    opensInstaller?: boolean;
  };
  /** Steam Deck install via `flatpak install --user <ref>`. */
  flatpak?: string;
  /** Steam Deck install from a GitHub release, for an app that isn't on Flathub. */
  deckRelease?: DeckRelease;
  /** A service its maker offers as a website, with no app to install (e.g. Amazon
   *  Luna). Windows and the Steam Deck get a shortcut that opens it in a window
   *  of its own. Not Android: there it would only be a page open in the browser. */
  webApp?: { url: string };
  /** A bootible-managed install instead of a single package (e.g. EmuDeck). When
   *  set without winget/flatpak, the app is available on both platforms. */
  module?: string;
  /** Windows install from a GitHub release (for apps not on winget/Store, e.g.
   *  Greenlight). Resolves the latest release, downloads the matching asset, and
   *  installs it silently in the user session. */
  githubRelease?: GithubReleaseInstall;
  /** Windows install from the maker's own site, for an app winget cannot install. */
  makerDownload?: MakerDownload;
  /** Android install, pushed from the PC over ADB (`adb install`). */
  android?: AndroidInstall;
  /** Configured on the device-setup screen (e.g. Sunshine, set up with credentials
   *  there), so it's hidden from the app picker to avoid a duplicate entry. Still
   *  installed — by the setup/streaming flow, not an app selection. */
  setupOnly?: boolean;
}

export interface AndroidInstall {
  /** The applicationId — what an already-installed check or Verify looks for. */
  package: string;
  source: AndroidSource;
  /** For a project whose per-processor builds are separate apps: each build's
   *  package by processor type. The first of the device's types (preferred
   *  first) listed here wins, so list the 64-bit type too; otherwise `package`. */
  abiPackages?: Readonly<Record<string, string>>;
  /** The Play Store's copy, when the maker gives it another package from its own
   *  download. A device that has it already has the app, so bootible doesn't add
   *  a second one. */
  playPackage?: string;
  /** Where Obtainium follows this app's releases, when that is not a GitHub
   *  source it can work out for itself: a GitLab project's address, or a project
   *  on a site Obtainium has to be told the kind of. */
  obtainium?: string | ObtainiumFollow;
  /** The group it is listed in on Android, when that is not the app's own
   *  category (ES-DE: with the emulators on a desktop, a front end here). */
  category?: AppCategory;
  /** The app this one adds to (its catalog id). It is offered as a tick box
   *  under that app and is only ever picked with it. */
  under?: string;
}

/** A project Obtainium can only follow when told what kind of site it is on. */
export interface ObtainiumFollow {
  /** The project's address. */
  url: string;
  /** Obtainium's own name for the kind of site ("Codeberg" is any Forgejo site). */
  source: string;
  /** Which APK of a release to take, as a pattern, when there are several. */
  apk?: string;
  /** The project ships builds as pre-releases, so Obtainium takes those too. */
  prerelease?: boolean;
}

/** The package bootible installs and looks for on a device with these processor
 *  types (preferred first; empty when unknown). */
export function androidPackageFor(android: AndroidInstall, abis: readonly string[]): string {
  for (const abi of abis) {
    const pkg = android.abiPackages?.[abi];
    if (pkg) return pkg;
  }
  return android.package;
}

/** Every package these apps can be on a device under: the one bootible installs,
 *  the one for each processor type, and the Play Store's copy. */
export function androidPackages(apps: readonly CatalogApp[]): Set<string> {
  return new Set(
    apps.flatMap(({ android }) =>
      android
        ? [
            android.package,
            ...Object.values(android.abiPackages ?? {}),
            ...(android.playPackage ? [android.playPackage] : []),
          ]
        : [],
    ),
  );
}

/** Where an Android APK comes from (sources checked live 2026-11; see
 *  docs/v2/research-ayn-thor.md). */
export type AndroidSource =
  /** The newest GitHub release whose asset matches `assetPattern`. `{abi}` in the
   *  pattern stands for the processor type ("arm64-v8a", "armeabi-v7a", …) when
   *  the project ships one build per type: the device's own is picked.
   *  `prerelease`: the project ships betas as pre-releases, so consider those too.
   *  `tagPattern` (a regex): the repository releases more than one app, and this
   *  one's releases are the tags that match. */
  | {
      kind: "github";
      repo: string;
      assetPattern: string;
      prerelease?: boolean;
      tagPattern?: string;
    }
  /** f-droid.org's build of `package`. */
  | { kind: "fdroid" }
  /** The vendor's own download page or feed: no fixed "latest" URL, so the newest
   *  APK is resolved from it. */
  | { kind: "vendor"; page: string }
  /** The vendor's own address that always gives the newest APK. */
  | { kind: "url"; url: string }
  /** Play Store only: listed at the end of a setup, where the user opens each
   *  app's page and taps Install. */
  | { kind: "play" }
  /** Sold or gated (e.g. a Patreon download): the user gets the APK from `page`
   *  and chooses the file, and bootible installs it. */
  | { kind: "byo"; page: string };

/** Play-only Android install. */
function play(pkg: string): AndroidInstall {
  return { package: pkg, source: { kind: "play" } };
}

/** Android install from a GitHub release asset. */
function gh(pkg: string, repo: string, assetPattern: string, prerelease?: boolean): AndroidInstall {
  return {
    package: pkg,
    source: { kind: "github", repo, assetPattern, ...(prerelease ? { prerelease } : {}) },
  };
}

/** Android install from f-droid.org. */
function fdroid(pkg: string): AndroidInstall {
  return { package: pkg, source: { kind: "fdroid" } };
}

/** A Steam Deck install from a GitHub release asset. */
export type DeckRelease = {
  /** "owner/repo". */
  repo: string;
  /** Regex (string) matched against asset names. */
  assetPattern: string;
  /** Every release of the project is marked a pre-release, which GitHub's
   *  "latest release" address leaves out. */
  prerelease?: boolean;
} & (
  | {
      /** A .flatpak bundle: one app, whose runtime comes from Flathub. */
      kind: "flatpak";
      /** The application id inside the bundle. */
      ref: string;
    }
  | {
      /** A program in one file, kept in ~/Applications with a menu entry. */
      kind: "appimage";
      /** Its file name there, without ".AppImage". */
      file: string;
    }
);

export interface GithubReleaseInstall {
  /** "owner/repo", e.g. "unknownskl/greenlight". */
  repo: string;
  /** Every release of the project is marked a pre-release, which GitHub's
   *  "latest release" address leaves out. */
  prerelease?: boolean;
  /** Regex (string) matched against asset names, e.g. "^Greenlight-Setup-.*\\.exe$". */
  assetPattern: string;
  /** Silent-install args for the downloaded installer, e.g. "/S" (NSIS). */
  silentArgs: string;
  /** Wildcard for its Add/Remove Programs name, so Verify can find it (winget
   *  doesn't list it), e.g. "Greenlight*". */
  displayName: string;
}

/** A Windows install from the maker's own site, for an app winget cannot install
 *  (its listing there is dead or years old). bootible reads `page`, takes the
 *  first link matching `link`, and runs or unpacks what it downloads. */
export type MakerDownload = {
  /** A page or listing on the maker's site that names the current download. */
  page: string;
  /** Regex (string) for the download link in that page's text. It names the
   *  maker's host in full, so nothing is fetched from anywhere else. */
  link: string;
} & (
  | {
      kind: "installer";
      /** Silent-install args, e.g. "/S" (NSIS). */
      silentArgs: string;
      /** Wildcard for its Add/Remove Programs name: how a second run and Verify
       *  know it is there. */
      displayName: string;
    }
  | {
      kind: "archive";
      /** Folder it is unpacked into, under the person's own programs folder.
       *  Also the Start menu shortcut's name, so no characters a file name
       *  cannot hold. */
      folder: string;
      /** The program inside the archive: found by name, and what the shortcut opens. */
      exe: string;
    }
);

export const CATALOG: readonly CatalogApp[] = [
  // ── Utilities ──────────────────────────────────────────────────────────────
  {
    id: "powertoys",
    name: "PowerToys",
    category: "Utility",
    recommended: true,
    winget: { id: "Microsoft.PowerToys" },
  },
  {
    id: "7zip",
    name: "7-Zip",
    category: "Utility",
    recommended: true,
    winget: { id: "7zip.7zip" },
  },
  {
    id: "everything",
    name: "Everything",
    category: "Utility",
    recommended: true,
    winget: { id: "voidtools.Everything" },
  },
  {
    id: "terminal",
    name: "Windows Terminal",
    category: "Utility",
    recommended: true,
    winget: { id: "Microsoft.WindowsTerminal" },
  },
  {
    id: "pwsh7",
    name: "PowerShell 7",
    category: "Utility",
    winget: { id: "Microsoft.PowerShell" },
  },
  {
    id: "flatseal",
    name: "Flatseal",
    category: "Utility",
    recommended: true,
    flatpak: "com.github.tchx84.Flatseal",
    note: "Manage Flatpak permissions — highly recommended.",
  },
  {
    id: "syncthing",
    name: "Syncthing",
    category: "Utility",
    flatpak: "com.github.zocker_160.SyncThingy",
  },
  {
    id: "qbittorrent",
    name: "qBittorrent",
    category: "Utility",
    flatpak: "org.qbittorrent.qBittorrent",
  },
  {
    id: "filezilla",
    name: "FileZilla",
    category: "Utility",
    flatpak: "org.filezillaproject.Filezilla",
  },
  // Android-only utilities. Obtainium keeps GitHub-sourced apps updated after setup.
  {
    id: "obtainium",
    name: "Obtainium",
    category: "Utility",
    recommended: true,
    desc: "Keeps apps installed from GitHub up to date",
    android: gh("dev.imranr.obtainium", "ImranR98/Obtainium", "^app-{abi}-release\\.apk$"),
  },
  {
    id: "fdroid",
    name: "F-Droid",
    category: "Utility",
    desc: "Open-source app store",
    android: fdroid("org.fdroid.fdroid"),
  },
  {
    id: "aurorastore",
    name: "Aurora Store",
    category: "Utility",
    desc: "Play Store client without a Google account",
    android: fdroid("com.aurora.store"),
  },
  {
    id: "shizuku",
    name: "Shizuku",
    category: "Utility",
    desc: "Lets apps use system APIs without root",
    android: gh(
      "moe.shizuku.privileged.api",
      "RikkaApps/Shizuku",
      "^shizuku-v[\\d.]+.*-release\\.apk$",
    ),
  },
  {
    id: "mjolnir",
    name: "Mjolnir",
    category: "Utility",
    desc: "Home-button app from the Thor setup guides",
    android: gh("xyz.blacksheep.mjolnir", "blacksheepmvp/mjolnir", "^Mjolnir-v.*\\.apk$"),
  },
  {
    id: "clustertune",
    name: "ClusterTune",
    category: "Utility",
    desc: "Per-cluster CPU limits (underclocking)",
    android: gh("com.aure.clustertune", "AurelioB/ClusterTune", "^ClusterTune-v[\\d.]+\\.apk$"),
  },
  {
    id: "pulse",
    name: "Pulse",
    category: "Utility",
    desc: "CPU and GPU limits that hold a target frame rate, no root",
    android: gh("com.kei.pulse", "keiretrogaming/pulse", "^PULSE-v[\\d.]+\\.apk$"),
  },
  {
    id: "wayfinder",
    name: "Thor Wayfinder",
    category: "Utility",
    desc: "Moves apps between the Thor's screens, per-game controls",
    android: gh("app.wayfinder", "Thor-Wayfinder/thor-wayfinder", "^wayfinder-[\\d.]+\\.apk$"),
  },
  {
    id: "thorvolumelink",
    name: "Thor Volume Link",
    category: "Utility",
    desc: "One volume for both of the Thor's screens",
    android: gh(
      "io.github.thorvolume.control",
      "pth2000/ThorVolumeLink",
      "^ThorVolumeLink-v[\\d.]+-standard\\.apk$",
    ),
  },
  {
    id: "thortune",
    name: "ThorTune",
    category: "Utility",
    desc: "Speaker equaliser for the Thor",
    android: gh("com.androosio.thortune", "androosio/thortune", "^ThorTune_[\\d.]+_release\\.apk$"),
  },
  {
    id: "odintools",
    name: "Odin Tools",
    category: "Utility",
    desc: "Quick tiles and display saturation; made for the Odin 2",
    android: gh("de.langerhans.odintools", "langerhans/OdinTools", "^OdinTools-[\\d.]+\\.apk$"),
  },
  {
    id: "mimir",
    name: "Mimir",
    category: "Utility",
    desc: "ROM library tools: converts files, makes frontend shortcuts",
    android: gh("pup.app.mimir", "ItsRetroPup/Mimir", "^Mimir\\.v[\\d.]+\\.apk$"),
  },
  {
    id: "chdroid",
    name: "CHDroid",
    category: "Utility",
    desc: "Converts disc images to CHD on the device",
    android: gh("it.ottaviomiele.chd", "Ottavio97/CHDroid", "^app-{abi}-release\\.apk$"),
  },

  // ── Browsers (Chrome replaces Chromium; both sides match) ────────────────────
  {
    id: "firefox",
    name: "Firefox",
    category: "Browser",
    winget: { id: "Mozilla.Firefox" },
    flatpak: "org.mozilla.firefox",
    // Mozilla's version list names the release; its download server has the APK.
    android: {
      package: "org.mozilla.firefox",
      source: {
        kind: "vendor",
        page: "https://product-details.mozilla.org/1.0/mobile_versions.json",
      },
    },
  },
  {
    id: "chrome",
    name: "Chrome",
    category: "Browser",
    // Google.Chrome downloads from an address Google replaces at each release, so
    // its listed hash is wrong until the listing catches up: it failed on a real
    // Ally on 10 and 11 December 2026. The EXE package's address carries the version.
    winget: { id: "Google.Chrome.EXE", also: ["Google.Chrome"] },
    flatpak: "com.google.Chrome",
    android: play("com.android.chrome"),
  },
  {
    id: "opera",
    name: "Opera",
    category: "Browser",
    winget: { id: "Opera.Opera" },
    flatpak: "com.opera.Opera",
    android: play("com.opera.browser"),
  },

  // ── Communication ────────────────────────────────────────────────────────────
  {
    id: "discord",
    name: "Discord",
    category: "Communication",
    winget: { id: "Discord.Discord" },
    flatpak: "com.discordapp.Discord",
    android: play("com.discord"),
  },
  {
    id: "signal",
    name: "Signal",
    category: "Communication",
    winget: { id: "OpenWhisperSystems.Signal" },
    flatpak: "org.signal.Signal",
    android: {
      package: "org.thoughtcrime.securesms",
      source: { kind: "vendor", page: "https://updates.signal.org/android/latest.json" },
    },
  },
  {
    id: "telegram",
    name: "Telegram",
    category: "Communication",
    winget: { id: "Telegram.TelegramDesktop" },
    flatpak: "org.telegram.desktop",
    // Telegram's own download is a separate app from the Play Store's, and
    // updates itself.
    android: {
      package: "org.telegram.messenger.web",
      source: { kind: "url", url: "https://telegram.org/dl/android/apk" },
      playPackage: "org.telegram.messenger",
    },
  },
  { id: "slack", name: "Slack", category: "Communication", flatpak: "com.slack.Slack" },
  { id: "element", name: "Element (Matrix)", category: "Communication", flatpak: "im.riot.Riot" },
  { id: "zoom", name: "Zoom", category: "Communication", flatpak: "us.zoom.Zoom" },

  // ── Media ────────────────────────────────────────────────────────────────────
  {
    id: "vlc",
    name: "VLC",
    category: "Media",
    winget: { id: "VideoLAN.VLC" },
    flatpak: "org.videolan.VLC",
    android: {
      package: "org.videolan.vlc",
      source: { kind: "vendor", page: "https://get.videolan.org/vlc-android/last/" },
    },
  },
  {
    id: "spotify",
    name: "Spotify",
    category: "Media",
    winget: { id: "Spotify.Spotify" },
    flatpak: "com.spotify.Client",
    android: play("com.spotify.music"),
  },
  {
    id: "applemusic",
    name: "Apple Music",
    category: "Media",
    winget: { id: "9PFHDD62MXS1", source: "msstore" },
  },
  {
    id: "plex",
    name: "Plex",
    category: "Media",
    winget: { id: "XP9CDQW6ML4NQN", source: "msstore" },
    flatpak: "tv.plex.PlexDesktop",
    android: play("com.plexapp.android"),
  },
  {
    id: "jellyfin",
    name: "Jellyfin",
    category: "Media",
    winget: { id: "Jellyfin.JellyfinMediaPlayer" },
    flatpak: "org.jellyfin.JellyfinDesktop",
    // "proprietary" is the build with Chromecast support, as on the Play Store.
    android: gh(
      "org.jellyfin.mobile",
      "jellyfin/jellyfin-android",
      "^jellyfin-android-v[\\d.]+-proprietary-release\\.apk$",
    ),
  },

  // ── AI ───────────────────────────────────────────────────────────────────────
  {
    id: "claude",
    name: "Claude",
    category: "AI",
    winget: { id: "Anthropic.Claude" },
    android: play("com.anthropic.claude"),
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    category: "AI",
    winget: { id: "9NT1R1C2HH7J", source: "msstore" },
    android: play("com.openai.chatgpt"),
  },
  // Android-only: Google ships Gemini as an app on Android, as a web page elsewhere.
  { id: "gemini", name: "Gemini", category: "AI", android: play("com.google.android.apps.bard") },

  // ── Game launchers ───────────────────────────────────────────────────────────
  // Steam is winget-only: on a Steam Deck it IS the OS, so we never offer a Steam
  // Flatpak there.
  {
    id: "steam",
    name: "Steam",
    category: "Launcher",
    recommended: true,
    winget: { id: "Valve.Steam" },
  },
  { id: "gog", name: "GOG Galaxy", category: "Launcher", winget: { id: "GOG.Galaxy" } },
  {
    id: "epic",
    name: "Epic Games Launcher",
    category: "Launcher",
    winget: { id: "EpicGames.EpicGamesLauncher" },
  },
  { id: "ea", name: "EA App", category: "Launcher", winget: { id: "ElectronicArts.EADesktop" } },
  {
    id: "ubisoft",
    name: "Ubisoft Connect",
    category: "Launcher",
    winget: { id: "Ubisoft.Connect" },
  },
  { id: "amazon", name: "Amazon Games", category: "Launcher", winget: { id: "Amazon.Games" } },
  { id: "playnite", name: "Playnite", category: "Launcher", winget: { id: "Playnite.Playnite" } },
  {
    id: "heroic",
    name: "Heroic (Epic / GOG)",
    category: "Launcher",
    flatpak: "com.heroicgameslauncher.hgl",
  },
  { id: "lutris", name: "Lutris", category: "Launcher", flatpak: "net.lutris.Lutris" },
  { id: "bottles", name: "Bottles", category: "Launcher", flatpak: "com.usebottles.bottles" },
  // Android-only: PC-game launchers and the frontends the Thor setup guides use.
  {
    id: "droiddeck",
    name: "DroidDeck",
    category: "Launcher",
    desc: "SteamOS-style Steam, Proton and desktop on Android (needs ~4 GB)",
    android: gh("com.droiddeck.launcher", "Droid-Deck/DroidDeck", "^DroidDeck-[\\d.]+\\.apk$"),
  },
  {
    id: "gamenative",
    name: "GameNative",
    category: "Launcher",
    desc: "Runs your Steam library on Android",
    android: gh("app.gamenative", "utkarshdalal/GameNative", "^gamenative-v[\\d.]+\\.apk$"),
  },
  {
    id: "gamehublite",
    name: "GameHub Lite",
    category: "Launcher",
    desc: "Windows / Steam games on Android",
    android: gh("gamehub.lite", "Producdevity/gamehub-lite", "^GameHub-Lite-v[\\d.]+\\.apk$"),
  },
  {
    id: "cocoon",
    name: "Cocoon",
    category: "Frontend",
    desc: "Frontend built for dual-screen handhelds (beta)",
    android: gh(
      "rip.moth.cocoonshell",
      "KansoMirai/CocoonFE",
      // Release files have been cocon-311, cocoon-312 and cocoon-beta-3-13.
      "^coco?o?n-(?:beta-)?[\\d-]+\\.apk$",
      true,
    ),
  },
  {
    id: "argosy",
    name: "Argosy (RomM)",
    category: "Utility",
    desc: "RomM's Android app: syncs, installs and launches your RomM library",
    android: gh("com.nendo.argosy", "rommapp/argosy-launcher", "^argosy-v[\\d.]+\\.apk$"),
  },
  {
    id: "daijisho",
    name: "Daijishō",
    category: "Frontend",
    desc: "Emulation frontend",
    android: gh("com.magneticchen.daijishou", "TapiocaFox/Daijishou", "^\\d+\\.apk$"),
  },
  {
    id: "neostation",
    name: "NeoStation",
    category: "Frontend",
    desc: "Open-source emulation frontend with a setup wizard",
    android: gh(
      "com.neogamelab.neostation",
      "misobadev/neostation-frontend",
      "^neostation-android-{abi}-[\\w.+-]+\\.apk$",
    ),
  },
  {
    id: "jump",
    name: "Jump",
    category: "Frontend",
    desc: "Box-art frontend by Ryan Retro, with dual-screen support",
    // $3 on Patreon only (no public download), so the user brings the APK.
    android: {
      package: "com.ryanretro.jump",
      source: { kind: "byo", page: "https://www.patreon.com/c/RyanRetro" },
    },
  },
  {
    id: "consolelauncher",
    name: "Console Launcher",
    category: "Frontend",
    desc: "Frontend with dual-screen support (beta)",
    android: gh(
      "com.k2.consolelauncher",
      "likeich/console-launcher",
      "^ConsoleLauncher-v[\\w.\\-]+\\.apk$",
      true,
    ),
  },

  // Launchers for fan-made PC and Android ports of console games. None of them
  // supplies a game: each asks for the player's own copy.
  {
    id: "quiver",
    name: "Quiver Launcher",
    category: "Launcher",
    desc: "Finds, installs and updates fan-made ports of console games; uses your own copies",
    githubRelease: {
      repo: "QuiverLauncher/quiver-launcher",
      assetPattern: "^QuiverLauncher_[\\d.]+_x64-setup\\.exe$",
      silentArgs: "/S",
      displayName: "Quiver Launcher*",
    },
    deckRelease: {
      kind: "flatpak",
      ref: "com.quiverlauncher.QuiverLauncher",
      repo: "QuiverLauncher/quiver-launcher",
      assetPattern: "^QuiverLauncher_[\\d.]+_x86_64\\.flatpak$",
    },
    android: gh(
      "com.quiverlauncher.app",
      "QuiverLauncher/quiver-launcher",
      "^QuiverLauncher_[\\d.]+_arm64\\.apk$",
    ),
  },
  {
    id: "decompbuddy",
    name: "Decomp Buddy",
    category: "Launcher",
    desc: "Sets up fan-made ports and decompilations from your own game files",
    githubRelease: {
      repo: "TanookiStudios/decomp-buddy",
      assetPattern: "^Decomp\\.Buddy\\.Setup\\.[\\d.]+\\.exe$",
      silentArgs: "/S",
      displayName: "Decomp Buddy*",
    },
    deckRelease: {
      kind: "flatpak",
      ref: "com.tanookistudios.DecompBuddy",
      repo: "TanookiStudios/decomp-buddy",
      assetPattern: "^Decomp\\.Buddy-x86_64\\.flatpak$",
    },
    // Only some of its releases carry the Android build; its download page always
    // links the current one.
    android: {
      package: "com.tanookistudios.decompbuddy",
      source: { kind: "vendor", page: "https://decompbuddy.com/download" },
    },
  },
  {
    id: "recomplauncher",
    name: "RecompLauncher",
    category: "Launcher",
    desc: "Installs and updates recompiled console games; uses your own copies (beta)",
    githubRelease: {
      repo: "elripalda/RecompLauncher",
      assetPattern: "^RecompLauncher_[\\w.-]+_x64-setup\\.exe$",
      prerelease: true,
      silentArgs: "/S",
      displayName: "RecompLauncher*",
    },
    deckRelease: {
      kind: "appimage",
      file: "RecompLauncher",
      repo: "elripalda/RecompLauncher",
      assetPattern: "^RecompLauncher_[\\w.-]+_amd64\\.AppImage$",
      prerelease: true,
    },
    android: gh(
      "com.recomplauncher.app",
      "elripalda/RecompLauncher",
      "^RecompLauncher_[\\w.-]+_arm64\\.apk$",
      true,
    ),
  },

  // ── Game streaming ───────────────────────────────────────────────────────────
  {
    id: "moonlight",
    name: "Moonlight (client)",
    category: "Streaming",
    winget: { id: "MoonlightGameStreamingProject.Moonlight" },
    flatpak: "com.moonlight_stream.Moonlight",
    android: gh(
      "com.limelight",
      "moonlight-stream/moonlight-android",
      "^app-nonRoot-release\\.apk$",
    ),
  },
  {
    id: "artemis",
    name: "Artemis (Moonlight fork)",
    category: "Streaming",
    desc: "Moonlight fork with extra features for Apollo hosts",
    android: gh(
      "com.limelight.noir",
      "ClassicOldSong/moonlight-android",
      "^artemis-nonRoot_game-release\\.apk$",
      true,
    ),
  },
  {
    id: "sunshine",
    name: "Sunshine (server)",
    category: "Streaming",
    winget: { id: "LizardByte.Sunshine" },
    flatpak: "dev.lizardbyte.app.Sunshine",
    setupOnly: true, // configured (with creds) on the device-setup streaming section
  },
  {
    id: "apollo",
    name: "Apollo (server)",
    category: "Streaming",
    desc: "Sunshine fork that gives each device you stream to a screen of its own. Use it or Sunshine, not both",
    // winget lists Apollo's installer as a portable program, so winget would
    // copy the installer and never run it. Installed from its GitHub release.
    githubRelease: {
      repo: "ClassicOldSong/Apollo",
      assetPattern: "^Apollo-[\\d.]+\\.exe$",
      silentArgs: "/S",
      displayName: "Apollo",
    },
  },
  { id: "parsec", name: "Parsec", category: "Streaming", winget: { id: "Parsec.Parsec" } },
  {
    id: "steamlink",
    name: "Steam Link",
    category: "Streaming",
    winget: { id: "Valve.SteamLink" },
    android: {
      package: "com.valvesoftware.steamlink",
      source: {
        kind: "url",
        url: "https://media.steampowered.com/steamlink/android/latest/steamlink-android.apk",
      },
    },
  },
  {
    id: "chiaki",
    name: "Chiaki-ng (PlayStation)",
    category: "Streaming",
    winget: { id: "Streetpea.Chiaki-ng" },
    flatpak: "io.github.streetpea.Chiaki4deck",
  },
  {
    id: "geforcenow",
    name: "GeForce NOW",
    category: "Streaming",
    winget: { id: "NVIDIA.GeForceNow" },
    android: play("com.nvidia.geforcenow"),
  },
  {
    id: "luna",
    name: "Amazon Luna",
    category: "Streaming",
    desc: "Cloud gaming in a browser window; US, Canada and 12 European countries only",
    // Amazon makes no Luna app for Windows, Linux or Android: it supports Chrome
    // and Edge (its compatible-devices page, December 2026).
    webApp: { url: "https://luna.amazon.com/" },
  },
  {
    id: "xbox",
    name: "Xbox (Game Pass / cloud)",
    category: "Streaming",
    // On Android, Xbox cloud gaming is the Xbox app itself (Greenlight is desktop-only).
    android: play("com.microsoft.xboxone.smartglass"),
  },
  {
    id: "greenlight",
    name: "Greenlight (Xbox / xCloud)",
    category: "Streaming",
    flatpak: "io.github.unknownskl.greenlight",
    // Not on winget/Store — installed from its GitHub release on Windows.
    githubRelease: {
      repo: "unknownskl/greenlight",
      assetPattern: "^Greenlight-Setup-.*\\.exe$",
      silentArgs: "/S",
      displayName: "Greenlight*",
    },
  },

  // ── Emulators (EmuDeck default; RetroDeck Deck-only) ─────────────────────────
  {
    id: "emudeck",
    name: "EmuDeck",
    category: "Emulator",
    recommended: true,
    module: "emudeck",
    // Android: early access on EmuDeck's Patreon only, so the user brings the APK
    // (package read from emudeck-early.apk 0.995, 20 December 2026).
    android: {
      package: "com.emudeck.emudeck",
      source: { kind: "byo", page: "https://www.patreon.com/EmuDeck" },
    },
    desc: "Manager — sets up emulators, cores & folders for you",
  },
  {
    id: "retrodeck",
    name: "RetroDeck",
    category: "Emulator",
    flatpak: "net.retrodeck.retrodeck",
    desc: "All-in-one emulation suite (Linux only)",
  },
  {
    id: "retroarch",
    name: "RetroArch",
    category: "Emulator",
    winget: { id: "Libretro.RetroArch" },
    flatpak: "org.libretro.RetroArch",
    // The Thor guides use the stable APK, not the Play build. The newest version's
    // directory holds RetroArch_aarch64.apk (package com.retroarch.aarch64) and
    // RetroArch_ra32.apk (com.retroarch.ra32), each its own app; the package
    // names the file (RetroArch.apk is com.retroarch).
    android: {
      package: "com.retroarch.aarch64",
      abiPackages: { "arm64-v8a": "com.retroarch.aarch64", "armeabi-v7a": "com.retroarch.ra32" },
      source: { kind: "vendor", page: "https://buildbot.libretro.com/stable/" },
    },
    desc: "Multi-system frontend + cores",
  },
  {
    id: "esde",
    name: "ES-DE",
    category: "Emulator",
    // Not winget: ES-DE moved its downloads off GitLab and winget's listing still
    // points there (404 on a real Ally, 11 December 2026). This file is the one
    // ES-DE's own update check reads.
    makerDownload: {
      page: "https://git.es-de.org/application/es-de-frontend/raw/branch/master/latest_release.json",
      link: 'https://packages\\.es-de\\.org/release/[^"]+/ES-DE_[^"/]+-x64\\.exe',
      kind: "installer",
      silentArgs: "/S",
      displayName: "ES-DE*",
    },
    // Android: paid, sent to its Patreon members, and its maker asks that the
    // APK isn't shared, so the user brings it (package read from ES-DE_3.5.0-65.apk).
    android: {
      package: "org.es_de.frontend",
      source: { kind: "byo", page: "https://www.patreon.com/es_de" },
      category: "Frontend",
    },
    desc: "EmulationStation frontend (left Flathub in 2024)",
  },
  {
    id: "esde-companion",
    name: "ES-DE Companion",
    category: "Frontend",
    desc: "Shows artwork, videos and manuals on the second screen while you browse ES-DE",
    android: {
      ...gh(
        "com.esde.companion",
        "RobZombie9043/es-de-companion",
        "^ES-DE-Companion-v[\\d.]+\\.apk$",
      ),
      under: "esde",
    },
  },
  {
    id: "dolphin",
    name: "Dolphin (GameCube / Wii)",
    category: "Emulator",
    // Not winget: it only lists Dolphin 5.0 from 2016, at an address that answers
    // 403. This is the listing Dolphin's own updater reads; "beta" is its name
    // for the release track.
    makerDownload: {
      page: "https://dolphin-emu.org/update/latest/beta/",
      link: 'https://dl\\.dolphin-emu\\.org/releases/[^"]+-x64\\.7z',
      kind: "archive",
      folder: "Dolphin",
      exe: "Dolphin.exe",
    },
    flatpak: "org.DolphinEmu.dolphin-emu",
    android: fdroid("org.dolphinemu.dolphinemu"),
  },
  {
    id: "pcsx2",
    name: "PCSX2 (PS2)",
    category: "Emulator",
    winget: { id: "PCSX2Team.PCSX2" },
    flatpak: "net.pcsx2.PCSX2",
  },
  {
    id: "armsx2",
    name: "ARMSX2 (PS2)",
    category: "Emulator",
    desc: "PCSX2 port for Android",
    // The Android 13 build (the Thor's stock OS); the release also ships a11/a15 builds.
    android: gh("com.armsx2", "ARMSX2/ARMSX2", "^ARMSX2-[\\d.]+-a13-armv8\\.2-sdk33\\.apk$"),
  },
  {
    id: "ppsspp",
    name: "PPSSPP (PSP)",
    category: "Emulator",
    winget: { id: "PPSSPPTeam.PPSSPP" },
    flatpak: "org.ppsspp.PPSSPP",
    // GitHub releases carry no Android APK and F-Droid lags; ppsspp.org lists the APK.
    android: {
      package: "org.ppsspp.ppsspp",
      source: { kind: "vendor", page: "https://www.ppsspp.org/download/" },
    },
  },
  {
    id: "duckstation",
    name: "DuckStation (PS1)",
    category: "Emulator",
    winget: { id: "Stenzek.DuckStation" },
    flatpak: "org.duckstation.DuckStation",
    android: play("com.github.stenzek.duckstation"),
  },
  {
    id: "cemu",
    name: "Cemu (Wii U)",
    category: "Emulator",
    winget: { id: "Cemu.Cemu" },
    flatpak: "info.cemu.Cemu",
    // Android: the dual-screen fork ("Cemu DS") the Thor setup guides use.
    android: gh("info.cemu.cemu", "sapphirerhodonite/cemu", "^Cemu\\.DualScreen\\.[\\d.]+\\.apk$"),
  },
  {
    id: "azahar",
    name: "Azahar (3DS)",
    category: "Emulator",
    desc: "Citra successor; uses both screens on dual-screen devices",
    android: gh(
      "org.azahar_emu.azahar",
      "azahar-emu/azahar",
      "^azahar-android-vanilla-[\\d.]+\\.apk$",
    ),
  },
  {
    id: "azahar-rf",
    name: "Azahar RF (3DS)",
    category: "Emulator",
    desc: "Experimental Azahar fork for Snapdragon (Adreno) devices; installs beside Azahar",
    // Test builds are azahar-rf-<commit>-rc.apk.
    android: gh("io.github.rfandango.azahar", "rfandango/azahar-rf", "^azahar-rf-[0-9a-f]+\\.apk$"),
  },
  {
    id: "nx2arm",
    name: "nx2Arm (Switch)",
    category: "Emulator",
    desc: "Rebuilds your own Switch games to run natively on the device (alpha)",
    android: gh("com.nx.arm", "zFitness/nx2arm", "^nx2arm-v[\\w.-]+\\.apk$"),
  },
  {
    id: "switchunative",
    name: "SwitchUNative (Switch)",
    category: "Emulator",
    desc: "Runs your own Switch games as native ports",
    android: gh(
      "dev.nxnative.android.switchu",
      "aidencantcode/SwitchUNative",
      "^SwitchUNative-[\\d.]+\\.apk$",
    ),
  },
  {
    id: "xrecomp",
    name: "XRecomp (Xbox, PS1, N64, GameCube, GBA)",
    category: "Emulator",
    desc: "Rebuilds your own console games to run natively; made on an AYN Thor (experimental)",
    // Android only: its Windows and Linux builds are typed commands, and the
    // Windows one needs Python and Visual Studio's build tools.
    android: gh("fr.adserver.xrecomp.shell", "MisterAlex95/Xrecomp", "^xrecomp-v[\\d.]+\\.apk$"),
  },
  {
    id: "eden",
    name: "Eden (Switch)",
    category: "Emulator",
    // Its GitHub releases repo is blocked (HTTP 451); the project's own feed lists
    // the newest build, whose standard APK is Eden-Android-v<ver>-standard.apk.
    android: {
      package: "dev.eden.eden_emulator",
      source: { kind: "vendor", page: "https://stable.eden-emu.dev/latest/release.json" },
      // The project's own Forgejo site holds the releases.
      obtainium: {
        url: "https://git.eden-emu.dev/eden-emu/eden",
        source: "Codeberg",
        apk: "standard\\.apk$",
      },
    },
  },
  {
    id: "vita3k",
    name: "Vita3K (PS Vita)",
    category: "Emulator",
    android: gh(
      "org.vita3k.emulator",
      "Vita3K/Vita3K-builds",
      "^vita3k-\\d+-[0-9a-f]+-android\\.apk$",
    ),
  },
  {
    id: "rpcsx",
    name: "RPCSX (PS3)",
    category: "Emulator",
    desc: "PlayStation 3 emulator, early and demanding; 64-bit devices only",
    android: gh("net.rpcsx", "RPCSX/rpcsx-ui-android", "^rpcsx-release\\.apk$"),
  },
  {
    id: "winlator",
    name: "Winlator (Windows games)",
    category: "Emulator",
    desc: "Runs Windows PC games through Wine + Box64",
    android: gh("com.winlator", "brunodev85/winlator", "^Winlator_[\\d.]+\\.apk$"),
  },
  {
    id: "mgba",
    name: "mGBA (Game Boy Advance)",
    category: "Emulator",
    winget: { id: "JeffreyPfau.mGBA" },
    flatpak: "io.mgba.mGBA",
  },
  {
    id: "melonds",
    name: "melonDS (Nintendo DS)",
    category: "Emulator",
    winget: { id: "melonDS.melonDS" },
    flatpak: "net.kuribo64.melonDS",
    android: gh(
      "me.magnum.melonds",
      "rafaelvcaetano/melonDS-android",
      "^app-gitHub-prod-release\\.apk$",
    ),
  },
  {
    id: "watermelonds",
    name: "WatermelonDS (DS, dual screen)",
    category: "Emulator",
    desc: "melonDS fork that puts the bottom screen on a second display",
    android: gh(
      "me.magnum.melondualds",
      "SapphireRhodonite/WatermelonDS",
      "^WatermelonDS-[\\d.]+\\.apk$",
    ),
  },
  {
    id: "peanuts-native",
    name: "Peanuts Native (Switch games as apps)",
    category: "Emulator",
    desc: "Turns your own Switch game dumps into Android apps, with a companion on the second screen",
    android: gh(
      "dev.nxnative.android.peanuts",
      "igawa6/peanuts-native",
      "^PeanutsNative-[\\d.]+\\.apk$",
    ),
  },
  {
    id: "banana-native",
    name: "Banana Native (Switch games without emulation)",
    category: "Emulator",
    desc: "Runs your own Switch and Switch 2 game dumps on the device's own processor (preview builds)",
    // The project left GitHub for Eden's Forgejo site, where a new team took it
    // over under a new signing key and package. That team has shipped previews
    // only, so the newest release is taken, previews included.
    android: {
      package: "dev.bananative.app",
      source: {
        kind: "vendor",
        page: "https://git.eden-emu.dev/api/v1/repos/Wick3dPhant0m/BananaNative/releases?limit=10",
      },
      obtainium: {
        url: "https://git.eden-emu.dev/Wick3dPhant0m/BananaNative",
        source: "Codeberg",
        apk: "^banana-native-[\\w.-]+\\.apk$",
        prerelease: true,
      },
    },
  },
  {
    id: "pokedaisy",
    name: "PokeDaisy (Pokemon, dual screen)",
    category: "Emulator",
    desc: "Plays your Pokemon games with a live companion on the second screen",
    android: {
      package: "com.pokedaisy.app",
      source: { kind: "vendor", page: "https://pokedaisy.com/" },
      obtainium: "https://gitlab.com/pokedaisy/pokedaisy",
    },
  },

  // ── Controller & modding ─────────────────────────────────────────────────────
  {
    id: "handheldcompanion",
    name: "Handheld Companion",
    category: "Controller",
    winget: { id: "BenjaminLSR.HandheldCompanion" },
  },
  { id: "hidhide", name: "HidHide", category: "Controller", winget: { id: "Nefarius.HidHide" } },
  {
    id: "razersynapse",
    name: "Razer Synapse 4",
    category: "Controller",
    winget: { id: "RazerInc.RazerInstaller.Synapse4", opensInstaller: true },
  },
  {
    id: "8bitdo",
    name: "8BitDo Ultimate Software",
    category: "Controller",
    // Not winget: 8BitDo removes each old version from its site, so winget's
    // listing is dead from the day a new one ships (404 on a real Ally).
    makerDownload: {
      page: "https://app.8bitdo.com/Ultimate-Software-V2/",
      link: "https://support\\.8bitdo\\.com/[^\"' <>]+Software_V2_Windows_[^\"' <>]+\\.zip",
      kind: "archive",
      folder: "8BitDo Ultimate Software",
      exe: "8BitDo Ultimate Software V2.exe",
    },
  },
  {
    id: "vortex",
    name: "Vortex Mod Manager",
    category: "Controller",
    winget: { id: "NexusMods.Vortex" },
  },
  {
    id: "curseforge",
    name: "CurseForge",
    category: "Controller",
    winget: { id: "Overwolf.CurseForge" },
  },
  {
    id: "modrinth",
    name: "Modrinth",
    category: "Controller",
    winget: { id: "Modrinth.ModrinthApp" },
  },

  // ── Dev tools ────────────────────────────────────────────────────────────────
  { id: "git", name: "Git", category: "Dev", winget: { id: "Git.Git" } },
  { id: "python", name: "Python 3.12", category: "Dev", winget: { id: "Python.Python.3.12" } },
  { id: "node", name: "Node.js LTS", category: "Dev", winget: { id: "OpenJS.NodeJS.LTS" } },
  {
    id: "java",
    name: "Java (Temurin 21)",
    category: "Dev",
    winget: { id: "EclipseAdoptium.Temurin.21.JDK" },
  },
  {
    id: "vscode",
    name: "VS Code",
    category: "Dev",
    winget: { id: "Microsoft.VisualStudioCode" },
    flatpak: "com.visualstudio.code",
  },
  {
    id: "obs",
    name: "OBS Studio",
    category: "Dev",
    winget: { id: "OBSProject.OBSStudio" },
    flatpak: "com.obsproject.Studio",
  },
  { id: "neovim", name: "Neovim", category: "Dev", flatpak: "io.neovim.nvim" },

  // ── Productivity ─────────────────────────────────────────────────────────────
  {
    id: "libreoffice",
    name: "LibreOffice",
    category: "Productivity",
    flatpak: "org.libreoffice.LibreOffice",
  },
  { id: "gimp", name: "GIMP", category: "Productivity", flatpak: "org.gimp.GIMP" },
  {
    id: "thunderbird",
    name: "Thunderbird",
    category: "Productivity",
    // Flathub retired org.mozilla.Thunderbird in favour of this one. An install of
    // the old name lands on this name, so a check for the old name never passes
    // (seen on a real Deck, 11 December 2026).
    flatpak: "org.mozilla.thunderbird_esr",
  },

  // ── Network & VPN ────────────────────────────────────────────────────────────
  {
    id: "tailscale",
    name: "Tailscale",
    category: "Network",
    winget: { id: "Tailscale.Tailscale" },
    android: gh(
      "com.tailscale.ipn",
      "tailscale/tailscale-android",
      "^tailscale-android-universal-[\\d.]+\\.apk$",
    ),
  },
  { id: "protonvpn", name: "ProtonVPN", category: "Network", winget: { id: "Proton.ProtonVPN" } },
  { id: "nordvpn", name: "NordVPN", category: "Network", winget: { id: "NordSecurity.NordVPN" } },
  {
    id: "expressvpn",
    name: "ExpressVPN",
    category: "Network",
    winget: { id: "ExpressVPN.ExpressVPN" },
    android: play("com.expressvpn.vpn"),
  },
  {
    id: "surfshark",
    name: "Surfshark",
    category: "Network",
    winget: { id: "Surfshark.Surfshark" },
    android: play("com.surfshark.vpnclient.android"),
  },
  {
    id: "cyberghost",
    name: "CyberGhost",
    category: "Network",
    winget: { id: "CyberGhost.CyberGhost" },
    android: play("de.mobileconcepts.cyberghost"),
  },
  {
    id: "tunnelbear",
    name: "TunnelBear",
    category: "Network",
    winget: { id: "TunnelBear.TunnelBear" },
    android: play("com.tunnelbear.android"),
  },

  // ── Remote access ────────────────────────────────────────────────────────────
  { id: "anydesk", name: "AnyDesk", category: "Remote", flatpak: "com.anydesk.Anydesk" },

  // ── Password managers and 2FA ────────────────────────────────────────────────────────
  {
    id: "1password",
    name: "1Password",
    category: "Password",
    winget: { id: "AgileBits.1Password" },
    flatpak: "com.onepassword.OnePassword",
    android: play("com.onepassword.android"),
  },
  {
    id: "bitwarden",
    name: "Bitwarden",
    category: "Password",
    winget: { id: "Bitwarden.Bitwarden" },
    flatpak: "com.bitwarden.desktop",
    // The repository also releases Bitwarden Authenticator, tagged "-bwa".
    android: {
      package: "com.x8bit.bitwarden",
      source: {
        kind: "github",
        repo: "bitwarden/android",
        assetPattern: "^com\\.x8bit\\.bitwarden\\.apk$",
        tagPattern: "-bwpm$",
      },
    },
  },
  {
    id: "keepassxc",
    name: "KeePassXC",
    category: "Password",
    winget: { id: "KeePassXCTeam.KeePassXC" },
    flatpak: "org.keepassxc.KeePassXC",
  },
  { id: "protonpass", name: "Proton Pass", category: "Password", flatpak: "me.proton.Pass" },
  {
    id: "keepassdx",
    name: "KeePassDX",
    category: "Password",
    desc: "Opens KeePass / KeePassXC databases on Android",
    android: fdroid("com.kunzisoft.keepass.libre"),
  },
  // Android-only: the codes for two-step sign-in. Each is a phone app elsewhere.
  {
    id: "google-authenticator",
    name: "Google Authenticator",
    category: "Password",
    android: play("com.google.android.apps.authenticator2"),
  },
  {
    id: "microsoft-authenticator",
    name: "Microsoft Authenticator",
    category: "Password",
    android: play("com.azure.authenticator"),
  },
  { id: "authy", name: "Authy", category: "Password", android: play("com.authy.authy") },
] as const;

/** True when the app runs on Windows (any of the Windows install methods). */
export function onWindows(app: CatalogApp): boolean {
  return (
    Boolean(app.winget) ||
    Boolean(app.module) ||
    Boolean(app.githubRelease) ||
    Boolean(app.makerDownload) ||
    Boolean(app.webApp)
  );
}

/** True when the app runs on SteamOS (any of the Deck install methods). */
export function onSteamOS(app: CatalogApp): boolean {
  return (
    Boolean(app.flatpak) || Boolean(app.deckRelease) || Boolean(app.webApp) || Boolean(app.module)
  );
}

/** True when the app has an Android build. Being a module doesn't make it one:
 *  a bootible module is a Windows/SteamOS install, not something pushed over ADB. */
export function onAndroid(app: CatalogApp): boolean {
  return Boolean(app.android);
}

/** True when the app starts out picked on Android. An app the person has to
 *  bring the file for never does, whatever it is on a desktop (EmuDeck). */
export function recommendedOnAndroid(app: CatalogApp): boolean {
  return Boolean(app.recommended) && Boolean(app.android) && app.android?.source.kind !== "byo";
}

/** The group an app is listed in on Android. */
export function androidCategory(app: CatalogApp): AppCategory {
  return app.android?.category ?? app.category;
}

/** The Android-installable apps. */
export function androidCatalog(): CatalogApp[] {
  return CATALOG.filter((a) => onAndroid(a) && !a.setupOnly);
}

/** The Windows-installable apps. */
export function windowsCatalog(): CatalogApp[] {
  return CATALOG.filter((a) => onWindows(a) && !a.setupOnly);
}

/** The SteamOS-installable apps. */
export function deckCatalog(): CatalogApp[] {
  return CATALOG.filter((a) => onSteamOS(a) && !a.setupOnly);
}

/** Look up a catalog entry by id. */
export function catalogApp(id: string): CatalogApp | undefined {
  return CATALOG.find((a) => a.id === id);
}

/** The catalog's browsers (Chrome / Firefox / Opera) — the "set as default"
 *  candidates. The UI offers the subset the user actually selected. */
export function browserApps(): CatalogApp[] {
  return CATALOG.filter((a) => a.category === "Browser");
}

export interface CategoryMeta {
  /** Stable group id the renderer keys collapse-state + the Emulators picker off. */
  id: string;
  label: string;
  /** Shared footnote (only used where it's true on every platform the group shows on). */
  note?: string;
}

/** Per-category display metadata for the grouped pickers, in display order. */
export const CATEGORY_META: Record<AppCategory, CategoryMeta> = {
  Utility: { id: "utilities", label: "Desktop utilities" },
  Browser: { id: "browsers", label: "Browsers" },
  Communication: { id: "comms", label: "Communication" },
  Media: { id: "media", label: "Media" },
  AI: { id: "ai", label: "AI tools" },
  Frontend: { id: "frontends", label: "Front ends" },
  Launcher: { id: "launchers", label: "Game launchers" },
  Streaming: { id: "streaming", label: "Game streaming" },
  Emulator: {
    id: "emulators",
    label: "Emulators",
    note: "Emulators only — bring your own legally-owned, first-party backups.",
  },
  Controller: { id: "controller", label: "Controller & modding" },
  Dev: { id: "dev", label: "Dev tools" },
  Productivity: { id: "productivity", label: "Productivity" },
  Network: { id: "network", label: "Network & VPN" },
  Remote: { id: "remote", label: "Remote access" },
  Password: { id: "passwords", label: "Password managers & 2FA" },
};

export const CATEGORY_ORDER: AppCategory[] = [
  "Utility",
  "Browser",
  "Communication",
  "Media",
  "AI",
  "Frontend",
  "Launcher",
  "Streaming",
  "Emulator",
  "Controller",
  "Dev",
  "Productivity",
  "Network",
  "Remote",
  "Password",
];

export interface CategoryGroup {
  category: AppCategory;
  meta: CategoryMeta;
  apps: CatalogApp[];
}

/** Group catalog apps by category, in CATEGORY_ORDER, dropping empty categories.
 *  `categoryOf`: the group an app goes in, where a platform has its own. */
export function groupByCategory(
  apps: CatalogApp[],
  categoryOf: (app: CatalogApp) => AppCategory = (app) => app.category,
): CategoryGroup[] {
  return CATEGORY_ORDER.map((category) => ({
    category,
    meta: CATEGORY_META[category],
    apps: apps.filter((a) => categoryOf(a) === category),
  })).filter((g) => g.apps.length > 0);
}
