import type { BundleFile } from "./bundle";
import type { DeckConfig } from "./deck-config";
import { deckWallpaperFile, normalizeDeckConfig } from "./deck-config";
import { generateDeckProvision } from "./deck-provision";

/**
 * Assemble the files that go on the USB `BOOTIBLE` exFAT partition for a Steam
 * Deck build (the offline carrier validated on real hardware). After SteamOS is
 * installed, the user runs `bootible/provision.sh` once in Desktop Mode; it reads
 * its choices, applies them, and the README lists the few manual finish steps.
 * Paths are relative to the partition root and live under `bootible/` (matching
 * the carrier spike). The app's USB-writer writes these after appending the
 * partition; see docs/v2/linux.
 */

/** The honest "finish on the device" steps, tailored to what was enabled. */
function finishSteps(cfg: DeckConfig): string[] {
  const steps: string[] = [];
  if (cfg.decky.enabled) steps.push("Restart to Gaming Mode to see Decky (… menu → plug icon).");
  if (cfg.emudeck) steps.push("Run the EmuDeck wizard from the Desktop, then Steam ROM Manager.");
  if (cfg.sunshine.enabled && !(cfg.sunshine.user && cfg.sunshine.pass))
    steps.push("Open Sunshine and set credentials at https://localhost:47990.");
  if (cfg.waydroid) steps.push('Run "Waydroid Installer" from the Desktop to install Android.');
  if (cfg.stickdeck) steps.push("Run StickDeck from the Desktop to use the Deck as a controller.");
  if (cfg.tailscale) steps.push("Run `tailscale up` to sign in to your VPN.");
  if (cfg.rdp) {
    const deck = cfg.hostname ?? "<the Deck's address>";
    // Windows' Remote Desktop never asks for a password with KRdp: it sends an
    // empty one and the window opens black, then closes. Save the login first.
    steps.push(
      `Remote Desktop (Desktop Mode) from Windows: run \`cmdkey /generic:TERMSRV/${deck} /user:deck /pass\` once (it asks for the Deck's password), then \`mstsc /v:${deck}\`.`,
    );
  }
  return steps;
}

function readme(cfg: DeckConfig): string {
  const finish = finishSteps(cfg)
    .map((s) => `  - ${s}`)
    .join("\n");
  return `bootible — Steam Deck setup

After SteamOS is installed, switch to Desktop Mode and:
  1. Steam + X opens the on-screen keyboard. If it's cut off at the screen
     edges, open System Settings > Display & Monitor and lower Scale from the
     default 135% until the keyboard fits.${cfg.keyboardFit ? "\n     Setup then makes the keyboard fit at any scale, so you can raise it again." : ""}
  2. Open Konsole.
  3. Run:  passwd   (skip if the Deck already has a password; the script needs it)
  4. Run:  bash /run/media/*/BOOTIBLE/bootible/provision.sh

Plug this stick in while the Deck is awake. If it was in the Deck while it
slept, unplug it and plug it back in first: a Deck that wakes with a stick
still in can keep showing that stick's old files, even after it's rewritten.

Before you take the stick out, eject it on the Deck: in the tray by the
clock, open Disks & Devices and choose Safely remove. Don't take it out, or
write it again on a PC, while the Deck sleeps with it in. On waking, the Deck
can write over the stick, and then neither the Deck nor a PC will open it
until it's written again.

It takes a btrfs snapshot first and installs everything via update-safe methods
(Flatpak / Proton-GE / Decky / Distrobox), so a SteamOS update won't wipe it.

${finish ? `Finish on the device (steps SteamOS needs a human for):\n${finish}\n\n` : ""}Your exact choices are saved in config.json beside this file.
`;
}

export function buildDeckBundle(input: Partial<DeckConfig>): BundleFile[] {
  const picked = normalizeDeckConfig(input);
  // The image rides on the stick beside provision.sh. Everything written to the
  // stick names it by that file name, so the PC's own path stays on the PC.
  const image = picked.wallpaperPath;
  const cfg = image ? { ...picked, wallpaperPath: deckWallpaperFile(image) } : picked;
  const files: BundleFile[] = [
    { path: "bootible/provision.sh", content: generateDeckProvision(cfg) },
    { path: "bootible/config.json", content: `${JSON.stringify(cfg, null, 2)}\n` },
    { path: "bootible/README.txt", content: readme(cfg) },
  ];
  if (image && cfg.wallpaperPath)
    files.push({ path: `bootible/${cfg.wallpaperPath}`, content: "", copyFrom: image });
  return files;
}
