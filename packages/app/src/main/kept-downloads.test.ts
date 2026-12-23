import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  findKept,
  keptPath,
  listKept,
  pruneDeckImages,
  removeKept,
  sweepTemp,
} from "./kept-downloads";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kept-downloads-test-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const put = (path: string, content = "x"): string => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
  return path;
};

describe("keptPath", () => {
  it("keeps a Windows ISO under windows/, named for its language choice", () => {
    expect(keptPath(root, { kind: "windows-iso", isoId: "win11-latest-en-gb" })).toBe(
      join(root, "windows", "win11-latest-en-gb.iso"),
    );
  });

  it("keeps a SteamOS image under steamos/, named for the image without .zip", () => {
    expect(
      keptPath(root, {
        kind: "steamos-image",
        name: "steamdeck-oobe-repair-20260618.10-3.8.10.img.zip",
      }),
    ).toBe(join(root, "steamos", "steamdeck-oobe-repair-20260618.10-3.8.10.img"));
  });

  it.each([
    { kind: "windows-iso", isoId: "..\\..\\evil" },
    { kind: "windows-iso", isoId: "" },
    { kind: "windows-iso", isoId: "a/b" },
    { kind: "steamos-image", name: "..\\x.img.zip" },
    { kind: "steamos-image", name: "x/../../y.img" },
    { kind: "steamos-image", name: "notanimage.exe" },
    { kind: "steamos-image", name: "..img" },
    { kind: "other", name: "x.img" },
    null,
  ] as const)("refuses a name that could leave the folder: %j", (ref) => {
    expect(keptPath(root, ref as never)).toBeNull();
  });
});

describe("findKept", () => {
  it("is null when nothing has been kept", async () => {
    expect(await findKept(root, { kind: "windows-iso", isoId: "win11-latest-en-gb" })).toBeNull();
  });

  it("reports the kept file's path, size and date", async () => {
    const path = put(join(root, "windows", "win11-latest-en-gb.iso"), "12345");
    const kept = await findKept(root, { kind: "windows-iso", isoId: "win11-latest-en-gb" });
    expect(kept?.path).toBe(path);
    expect(kept?.sizeBytes).toBe(5);
    expect(Number.isNaN(Date.parse(kept?.savedAt ?? ""))).toBe(false);
  });

  it("does not count an empty file or a folder as a kept download", async () => {
    put(join(root, "windows", "win11-latest-fr-fr.iso"), "");
    mkdirSync(join(root, "windows", "win11-latest-de-de.iso"), { recursive: true });
    expect(await findKept(root, { kind: "windows-iso", isoId: "win11-latest-fr-fr" })).toBeNull();
    expect(await findKept(root, { kind: "windows-iso", isoId: "win11-latest-de-de" })).toBeNull();
  });
});

describe("listKept", () => {
  it("lists every kept download with a name a person knows", async () => {
    put(join(root, "windows", "win11-latest-en-intl.iso"), "12345");
    put(join(root, "steamos", "steamdeck-recovery-4.img"), "123");
    put(join(root, "steamos", "steamdeck-recovery-5.img.zip"), "half a download");
    const kept = await listKept(root);
    expect(kept.map((k) => [k.label, k.sizeBytes])).toEqual([
      ["Windows 11, English (United Kingdom)", 5],
      ["SteamOS, steamdeck-recovery-4.img", 3],
    ]);
    // Each can be deleted by the name it came with.
    for (const item of kept) expect(await removeKept(root, item.ref)).toBe(true);
    expect(await listKept(root)).toEqual([]);
  });

  it("is empty when nothing was ever downloaded", async () => {
    expect(await listKept(join(root, "missing"))).toEqual([]);
  });
});

