import type { DiskRow } from "../../components/DiskPicker";
import { KeptDownloadRow, keptSummary } from "../../components/KeptDownload";
import type {
  MediaActionMethod,
  MediaActionResult,
  MediaMethod,
  MediaWriteMethod,
} from "../../components/MediaBuilder";
import { el } from "../../lib/dom";
import { permissionPrompt, wholeDisks } from "../../lib/host";
import { session } from "../../lib/session";
import { deckState } from "./config";

// How a Steam Deck's setup is applied. These are the methods the shared
// MediaBuilder shows; the writers themselves stay in main, behind the same IPC.

const device = (): string => session.deviceName || "Steam Deck";

const fetchDisks = async (): Promise<DiskRow[]> => {
  const api = window.bootible;
  if (!api?.getUsbDisks) throw new Error("no bridge");
  return api.getUsbDisks();
};

const NO_BRIDGE = {
  started: false,
  error: { message: "Writing a USB only works inside the bootible app." },
};

/** Remember the address this build asks for, so the watch screen can compare. */
function noteIntent(): void {
  session.intendedStaticIp = deckState.staticIp?.ip ?? "";
}

/** Format a stick and carry the setup on it: SteamOS stays as it is. */
function provisionUsb(): MediaWriteMethod {
  return {
    kind: "write",
    id: "usb",
    label: "Build USB",
    intro:
      "Formats a USB drive and puts your setup on it. No download, and SteamOS and your games stay as they are: you run the setup on the Deck in Desktop Mode.",
    flow: {
      writer: "deck-provision",
      // Windows formats and copies onto a mounted volume, so it is picked by drive
      // LETTER. A Mac or Linux has no letters: it erases the whole disk, picked by NUMBER.
      mode: wholeDisks() ? "number" : "letter",
      fetchDisks,
      startMessage: wholeDisks() ? permissionPrompt() : "Getting your setup ready",
      start: async (disk, letter) => {
        noteIntent();
        return (
          (await window.bootible?.writeDeckProvisionUsb?.({
            driveLetter: letter,
            ...(wholeDisks() ? { diskNumber: disk.number } : {}),
            expect: { name: disk.name, sizeGb: disk.sizeGb, ...(disk.id ? { id: disk.id } : {}) },
            config: deckState,
          })) ?? NO_BRIDGE
        );
      },
      cancel: async () => window.bootible?.cancelWrite?.(),
      proceed: async () => window.bootible?.continueWrite?.(),
      eject: async (disk, letter) =>
        (await (wholeDisks()
          ? window.bootible?.ejectUsbDisk?.(disk.number)
          : window.bootible?.ejectUsb?.(letter))) ?? { ok: false },
      nextSteps: () =>
        `Eject the drive and plug it into your ${device()} while it is awake. In Desktop Mode, open the BOOTIBLE drive and run bootible/provision.sh, then follow README.txt.`,
    },
  };
}

/** The reimage's source step: which SteamOS image will be downloaded. */
function steamOsSource(): HTMLElement {
  const root = el("section", "media-step media-source");
  const text = el("p", "media-image-text", "Finding the latest image…");
  text.dataset.field = "image";
  text.setAttribute("role", "status");
  // Focus lands here when the kept download is deleted and its buttons go.
  text.tabIndex = -1;
  let willDownload = "";
  const keptRow = KeptDownloadRow(window.bootible, () => {
    text.textContent = willDownload;
    text.focus();
  });
  root.append(el("p", "media-step-label", "SteamOS image"), text, keptRow.root);
  const failed =
    "Couldn't reach the image server. Check your connection, then open this screen again.";
  void (async () => {
    try {
      const image = await window.bootible?.resolveDeckImage?.();
      if (!image) {
        text.textContent = failed;
        return;
      }
      willDownload = `${image.name} (the latest recovery image). bootible downloads it and keeps it on this computer for next time.`;
      text.textContent = willDownload;
      const kept = await keptRow.load({ kind: "steamos-image", name: image.name });
      if (kept) {
        text.textContent = `${image.name} (the latest recovery image). bootible downloaded it earlier (${keptSummary(kept)}), so nothing is downloaded again.`;
      }
    } catch {
      text.textContent = failed;
    }
  })();
  return root;
}

/** Download SteamOS, flash it to the whole disk and add the setup. */
function reimageUsb(): MediaWriteMethod {
  return {
    kind: "write",
    id: "reimage",
    label: "Full reimage",
    intro:
      "Downloads the latest SteamOS, writes it to the USB drive and adds your setup. Booting the Deck from it and choosing to reinstall erases the Deck, games included.",
    source: steamOsSource,
    flow: {
      writer: "deck-reimage",
      // Flashes the whole disk, so it is picked (and ejected) by disk NUMBER: the
      // payload partition's letter is only assigned by Windows after the flash.
      mode: "number",
      fetchDisks,
      startMessage: permissionPrompt(),
      start: async (disk) => {
        noteIntent();
        return (
          (await window.bootible?.writeDeckReimageUsb?.({
            diskNumber: disk.number,
            expect: { name: disk.name, sizeGb: disk.sizeGb, ...(disk.id ? { id: disk.id } : {}) },
            config: deckState,
          })) ?? NO_BRIDGE
        );
      },
      cancel: async () => window.bootible?.cancelWrite?.(),
      proceed: async () => window.bootible?.continueWrite?.(),
      eject: async (disk) => (await window.bootible?.ejectUsbDisk?.(disk.number)) ?? { ok: false },
      nextSteps: () =>
        `Eject the drive and plug it into your ${device()}. Hold Volume Down and press Power, boot from the USB and choose Wipe Device & Install SteamOS, then follow bootible/README.txt on the BOOTIBLE drive.`,
    },
  };
}

/** Save the setup (provision.sh, config and README) to a folder. */
function exportSetup(): MediaActionMethod {
  return {
    kind: "action",
    id: "export",
    label: "Export",
    intro:
      "Saves your setup (provision.sh, its config and a README) to a folder on this computer, to copy to a Deck yourself. No USB needed, and nothing is uploaded.",
    actionLabel: "Save setup folder…",
    run: async (): Promise<MediaActionResult> => {
      const api = window.bootible;
      if (!api?.exportDeck) return { kind: "cancelled" };
      const result = await api.exportDeck(deckState);
      if (!result) return { kind: "cancelled" }; // the folder picker, or "Replace the folder?"
      if (!result.ok) return { kind: "error", error: result.error };
      return {
        kind: "done",
        receipt: {
          eyebrow: "Exported",
          title: "Setup folder saved",
          sub: "Copy the bootible-deck folder onto a Deck and run bootible/provision.sh in Desktop Mode. Nothing on the Deck has changed yet.",
          rows: [
            ["device", device()],
            ["contains", "provision.sh, config, README"],
            ["saved", result.path],
          ],
          artifactPath: result.path,
        },
      };
    },
  };
}

export function deckMedia(): MediaMethod[] {
  return [provisionUsb(), reimageUsb(), exportSetup()];
}
