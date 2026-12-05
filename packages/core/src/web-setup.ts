// The web builder's last step: the choices made on bootible.dev become one file
// to download and run on the device. Everything here runs in the browser; the
// choices never leave it.

import type { UsbBuildRequest } from "./app-ipc";
import { buildConfig } from "./bootible-config";
import type { DeckConfig } from "./deck-config";
import { generateDeckProvision } from "./deck-provision";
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
}

function standaloneFor(device: DeviceEntry, madeOn: string): StandaloneOptions {
  return { deviceName: device.name, detect: device.detect, madeOn };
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
    // text. The script asks for it on the device instead.
    sunshinePass: undefined,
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
  // The device is already in use: add to the SSH keys on it, never replace them.
  settings.ssh_keep_existing_keys = true;
  const computerName = windowsComputerName(req.hostname);
  if (computerName) settings.computer_name = computerName;

  const config = buildConfig({
    device: device.id,
    modules: modules.size > 0 ? [...modules] : undefined,
    settings,
  });
  const script = generateStripScript(config, standaloneFor(device, madeOn));
  return {
    filename: "bootible-setup.ps1",
    // Windows PowerShell 5.1 reads a file without a byte-order mark as ANSI.
    content: `﻿${script.replace(/\r?\n/g, "\r\n")}`,
    plan: describeWindowsPlan(config),
  };
}

/** The setup script for a Steam Deck (or another SteamOS handheld). */
export function buildDeckSetup(config: DeckConfig, device: DeviceEntry, madeOn: string): SetupFile {
  // The build id is how the desktop app recognises its own device; there is no app here.
  // A password typed on a web page would sit in the downloaded file in plain
  // text. The script asks for it on the device instead.
  const sunshine = {
    ...config.sunshine,
    pass: undefined,
    promptPass: config.sunshine.enabled && !!config.sunshine.user,
  };
  const input: DeckConfig = { ...config, buildId: undefined, sunshine };
  return {
    filename: "bootible-setup.sh",
    content: generateDeckProvision(input, standaloneFor(device, madeOn)).replace(/\r\n/g, "\n"),
    plan: describeDeckPlan(input),
  };
}
