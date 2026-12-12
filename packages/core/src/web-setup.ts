// The web builder's last step: the choices made on bootible.dev become one file
// to download and run on the device. Everything here runs in the browser; the
// choices never leave it.

import type { UsbBuildRequest } from "./app-ipc";
import { buildConfig } from "./bootible-config";
import type { DeckConfig } from "./deck-config";
import { EMBEDDED_WALLPAPER_FILE, generateDeckProvision } from "./deck-provision";
import { windowsComputerName } from "./hostname";
import { describeDeckPlan, describeWindowsPlan, type PlanSection } from "./plan-description";
import { buildSettings, resolveModules } from "./provisioning-plan";
import type { DeviceEntry } from "./registry";
import { githubUser, type StandaloneOptions } from "./standalone";
import { generateStripScript } from "./strip";

export interface SetupFile {
  filename: string;
  content: string;
  /** What the file's own preview was built from. */
  plan: PlanSection[];
}

/** A Windows build request, plus the two things only a standalone script does. */
export interface WebWindowsRequest extends UsbBuildRequest {
  /** Authorise this GitHub user's public keys for SSH, fetched on the device. */
  sshGithubUser?: string;
  /** Ask for the Sunshine password on the device, so the file never holds it. */
  sunshinePromptPass?: boolean;
  /** The Sunshine password saved in the person's account, unlocked on their
   *  phone. The script sets it without asking, then takes it out of its file. */
  savedSunshinePass?: string;
}

function standaloneFor(
  device: DeviceEntry,
  madeOn: string,
  sunshinePass?: string,
): StandaloneOptions {
  return {
    deviceName: device.name,
    detect: device.detect,
    madeOn,
    ...(sunshinePass ? { sunshinePass } : {}),
  };
}

function randomId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The setup script for a Windows handheld that already runs Windows. */
export function buildWindowsSetup(
  req: WebWindowsRequest,
  device: DeviceEntry,
  madeOn: string,
): SetupFile {
  // A downloaded script carries no images, and it finds the Windows edition out
  // on the device, so neither is taken from the page.
  const choice: WebWindowsRequest = {
    ...req,
    edition: "pro",
    // A password typed on a web page would sit in the downloaded file in plain
    // text, so it is dropped and the script asks on the device. A password saved
    // in the person's account is another matter (`savedSunshinePass`): the
    // script carries it, sets it, and takes it out of its own file.
    sunshinePass: undefined,
    savedSunshinePass: undefined,
    wallpaperPath: undefined,
    lockscreenPath: undefined,
  };
  const modules = new Set(resolveModules(choice));
  const settings: Record<string, unknown> = { ...buildSettings(choice), build_id: randomId() };

  const github = githubUser(req.sshGithubUser);
  if (github) {
    modules.add("ssh-key");
    settings.ssh_github_user = github;
  }
  const sunshineUser = req.sunshineUser?.trim();
  if (req.remoteAccess?.sunshine && sunshineUser) {
    modules.add("sunshine-creds");
    settings.sunshine_user = sunshineUser;
    settings.sunshine_prompt_pass = true;
  }
  const carried = settings.sunshine_prompt_pass === true ? req.savedSunshinePass : undefined;
  // The device is already in use: add to the SSH keys on it, never replace them.
  settings.ssh_keep_existing_keys = true;
  const computerName = windowsComputerName(req.hostname);
  if (computerName) settings.computer_name = computerName;

  const config = buildConfig({
    device: device.id,
    modules: modules.size > 0 ? [...modules] : undefined,
    settings,
  });
  const script = generateStripScript(config, standaloneFor(device, madeOn, carried));
  return {
    filename: "bootible-setup.cmd",
    content: `${WINDOWS_STARTER}\n${script}`.replace(/\r?\n/g, "\r\n"),
    plan: describeWindowsPlan(config, { savedSunshinePass: !!carried }),
  };
}

/** Where the PowerShell begins inside the .cmd. The starter builds this text
 *  from two halves, so the first place the whole of it appears is this line. */
const POWERSHELL_MARK = "#bootible-powershell";

/**
 * The first lines of the Windows file. A default Windows 11 has scripts turned
 * off, so "Run with PowerShell" on a .ps1 is refused before a line of it runs
 * and the window just closes (seen on a real ROG Ally). A .cmd runs on a
 * double-click; this one copies the PowerShell below it to the temp folder,
 * with the byte-order mark Windows PowerShell 5.1 needs to read it as UTF-8,
 * runs that copy with scripts allowed for this one run, and removes the copy
 * when the run is over. cmd.exe reads only
 * as far as `exit /b`, so everything above the mark stays plain ASCII.
 */
const WINDOWS_STARTER = [
  "@echo off",
  "rem bootible setup, made on bootible.dev for one device. Double-click it: it",
  "rem shows what it will do and waits for one key. Nothing on the device changes",
  "rem before that key.",
  'set "BOOTIBLE_CMD=%~f0"',
  `powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $t = [IO.File]::ReadAllText($env:BOOTIBLE_CMD); $p = Join-Path $env:TEMP 'bootible-setup.ps1'; [IO.File]::WriteAllText($p, $t.Substring($t.IndexOf('${POWERSHELL_MARK.slice(0, 9)}' + '${POWERSHELL_MARK.slice(9)}')), (New-Object Text.UTF8Encoding $true)) } catch { Write-Host 'bootible setup could not start:' $_; exit 9 }; & $p; $c = $LASTEXITCODE; Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue; exit $c"`,
  "if %ERRORLEVEL%==9 pause",
  "exit /b %ERRORLEVEL%",
  POWERSHELL_MARK,
].join("\n");

/**
 * The setup script for a Steam Deck (or another SteamOS handheld).
 * @param wallpaperBase64 A JPEG for the Desktop Mode wallpaper, as base64 text.
 *   It is carried inside the script, so making the script uploads nothing.
 * @param savedSunshinePass The Sunshine password saved in the person's account,
 *   unlocked on their phone. The script sets it without asking, then takes it
 *   out of its own file.
 */
export function buildDeckSetup(
  config: DeckConfig,
  device: DeviceEntry,
  madeOn: string,
  wallpaperBase64?: string,
  savedSunshinePass?: string,
): SetupFile {
  // The build id is how the desktop app recognises its own device; there is no app here.
  // A password typed on a web page would sit in the downloaded file in plain
  // text, so it is dropped and the script asks on the device. A saved one is
  // carried apart from the choices and comes out of the file once it is used.
  const sunshine = {
    ...config.sunshine,
    pass: undefined,
    promptPass: config.sunshine.enabled && !!config.sunshine.user,
  };
  const input: DeckConfig = {
    ...config,
    buildId: undefined,
    sunshine,
    // A path on the computer that made the choices means nothing on the Deck.
    // The name is what the Deck's saved choices and Verify go by.
    wallpaperPath: wallpaperBase64 ? EMBEDDED_WALLPAPER_FILE : undefined,
  };
  const carried = sunshine.promptPass ? savedSunshinePass : undefined;
  return {
    filename: "bootible-setup.sh",
    content: generateDeckProvision(
      input,
      standaloneFor(device, madeOn, carried),
      wallpaperBase64,
    ).replace(/\r\n/g, "\n"),
    plan: describeDeckPlan(input, { savedSunshinePass: !!carried }),
  };
}
