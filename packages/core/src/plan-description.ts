// What a setup will do, in plain lines. One source for three readers: the web
// builder's last step, the preview a generated script prints before it changes
// anything, and the tests that hold the two together. It describes the choices;
// it does not look at a device, so it never says what is already installed.

import { allyCatalog } from "./ally-modules";
import type { BootibleConfig } from "./bootible-config";
import { catalogApp } from "./catalog";
import { passwordManagers } from "./deck-apps";
import { type DeckConfig, normalizeDeckConfig } from "./deck-config";
import { REMOVAL_CATALOG } from "./removals";
import type { StaticIp } from "./static-ip";
import { streamingServers } from "./streaming-server";

export type PlanHeading = "Install" | "Change" | "Remove" | "Set up";

export interface PlanSection {
  heading: PlanHeading;
  items: string[];
}

const ORDER: readonly PlanHeading[] = ["Install", "Change", "Remove", "Set up"];

/** Windows modules whose whole job is installing software. */
const INSTALLS: ReadonlySet<string> = new Set([
  "controller",
  "utilities",
  "emudeck",
  "steam",
  "sunshine",
  "moonlight",
  "chiaki",
  "armoury-crate",
]);

class Plan {
  private readonly sections = new Map<PlanHeading, string[]>();
  has(heading: PlanHeading): boolean {
    return (this.sections.get(heading)?.length ?? 0) > 0;
  }
  add(heading: PlanHeading, item: string | undefined): void {
    if (!item) return;
    const list = this.sections.get(heading) ?? [];
    if (!list.includes(item)) list.push(item);
    this.sections.set(heading, list);
  }
  done(): PlanSection[] {
    return ORDER.filter((h) => this.sections.has(h)).map((heading) => ({
      heading,
      items: this.sections.get(heading) ?? [],
    }));
  }
}

const appName = (id: string): string => catalogApp(id)?.name ?? id;

function keys(count: number, githubUser: string | undefined): string {
  const parts: string[] = [];
  if (count > 0) parts.push(`${count} key${count === 1 ? "" : "s"}`);
  if (githubUser) parts.push(`keys from github.com/${githubUser}`);
  return parts.length > 0 ? ` (${parts.join(", and ")})` : "";
}

/** What the generated Windows script will do for this config. */
/** The Sunshine line when the script carries the password saved in the account. */
export const SAVED_SIGN_IN = "Sunshine sign-in, with your saved password";

/** What a plan can't tell from the choices alone. */
export interface PlanOptions {
  /** The script carries a Sunshine password saved in the person's account. */
  savedSunshinePass?: boolean;
}

export function describeWindowsPlan(
  config: BootibleConfig,
  options: PlanOptions = {},
): PlanSection[] {
  const plan = new Plan();
  const settings = config.settings ?? {};
  const chosen = new Set(config.modules ?? []);
  const selectedApps = (settings.selected_apps as string[] | undefined) ?? [];

  const computerName = settings.computer_name as string | undefined;
  if (computerName) plan.add("Change", `Device name: ${computerName}`);
  plan.add("Set up", "A restore point, taken before anything else");

  for (const mod of allyCatalog) {
    if (!chosen.has(mod.id) || mod.planned) continue;
    if (mod.id === "apps") {
      for (const id of selectedApps) plan.add("Install", appName(id));
    } else if (INSTALLS.has(mod.id)) {
      plan.add("Install", mod.name);
    } else if (mod.id === "ssh-key") {
      const count = ((settings.ssh_public_keys as string[] | undefined) ?? []).length;
      const user = settings.ssh_github_user as string | undefined;
      plan.add("Set up", `SSH access${keys(count, user)}`);
    } else if (mod.id === "remote-desktop") {
      plan.add("Set up", "Remote Desktop (skipped on Windows Home)");
    } else if (mod.id === "sunshine-creds") {
      plan.add("Set up", options.savedSunshinePass ? SAVED_SIGN_IN : "Sunshine sign-in");
    } else if (mod.id === "static-ip") {
      const ip = (settings.static_ip as StaticIp | undefined)?.ip;
      plan.add("Change", ip ? `Fixed address: ${ip}` : "Fixed address");
    } else if (mod.id === "windows-defaults") {
      plan.add("Change", mod.name);
      plan.add("Change", "Recall turned off");
      plan.add("Remove", "Copilot app");
    } else if (mod.id === "steam-bigpicture") {
      plan.add("Change", "Start in Steam Big Picture");
    } else {
      plan.add("Change", mod.name);
    }
  }

  const browser = settings.default_browser as string | undefined;
  if (browser && chosen.has("apps") && selectedApps.includes(browser)) {
    plan.add("Change", `Default browser: ${appName(browser)}`);
  }
  const servers = streamingServers(config);
  if (servers) plan.add("Change", `Only ${servers.starts.name} starts with Windows`);

  // The script clears the icons installers drop on the desktop while it runs.
  if (plan.has("Install")) plan.add("Remove", "Desktop shortcuts the installers add");

  const removals = new Set((settings.strip_removals as string[] | undefined) ?? []);
  for (const entry of REMOVAL_CATALOG) if (removals.has(entry.id)) plan.add("Remove", entry.name);

  return plan.done();
}

