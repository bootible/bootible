/**
 * Media plans: what a stick holds when bootible has written it.
 *
 * A plan is the whole decision about the stick: the image written raw first (if
 * any), the partition table, the BOOTIBLE partition, its file system, label and
 * size cap, and every file with the exact text to write. Each host has a writer
 * that carries a plan out and decides nothing of its own, so a new host adds a
 * writer and a new stick adds a plan.
 *
 * Writers: the Windows scripts in packages/app/resources (prepare-usb.ps1,
 * prepare-deck-usb.ps1) and the Linux image writer in packages/app.
 */
import { type BundleFile, buildUsbBundle, type UsbBuildSpec } from "./bundle";
import { buildDeckBundle } from "./deck-bundle";
import type { DeckConfig } from "./deck-config";
import type { Executor } from "./orchestrator";
import type { Exec } from "./secrets";

export const MEDIA_LABEL = "BOOTIBLE";

/** Windows' Format-Volume will not make a FAT32 volume larger than this. */
export const FAT32_MAX_VOLUME_BYTES = 32 * 1024 ** 3;

/** The parts the Windows install image is split into, in MB, to stay under FAT32's 4 GB file limit. */
export const WINDOWS_IMAGE_SPLIT_MB = 3800;

export type MediaKind =
  | "rog-ally-usb"
  | "rog-ally-kit-usb"
  | "deck-reimage-usb"
  | "deck-provision-usb";

export type MediaFileSystem = "fat32" | "exfat";

export interface MediaPlan {
  media: MediaKind;
  /** An image written raw to the start of the disk before anything else. */
  base: { kind: "steamos-recovery"; sectorSize: 512 } | null;
  /**
   * - `new-gpt`: erase the disk and make a new GPT holding only BOOTIBLE.
   * - `base-gpt-extended`: keep the base image's GPT, move it to the end of the
   *   disk and add BOOTIBLE in the space after the image (gpt-relocation.ts).
   * - `keep`: leave the table alone and format the drive the person chose.
   */
  table: "new-gpt" | "base-gpt-extended" | "keep";
  partition: {
    label: typeof MEDIA_LABEL;
    filesystem: MediaFileSystem;
    /** GPT basic data. */
    gptType: "basic-data";
    /** The largest the partition may be, or null for the rest of the disk. */
    maxBytes: number | null;
  };
  /** The files of a Windows install ISO, with the install image split to fit the file system. */
  windowsInstaller: { splitMb: number } | null;
  /** The WiFi driver, when one was found, copied into this folder for Windows Setup. */
  wifiDriver: { into: string } | null;
  /** bootible's own files, with the exact text to write as UTF-8 (or a host file to copy). */
  files: BundleFile[];
}

/**
 * A `.ps1` starts with a UTF-8 byte order mark, so Windows PowerShell 5.1 on
 * the device reads any non-ASCII text as UTF-8 rather than the ANSI code page.
 * Nothing else gets one: a BOM would break a bash script's shebang.
 */
export function withByteOrderMarks(files: BundleFile[]): BundleFile[] {
  return files.map((f) =>
    !f.copyFrom && f.path.toLowerCase().endsWith(".ps1") && !f.content.startsWith("﻿")
      ? { ...f, content: `﻿${f.content}` }
      : f,
  );
}

const bootible = (
  filesystem: MediaFileSystem,
  maxBytes: number | null,
): MediaPlan["partition"] => ({
  label: MEDIA_LABEL,
  filesystem,
  gptType: "basic-data",
  maxBytes,
});

/** The ROG Ally Windows install stick. */
export function allyUsbMediaPlan(
  spec: UsbBuildSpec,
  executorFactory: (exec: Exec) => Executor,
): MediaPlan {
  return {
    media: "rog-ally-usb",
    base: null,
    table: "new-gpt",
    // UEFI boots FAT32; Windows caps a FAT32 volume at 32 GB.
    partition: bootible("fat32", FAT32_MAX_VOLUME_BYTES),
    windowsInstaller: { splitMb: WINDOWS_IMAGE_SPLIT_MB },
    wifiDriver: { into: "$WinPEDriver$/WiFi" },
    files: withByteOrderMarks(buildUsbBundle(spec, executorFactory)),
  };
}

/** The Steam Deck reimage stick: SteamOS recovery, then BOOTIBLE after it. */
export function deckReimageMediaPlan(config: Partial<DeckConfig>): MediaPlan {
  return {
    media: "deck-reimage-usb",
    base: { kind: "steamos-recovery", sectorSize: 512 },
    table: "base-gpt-extended",
    partition: bootible("exfat", null),
    windowsInstaller: null,
    wifiDriver: null,
    files: withByteOrderMarks(buildDeckBundle(config)),
  };
}

/**
 * The drive of a setup-only stick: the drive the person chose, formatted exFAT.
 * The Steam Deck setup-only stick uses it, and so does the strip kit's "Format first".
 */
export const SETUP_STICK_PARTITION: MediaPlan["partition"] = bootible("exfat", null);

/** The Steam Deck setup-only stick: the chosen drive, formatted, with the setup on it. */
export function deckProvisionMediaPlan(config: Partial<DeckConfig>): MediaPlan {
  return {
    media: "deck-provision-usb",
    base: null,
    table: "keep",
    partition: SETUP_STICK_PARTITION,
    windowsInstaller: null,
    wifiDriver: null,
    files: withByteOrderMarks(buildDeckBundle(config)),
  };
}

/** The folder the factory-image kit goes in, on a drive or on this computer. */
export const KIT_FOLDER = "bootible-prep";

/** The factory-image kit stick where drives have no letters: a new table holding
 *  only BOOTIBLE, with the kit in its folder. Windows copies onto a drive in place. */
export function stripKitMediaPlan(kit: BundleFile[]): MediaPlan {
  return {
    media: "rog-ally-kit-usb",
    base: null,
    table: "new-gpt",
    partition: SETUP_STICK_PARTITION,
    windowsInstaller: null,
    wifiDriver: null,
    files: withByteOrderMarks(kit.map((f) => ({ ...f, path: `${KIT_FOLDER}/${f.path}` }))),
  };
}

/** The plan as the Windows scripts read it: everything but the file text, which the app stages. */
export function mediaPlanLayoutJson(plan: MediaPlan): string {
  const { files, ...layout } = plan;
  return `${JSON.stringify({ ...layout, fileCount: files.length }, null, 2)}\n`;
}
