import type { LanguageOption, RegionOption, UsbBuildRequest } from "@bootible/core";
import type { DiskRow } from "../../components/DiskPicker";
import { describeDisk } from "../../components/DiskPicker";
import { confirmErase } from "../../components/EraseDialog";
import { Field } from "../../components/Field";
import { KeptDownloadRow, keptSummary } from "../../components/KeptDownload";
import type {
  MediaActionMethod,
  MediaActionResult,
  MediaApplyMethod,
  MediaMethod,
  MediaWriteMethod,
} from "../../components/MediaBuilder";
import type { MediaBlocker, MediaContext } from "../../lib/device-adapter";
import { el } from "../../lib/dom";
import { permissionAhead, permissionPrompt, thisComputer, wholeDisks } from "../../lib/host";
import { rog } from "../../lib/rog-state";
import { session } from "../../lib/session";
import { gatherUsbRequest, isCleanInstall } from "./request";

// How a Windows handheld's setup is applied. These are the methods the shared
// MediaBuilder shows; all the build work stays in main, behind the same IPC.

const device = (): string => session.deviceName || "device";

const USERNAME_MISSING = "Go back to Access and enter a Windows username first.";

/** What the earlier steps still owe before a clean install can be written:
 *  the account bootible creates needs a name. */
export function rogMediaBlockers(): MediaBlocker[] {
  return isCleanInstall() && rog.accountMode === "local" && !rog.acctUser.trim()
    ? [{ message: USERNAME_MISSING, step: "access" }]
    : [];
}

const fetchDisks = async (): Promise<DiskRow[]> => {
  const api = window.bootible;
  if (!api?.getUsbDisks) throw new Error("no bridge");
  return api.getUsbDisks();
};

/** If the user chose to also set up streaming on this computer, do it and report
 *  how it went beside the build. */
async function installHostStreaming(req: UsbBuildRequest, ctx: MediaContext): Promise<void> {
  const which = req.remoteAccessHost;
  if (!which || (!which.sunshine && !which.moonlight)) return;
  ctx.report({ kind: "loading", message: `Setting up streaming on ${thisComputer()}…` });
  try {
    const result = await window.bootible?.installHostStreaming?.(which);
    ctx.report(
      result
        ? {
            kind: result.ok ? "success" : "warning",
            message: `Streaming on ${thisComputer()}:\n${result.output}`,
            steps: result.next?.steps,
            actionLabel: result.next?.page.label,
            onAction: () => void window.bootible?.openPath?.(result.next?.page.url ?? ""),
          }
        : {
            kind: "warning",
            message: `Streaming wasn't set up on ${thisComputer()}: this only works inside the bootible app.`,
          },
    );
  } catch {
    ctx.report({
      kind: "warning",
      message: `Streaming wasn't set up on ${thisComputer()}. You can install Sunshine or Moonlight yourself later.`,
    });
  }
}

function select(label: string): HTMLSelectElement {
  const node = el("select", "form-control");
  node.setAttribute("aria-label", label);
  return node;
}

function fillOptions(node: HTMLSelectElement, options: { value: string; label: string }[]): void {
  node.replaceChildren(
    ...options.map((o) => {
      const opt = document.createElement("option");
      opt.value = o.value;
      opt.textContent = o.label;
      return opt;
    }),
  );
}

/** The install USB's source step: Windows language (which also picks the
 *  download), region, keyboard layout, and the image itself. */