/** What the generated Steam Deck script will do for this config. */
export function describeDeckPlan(
  input: Partial<DeckConfig>,
  options: PlanOptions = {},
): PlanSection[] {
  const cfg = normalizeDeckConfig(input);
  const plan = new Plan();

  for (const id of cfg.flatpakApps) plan.add("Install", appName(id));
  if (cfg.decky.enabled) {
    plan.add("Install", "Decky Loader");
    for (const name of cfg.decky.plugins) plan.add("Install", `Decky plugin: ${name}`);
  }
  if (cfg.proton.ge) plan.add("Install", "Proton-GE");
  if (cfg.proton.protonUpQt) plan.add("Install", "ProtonUp-Qt");
  if (cfg.proton.protontricks) plan.add("Install", "Protontricks");
  if (cfg.emudeck) plan.add("Install", "EmuDeck");
  if (cfg.sunshine.enabled) plan.add("Install", "Sunshine");
  if (cfg.tailscale) {
    plan.add("Install", "Tailscale");
    plan.add("Install", "Trayscale (the Tailscale tray app)");
  }
  if (cfg.stickdeck) plan.add("Install", "StickDeck");
  if (cfg.waydroid) plan.add("Install", "Waydroid installer");
  for (const pm of passwordManagers(cfg.passwordManagers.managers)) plan.add("Install", pm.name);

  if (cfg.hostname) plan.add("Change", `Device name: ${cfg.hostname}`);
  if (cfg.staticIp?.ip) plan.add("Change", `Fixed address: ${cfg.staticIp.ip}`);
  if (cfg.defaultBrowser && cfg.flatpakApps.includes(cfg.defaultBrowser)) {
    plan.add("Change", `Default browser: ${appName(cfg.defaultBrowser)}`);
  }

  if (cfg.createSnapshot) plan.add("Set up", "A rollback snapshot, taken before anything else");
  if (cfg.keyboardFit)
    plan.add("Set up", "The Steam keyboard fitted to the screen in Desktop Mode");
  if (cfg.wallpaperPath) plan.add("Set up", "Your Desktop Mode wallpaper");
  if (cfg.ssh.enabled) {
    const port = cfg.ssh.port === 22 ? "" : ` on port ${cfg.ssh.port}`;
    plan.add(
      "Set up",
      `SSH access${port}${keys(cfg.ssh.authorizedKeys.length, cfg.ssh.githubUser)}`,
    );
  }
  if (cfg.rdp) plan.add("Set up", "Remote Desktop into Desktop Mode");
  if (cfg.sunshine.enabled && cfg.sunshine.user && (cfg.sunshine.pass || cfg.sunshine.promptPass)) {
    plan.add("Set up", options.savedSunshinePass ? SAVED_SIGN_IN : "Sunshine sign-in");
  }
  return plan.done();
}

const INDENT = "  ";
const LABEL_WIDTH = 11;
const LINE_WIDTH = 78;

/** Lists of names read best run together; changes and access read best one per line. */
const RUN_TOGETHER: ReadonlySet<PlanHeading> = new Set(["Install", "Remove"]);

/** The plan as aligned text lines: the heading sits on the first line of its
 *  section and the rest hang under it. Never an empty line. */
export function planLines(sections: readonly PlanSection[]): string[] {
  const out: string[] = [];
  const hang = INDENT + " ".repeat(LABEL_WIDTH);
  for (const section of sections) {
    if (section.items.length === 0) continue;
    const rows: string[] = [];
    if (RUN_TOGETHER.has(section.heading)) {
      const room = LINE_WIDTH - hang.length;
      let row = "";
      section.items.forEach((item, i) => {
        const piece = i < section.items.length - 1 ? `${item},` : item;
        if (row && row.length + 1 + piece.length > room) {
          rows.push(row);
          row = piece;
        } else {
          row = row ? `${row} ${piece}` : piece;
        }
      });
      if (row) rows.push(row);
    } else {
      rows.push(...section.items);
    }
    rows.forEach((row, i) => {
      out.push(i === 0 ? `${INDENT}${section.heading.padEnd(LABEL_WIDTH)}${row}` : hang + row);
    });
  }
  return out;
}
