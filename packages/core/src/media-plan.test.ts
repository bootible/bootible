import { describe, expect, it } from "vitest";
import { allyExecutor } from "./ally-executor";
import { buildUsbBundle, type UsbBuildSpec } from "./bundle";
import { buildDeckBundle } from "./deck-bundle";
import {
  allyUsbMediaPlan,
  deckProvisionMediaPlan,
  deckReimageMediaPlan,
  mediaPlanLayoutJson,
  stripKitMediaPlan,
  withByteOrderMarks,
} from "./media-plan";

const spec: UsbBuildSpec = {
  device: { id: "rog-ally", name: "ROG Ally", provisioning_models: ["on-device"] },
  config: { schema: 2, device: "rog-ally", groups: ["system"] },
  account: { mode: "local", username: "player", password: "unit-test-only" },
  edition: "Windows 11 Home",
};
const deck = { flatpakApps: ["flatseal"] };

describe("media plans", () => {
  // The layout each writer used before the plan existed, read from
  // prepare-usb.ps1 (New-Partition -Size min(disk, 32GB); Format-Volume FAT32
  // "BOOTIBLE"; dism /Split-Image /FileSize:3800; $WinPEDriver$\WiFi),
  // prepare-deck-usb.ps1 with deck-gpt.ps1 (raw image, 512-byte sectors, GPT
  // moved, basic-data "BOOTIBLE" entry, Format-Volume exFAT "BOOTIBLE") and the
  // setup-only erase in writer-monitor.ts (Format-Volume exFAT "BOOTIBLE").
  // A plan that drifts from these changes what the shipped sticks look like.
  it("keeps the layouts the writers used before the plan", () => {
    const { files: _a, ...ally } = allyUsbMediaPlan(spec, allyExecutor);
    expect(ally).toEqual({
      media: "rog-ally-usb",
      base: null,
      table: "new-gpt",
      partition: {
        label: "BOOTIBLE",
        filesystem: "fat32",
        gptType: "basic-data",
        maxBytes: 32 * 1024 ** 3,
      },
      windowsInstaller: { splitMb: 3800 },
      wifiDriver: { into: "$WinPEDriver$/WiFi" },
    });
    const { files: _b, ...reimage } = deckReimageMediaPlan(deck);
    expect(reimage).toEqual({
      media: "deck-reimage-usb",
      base: { kind: "steamos-recovery", sectorSize: 512 },
      table: "base-gpt-extended",
      partition: { label: "BOOTIBLE", filesystem: "exfat", gptType: "basic-data", maxBytes: null },
      windowsInstaller: null,
      wifiDriver: null,
    });
    const { files: _c, ...provision } = deckProvisionMediaPlan(deck);
    expect(provision).toEqual({
      ...reimage,
      media: "deck-provision-usb",
      base: null,
      table: "keep",
    });
  });

  it("puts the factory-image kit in its folder on a newly erased stick", () => {
    const { files, ...layout } = stripKitMediaPlan([
      { path: "bootible.ps1", content: "Write-Host hi" },
      { path: "bootible.bat", content: "@echo off" },
      { path: "wallpapers/background.png", content: "", copyFrom: "/Users/me/Pictures/a.png" },
    ]);
    expect(layout).toEqual({
      media: "rog-ally-kit-usb",
      base: null,
      table: "new-gpt",
      partition: deckProvisionMediaPlan(deck).partition,
      windowsInstaller: null,
      wifiDriver: null,
    });
    expect(files).toEqual([
      { path: "bootible-prep/bootible.ps1", content: "\uFEFFWrite-Host hi" },
      { path: "bootible-prep/bootible.bat", content: "@echo off" },
      {
        path: "bootible-prep/wallpapers/background.png",
        content: "",
        copyFrom: "/Users/me/Pictures/a.png",
      },
    ]);
  });

  it("holds the same bootible files the app staged before, with a BOM on each .ps1", () => {
    const staged = buildUsbBundle(spec, allyExecutor).map((f) =>
      f.path.endsWith(".ps1") ? { ...f, content: `\uFEFF${f.content}` } : f,
    );
    const plan = allyUsbMediaPlan(spec, allyExecutor);
    expect(plan.files).toEqual(staged);
    expect(plan.files.some((f) => f.path.endsWith(".ps1"))).toBe(true);
    expect(deckReimageMediaPlan(deck).files).toEqual(buildDeckBundle(deck));
  });

  it("never gives a bash script a BOM", () => {
    for (const f of deckReimageMediaPlan(deck).files)
      expect(f.content.startsWith("\uFEFF")).toBe(false);
  });

  it("adds a BOM once, and never to a file copied from the host", () => {
    const files = withByteOrderMarks([
      { path: "a.ps1", content: "x" },
      { path: "B.PS1", content: "\uFEFFy" },
      { path: "wallpaper.ps1", content: "", copyFrom: "C:\\w.ps1" },
      { path: "c.txt", content: "z" },
    ]);
    expect(files.map((f) => f.content)).toEqual(["\uFEFFx", "\uFEFFy", "", "z"]);
  });

  it("gives the scripts the layout without the file text", () => {
    const json = JSON.parse(mediaPlanLayoutJson(allyUsbMediaPlan(spec, allyExecutor)));
    expect(json.files).toBeUndefined();
    expect(json.partition.filesystem).toBe("fat32");
    expect(json.fileCount).toBeGreaterThan(0);
  });
});