describe("removeKept", () => {
  it("deletes the kept file and says so", async () => {
    const path = put(join(root, "steamos", "a.img"));
    expect(await removeKept(root, { kind: "steamos-image", name: "a.img.zip" })).toBe(true);
    expect(existsSync(path)).toBe(false);
  });

  it("says false for a name it refuses, and deletes nothing", async () => {
    const outside = put(join(root, "outside.img"));
    expect(await removeKept(root, { kind: "steamos-image", name: "../outside.img" })).toBe(false);
    expect(existsSync(outside)).toBe(true);
  });
});

describe("pruneDeckImages", () => {
  it("removes older images and half-finished downloads, and keeps the named one", async () => {
    const keep = put(join(root, "steamos", "new.img"));
    const old = put(join(root, "steamos", "old.img"));
    const zip = put(join(root, "steamos", "old.img.zip"));
    const extract = put(join(root, "steamos", "old.img.extract", "inner.img"));
    const iso = put(join(root, "windows", "win11-latest-en-gb.iso"));
    await pruneDeckImages(keep);
    expect(existsSync(keep)).toBe(true);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(zip)).toBe(false);
    expect(existsSync(extract)).toBe(false);
    expect(existsSync(iso)).toBe(true);
  });

  it("does nothing when there is no steamos folder yet", async () => {
    await expect(pruneDeckImages(join(root, "steamos", "new.img"))).resolves.toBeUndefined();
  });
});

describe("sweepTemp", () => {
  it("removes what the app and its writers leave in Temp", async () => {
    const mine = [
      put(join(root, "bootible-usb-bundle", "autounattend.xml")),
      put(join(root, "bootible-deck-bundle", "bootible", "config.json")),
      put(join(root, "bootible-apply", "apply.ps1")),
      put(join(root, "bootible-mt7922", "driver.cab")),
      put(join(root, "bootible-install-image", "install.wim")),
      put(join(root, "bootible-steamos-img", "steamdeck.img")),
      put(join(root, "bootible-steamos.img.zip")),
      put(join(root, "bootible-run-0a1b2c3d4e5f.ndjson")),
      put(join(root, "bootible-run-0a1b2c3d4e5f.ps1")),
      put(join(root, "bootible-run-0a1b2c3d4e5f.lock")),
      put(join(root, "bootible-run-0a1b2c3d4e5f.cancel")),
      put(join(root, "bootible-run-0a1b2c3d4e5f.go")),
      put(join(root, "bootible-eject-E.ps1")),
      put(join(root, "bootible-verify-Ab12Cd", "verify.ps1")),
      put(join(root, "bootible-fido-0a1b2c.ps1")),
      put(join(root, "bootible-run-0a1b2c3d4e5f.job.json")),
      put(join(root, "bootible-writer-Ab12Cd", "install.swm")),
      put(join(root, "bootible-write-Ab12Cd", "files", "autounattend.xml")),
      put(join(root, "bootible-files-Ab12Cd", "wifi.xml")),
      put(join(root, "bootible-app-Ab12Cd", "Sunshine.dmg")),
      put(join(root, "bootible-Win11.iso")),
    ];
    const removed = await sweepTemp(root);
    for (const path of mine) expect(existsSync(path), path).toBe(false);
    expect(removed).toHaveLength(21);
  });

  it("leaves everything else alone", async () => {
    const theirs = [
      put(join(root, "bootible.log")),
      put(join(root, "bootible-notes", "keep.txt")),
      put(join(root, "Win11_24H2_English_x64.iso")),
      // Names another program, or the person, could have used.
      put(join(root, "Win11.iso")),
      put(join(root, "Fido.ps1")),
      put(join(root, "other-app", "bootible-usb-bundle", "x")),
      put(join(root, "bootible-run-nothex.ps1")),
    ];
    expect(await sweepTemp(root)).toEqual([]);
    for (const path of theirs) expect(existsSync(path), path).toBe(true);
  });

  it("returns nothing when Temp cannot be read", async () => {
    expect(await sweepTemp(join(root, "missing"))).toEqual([]);
  });
});