function windowsSource(changed: () => void): HTMLElement {
  const root = el("section", "media-step media-source");
  const lang = select("Windows language");
  lang.dataset.field = "language";
  const langField = Field({
    label: "Windows language",
    control: lang,
    help: "Sets the download and the on-screen language. They always match, so Setup won't ask.",
  });
  const region = select("Region");
  region.dataset.field = "region";
  const regionField = Field({
    label: "Region",
    control: region,
    help: "Sets the time zone and how dates and numbers look. If your country has several time zones, check it in Windows.",
  });
  const keyboard = select("Keyboard layout");
  keyboard.dataset.field = "keyboard";
  const keyboardField = Field({
    label: "Keyboard layout",
    control: keyboard,
    help: "For the on-screen keyboard and any keyboard you plug in.",
  });

  const image = el("div", "media-image");
  const imageLabel = el("p", "media-step-label", "Windows image");
  const imageText = el("p", "media-image-text");
  imageText.dataset.field = "image";
  const browse = el("button", "btn-ghost", "Use a local ISO instead…");
  browse.type = "button";
  browse.dataset.action = "browse-iso";
  const useDownload = el("button", "btn-ghost", "Use the download instead");
  useDownload.type = "button";
  useDownload.dataset.action = "use-download";
  const imageActions = el("div", "media-actions");
  imageActions.append(browse, useDownload);
  // A download kept from an earlier write: where it is, and a way to delete it.
  const keptRow = KeptDownloadRow(window.bootible, () => {
    syncImage();
    browse.focus();
  });
  image.append(imageLabel, imageText, imageActions, keptRow.root);

  const syncImage = (): void => {
    const local = rog.usbState.isoPath;
    imageText.textContent = local
      ? `Using your file: ${local}`
      : "bootible downloads the official Windows 11 image for this language (about 6 GB) and keeps it on this computer for next time.";
    useDownload.hidden = !local;
    changed();
    const isoId = rog.usbState.isoId;
    void keptRow.load(!local && isoId ? { kind: "windows-iso", isoId } : null).then((kept) => {
      if (!kept) return;
      imageText.textContent = `Using the Windows 11 image for this language that bootible downloaded earlier (${keptSummary(kept)}). Nothing is downloaded again.`;
    });
  };

  lang.addEventListener("change", () => {
    rog.usbState.isoId = lang.value;
    syncImage();
  });
  region.addEventListener("change", () => {
    rog.usbState.regionId = region.value;
  });
  keyboard.addEventListener("change", () => {
    rog.usbState.keyboardId = keyboard.value;
  });
  browse.addEventListener("click", () => {
    void (async () => {
      const picked = await window.bootible?.browseIso?.();
      if (!picked) return;
      // The local ISO is the image; the chosen language still sets the answer
      // file's UI language.
      rog.usbState.isoPath = picked;
      syncImage();
    })();
  });
  useDownload.addEventListener("click", () => {
    rog.usbState.isoPath = "";
    syncImage();
    browse.focus();
  });

  void (async () => {
    let langs: LanguageOption[] = [];
    try {
      langs = (await window.bootible?.getLanguages?.()) ?? [];
    } catch {}
    if (langs.length === 0) {
      // An empty list would block the write with no explanation.
      langField.setError(
        "Couldn't load the Windows languages. Go back and open this screen again.",
      );
    } else {
      fillOptions(
        lang,
        langs.map((l) => ({ value: l.isoId, label: l.label })),
      );
      if (langs.some((l) => l.isoId === rog.usbState.isoId)) lang.value = rog.usbState.isoId;
      else rog.usbState.isoId = lang.value;
    }
    let regions: RegionOption[] = [];
    try {
      regions = (await window.bootible?.getRegions?.()) ?? [];
    } catch {}
    fillOptions(
      region,
      regions.map((r) => ({ value: r.id, label: r.label })),
    );
    if (regions.some((r) => r.id === rog.usbState.regionId)) region.value = rog.usbState.regionId;
    else rog.usbState.regionId = region.value;
    fillOptions(keyboard, [
      { value: "", label: "Same as the region" },
      ...regions.map((r) => ({ value: r.id, label: r.label })),
    ]);
    if (regions.some((r) => r.id === rog.usbState.keyboardId)) {
      keyboard.value = rog.usbState.keyboardId;
    } else {
      rog.usbState.keyboardId = "";
    }
    // The language is known now, and with it which kept download applies.
    syncImage();
  })();

  root.append(langField.root, regionField.root, keyboardField.root, image);
  syncImage();
  return root;
}

/** Clean install: flash a Windows install USB that sets the device up unattended. */
function installUsb(ctx: MediaContext): MediaWriteMethod {
  return {
    kind: "write",
    id: "usb",
    label: "Build USB",
    intro: `Writes a Windows install USB for your ${device()}. Booting from it erases the device, installs Windows and applies your setup, with nothing to type.`,
    source: windowsSource,
    flow: {
      writer: "windows-install",
      // Flashed by whole-disk NUMBER (its partitions only get letters after the
      // write), so it is ejected by number too.
      mode: "number",
      fetchDisks,
      blocked: () => {
        // The same reason the top of the screen gives, with its way back.
        const missing = rogMediaBlockers()[0];
        if (missing) return missing.message;
        return rog.usbState.isoId || rog.usbState.isoPath ? "" : "Choose a Windows language first.";
      },
      startMessage: permissionPrompt(),
      start: async (disk) => {
        const api = window.bootible;
        if (!api?.writeUsb) {
          return {
            started: false,
            error: { message: "Writing a USB only works inside the bootible app." },
          };
        }
        const req = gatherUsbRequest();
        session.intendedStaticIp = req.staticIp?.ip ?? "";
        const result = await api.writeUsb({
          ...req,
          diskNumber: disk.number,
          expect: { name: disk.name, sizeGb: disk.sizeGb, ...(disk.id ? { id: disk.id } : {}) },
          isoPath: rog.usbState.isoPath || undefined,
          isoId: rog.usbState.isoId || undefined,
          regionId: rog.usbState.regionId || undefined,
          keyboardId: rog.usbState.keyboardId || undefined,
        });
        if (result.started) void installHostStreaming(req, ctx);
        return result;
      },
      cancel: async () => window.bootible?.cancelWrite?.(),
      proceed: async () => window.bootible?.continueWrite?.(),
      eject: async (disk) => (await window.bootible?.ejectUsbDisk?.(disk.number)) ?? { ok: false },
      nextSteps: () =>
        `Eject the drive, plug it into your ${device()} and boot from it. It erases the device, installs Windows and applies your setup, with nothing to type.`,
    },
  };
}

