import type { DeviceEntry } from "@bootible/core";
import {
  buildDeckSetup,
  buildWindowsSetup,
  planLines,
  type SetupFile,
} from "@bootible/core/browser";
import type {
  MediaActionMethod,
  MediaActionResult,
  MediaCommand,
} from "../components/MediaBuilder";
import { deckState } from "../features/deck/config";
import { gatherUsbRequest } from "../features/rog/request";
import { el } from "../lib/dom";
import { rog } from "../lib/rog-state";
import { session } from "../lib/session";
import { webDevice } from "./registry";
import { savedSunshinePass } from "./saved-password";
import { webWallpaper } from "./wallpaper";

// The one way a setup leaves bootible.dev: a script to download and run on the
// device. It is made in the page, from the choices as they stand; nothing is
// uploaded, and nothing on the device changes until the script is run and Y is
// pressed.

const NO_DEVICE = { message: "Pick your device again, then come back to download." };

function today(): string {
  return new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

function device(): DeviceEntry | undefined {
  return webDevice(session.deviceId);
}

function windowsFile(entry: DeviceEntry): SetupFile {
  return buildWindowsSetup(
    {
      ...gatherUsbRequest(),
      // Keys found now are baked in; if the lookup could not be made from the
      // page, the script fetches them on the device instead.
      sshGithubUser: rog.github.keys.length === 0 ? rog.githubUser || undefined : undefined,
      sunshinePromptPass: rog.sunshinePromptPass,
      savedSunshinePass: savedSunshinePass(),
    },
    entry,
    today(),
  );
}

function deckFile(entry: DeviceEntry): SetupFile {
  return buildDeckSetup(deckState, entry, today(), webWallpaper()?.base64, savedSunshinePass());
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Hand the file to the browser's own download. */
function save(file: SetupFile): void {
  const url = URL.createObjectURL(new Blob([file.content], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // The download reads the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** What the script will do: the same lines it prints before it asks for Y. */
function preview(make: (entry: DeviceEntry) => SetupFile): HTMLElement {
  const root = el("section", "media-step plan-preview");
  root.append(el("p", "media-step-label", "What your script will do"));
  const entry = device();
  const lines = entry ? planLines(make(entry).plan) : [];
  const list = el("pre", "plan-lines");
  list.textContent = lines.length > 0 ? lines.join("\n") : "Nothing is chosen yet.";
  list.tabIndex = 0;
  list.setAttribute("aria-label", "What your script will do");
  root.append(
    list,
    el(
      "p",
      "plan-note",
      "The script shows this list again on the device and waits for you to type the letter Y on the keyboard. Until then nothing on the device changes.",
    ),
  );
  return root;
}

function download(
  make: (entry: DeviceEntry) => SetupFile,
  intro: string,
  howToRun: (name: string) => string,
  command?: MediaCommand,
): MediaActionMethod {
  return {
    kind: "action",
    id: "download",
    label: "Download",
    intro,
    actionLabel: "Download your script",
    guide: () => preview(make),
    run: async (): Promise<MediaActionResult> => {
      const entry = device();
      if (!entry) return { kind: "error", error: NO_DEVICE };
      const file = make(entry);
      save(file);
      return {
        kind: "done",
        receipt: {
          eyebrow: "Downloaded",
          title: "Your script is in your downloads",
          sub: `${howToRun(session.deviceName || entry.name)} Nothing on the device has changed yet.`,
          command,
          rows: [
            ["device", session.deviceName || entry.name],
            ["file", file.filename],
            ["sha-256", await sha256(file.content)],
          ],
        },
      };
    },
  };
}

/** A Windows handheld: one file to double-click. */
export function windowsDownload(): MediaActionMethod {
  return download(
    windowsFile,
    "Makes one script from your choices, here in your browser. Nothing is uploaded. Run it on the handheld: it shows what it will do and waits for you before it changes anything.",
    (name) =>
      `Your browser may say bootible-setup.cmd could harm your device, as it does for any script: choose Keep. Get the file onto your ${name}, then double-click it. Windows may ask if you want to run it. It lists what it will do and waits for you to type the letter Y on the keyboard; Windows then asks for permission once.`,
  );
}

/** A SteamOS handheld: one bash file. */
export function deckDownload(): MediaActionMethod {
  return download(
    deckFile,
    "Makes one script from your choices, here in your browser. Nothing is uploaded. Run it on the handheld in Desktop Mode: it shows what it will do and waits for you before it changes anything.",
    (name) =>
      `Get bootible-setup.sh onto your ${name}. In Desktop Mode, open Konsole and run the command below. It lists what it will do and waits for you to type the letter Y on the keyboard.`,
    { label: "The command to run in Konsole", text: "bash ~/Downloads/bootible-setup.sh" },
  );
}