/** The factory-restore steps the kit is run after. */
function restoreGuide(): HTMLElement {
  const guide = el("details", "media-guide");
  guide.append(el("summary", "", "Restore the factory image first (ASUS Cloud Recovery)"));
  const steps = el("ol", "media-guide-steps");
  for (const step of [
    "Enter the BIOS: tap F12 at the ROG logo, or use Settings, Recovery, Advanced startup, UEFI firmware settings.",
    "Check the BIOS clock is correct. A wrong time blocks Cloud Recovery.",
    "Press Y (or F7, then Advanced) and choose ASUS Cloud Recovery.",
    "Connect Wi-Fi and agree. When asked to back up your files choose Cancel (a fresh machine), then OK to reset.",
  ]) {
    steps.append(el("li", "", step));
  }
  guide.append(
    steps,
    el("p", "form-hint", "The full steps also ship in README-restore.txt inside your kit."),
  );
  return guide;
}

/** Factory image: the kit on a USB drive, from a Mac or Linux. They pick whole
 *  drives, so the drive is always erased. */
function kitWholeDrive(ctx: MediaContext): MediaWriteMethod {
  return {
    kind: "write",
    id: "usb",
    label: "Build USB",
    intro: `Erases a USB drive and puts your setup kit on it. Restore your ${device()}'s factory image, then run the kit on it.`,
    guide: restoreGuide,
    flow: {
      writer: "strip-kit",
      mode: "number",
      fetchDisks,
      startMessage: permissionPrompt(),
      start: async (disk) => {
        const api = window.bootible;
        if (!api?.writeStripKitUsb) {
          return {
            started: false,
            error: { message: "Writing a USB only works inside the bootible app." },
          };
        }
        const req = gatherUsbRequest();
        session.intendedStaticIp = req.staticIp?.ip ?? "";
        const result = await api.writeStripKitUsb({
          ...req,
          diskNumber: disk.number,
          expect: { name: disk.name, sizeGb: disk.sizeGb, ...(disk.id ? { id: disk.id } : {}) },
        });
        if (result.started) void installHostStreaming(req, ctx);
        return result;
      },
      cancel: async () => window.bootible?.cancelWrite?.(),
      proceed: async () => window.bootible?.continueWrite?.(),
      eject: async (disk) => (await window.bootible?.ejectUsbDisk?.(disk.number)) ?? { ok: false },
      nextSteps: () =>
        `Eject the drive and restore the factory image on your ${device()}. Then plug the drive in and run the kit from its bootible-prep folder.`,
      doneTitle: "Kit copied",
    },
  };
}

/** Factory image: copy the kit (the three setup files) onto a USB drive. */
function kitUsb(ctx: MediaContext): MediaWriteMethod {
  return {
    kind: "write",
    id: "usb",
    label: "Build USB",
    intro: `Copies your setup kit onto a USB drive. Restore your ${device()}'s factory image, then run the kit on it.`,
    guide: restoreGuide,
    flow: {
      // Copied onto a mounted volume, so the drive is picked by LETTER. Erasing
      // it first is the user's choice.
      mode: "letter",
      erase: "optional",
      fetchDisks,
      confirm: async (disk, erase) =>
        !erase ||
        confirmErase({
          title: "Erase this drive?",
          target: describeDisk(disk),
          consequence: "then your setup files are copied to it",
          confirmLabel: "Erase and copy",
        }),
      startMessage: "Copying your setup files. If Windows asks for permission, choose Yes.",
      start: async (_disk, letter, erase) => {
        const api = window.bootible;
        if (!api?.saveStripKitUsb) {
          return {
            started: false,
            error: { message: "Copying to a USB only works inside the bootible app." },
          };
        }
        const req = gatherUsbRequest();
        session.intendedStaticIp = req.staticIp?.ip ?? "";
        if (erase) {
          const formatted = (await api.formatUsb?.(letter)) ?? { ok: false };
          // A failed format stops here. Copying onto a drive we failed to erase
          // would end on "copied" for a drive in an unknown state.
          if (!formatted.ok) {
            return {
              started: false,
              error: formatted.error ?? {
                message: "Formatting the drive failed, so nothing was copied. Try again.",
              },
            };
          }
        }
        const saved = await api.saveStripKitUsb(req, letter);
        if (!saved.ok) return { started: false, error: saved.error };
        void installHostStreaming(req, ctx);
        return {
          started: true,
          finished: true,
          message: `Copied to ${saved.path}. Eject the drive, restore the factory image on your ${device()}, then run the kit from the drive.`,
        };
      },
      eject: async (_disk, letter) => (await window.bootible?.ejectUsb?.(letter)) ?? { ok: false },
      nextSteps: "",
      doneTitle: "Kit copied",
    },
  };
}

/** Factory image: save the kit to a folder on this computer. */
function kitFolder(ctx: MediaContext): MediaActionMethod {
  return {
    kind: "action",
    id: "kit",
    label: "Save kit",
    intro: "Saves the three setup files to a folder you choose, to copy to the device yourself.",
    actionLabel: "Choose folder…",
    run: async (): Promise<MediaActionResult> => {
      const api = window.bootible;
      if (!api?.saveStripKitDisk) return { kind: "cancelled" };
      const req = gatherUsbRequest();
      session.intendedStaticIp = req.staticIp?.ip ?? "";
      const saved = await api.saveStripKitDisk(req);
      if (!saved) return { kind: "cancelled" };
      if (!saved.ok) return { kind: "error", error: saved.error };
      void installHostStreaming(req, ctx);
      return {
        kind: "complete",
        title: "Kit saved",
        nextSteps: `Saved the bootible-prep folder to ${saved.path}. Copy it to your ${device()} after restoring the factory image, then run it there.`,
      };
    },
  };
}

/** Save the setup as a config file on this computer. */
function exportConfig(): MediaActionMethod {
  return {
    kind: "action",
    id: "export",
    label: "Export",
    intro:
      "Saves your whole setup as a config file (config.yml) on this computer, to apply later or keep as a record. Nothing is uploaded.",
    actionLabel: "Save config file…",
    run: async (): Promise<MediaActionResult> => {
      const api = window.bootible;
      if (!api?.exportConfig) return { kind: "cancelled" };
      const req = gatherUsbRequest();
      const result = await api.exportConfig(req);
      if (!result) return { kind: "cancelled" };
      if (!result.ok) return { kind: "error", error: result.error };
      return {
        kind: "done",
        receipt: {
          eyebrow: "Exported",
          title: "Config file saved",
          sub: "Saved on this computer. Nothing was uploaded and nothing on the device changed.",
          rows: [
            ["device", session.deviceName],
            ["format", "config.yml"],
            ["saved", result.path],
          ],
          artifactPath: result.path,
        },
      };
    },
  };
}

/** Apply the setup to the Windows this app is running on. */
function runOnDevice(): MediaApplyMethod {
  return {
    kind: "apply",
    id: "device",
    label: "Run on device",
    intro: `Applies your setup now, to the Windows that is already installed on this device, with restore points before and after. You can follow each step here. ${permissionAhead()}`,
    flow: {
      actionLabel: "Apply now",
      // Only a handheld can be configured in place: on any other PC this stays
      // here, disabled, and says why.
      unavailable: async () =>
        (await window.bootible?.getDevice?.())
          ? ""
          : "bootible isn't running on a supported handheld. Run bootible on the handheld itself to apply there, or build a USB from this PC.",
      deviceName: device,
      waitingMessage: permissionPrompt,
      api: () => {
        const api = window.bootible;
        const onProgress = api?.onApplyProgress;
        if (!api?.applyDevice || !onProgress) return undefined;
        return {
          // The FULL chosen config (base, modifiers, removals), the same request
          // every other method sends.
          apply: () => api.applyDevice(gatherUsbRequest()),
          onProgress,
          openPath: (path) => api.openPath(path),
        };
      },
    },
  };
}

export function rogMedia(ctx: MediaContext): MediaMethod[] {
  // Run on device applies the setup to the Windows the app runs on, so a Mac or Linux never offers it.
  const onDevice = wholeDisks() ? [] : [runOnDevice()];
  return isCleanInstall()
    ? [installUsb(ctx), exportConfig(), ...onDevice]
    : [wholeDisks() ? kitWholeDrive(ctx) : kitUsb(ctx), kitFolder(ctx), ...onDevice];
}
