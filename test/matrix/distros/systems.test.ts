import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseOsVersions } from "@bootible/core";
import { describe, expect, it } from "vitest";
import { CACHYOS_IMAGE, CHIMERAOS_IMAGE, SYSTEMS, cachyosHandheldPackages, systemSource } from "./systems.mts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const versions = parseOsVersions(
  readFileSync(`${root}test/matrix/os-versions.yaml`, "utf8"),
  JSON.parse(readFileSync(`${root}schemas/os-versions.schema.json`, "utf8")),
);

describe("systemSource", () => {
  it.each(SYSTEMS)("knows where to get %s", (target) => {
    expect(() => systemSource(target, versions)).not.toThrow();
  });

  it("pulls Bazzite at the tag os-versions.yaml pins", () => {
    const v = versions.targets["bazzite-deck"].versions.latest;
    expect(systemSource("bazzite-deck", versions)).toMatchObject({
      kind: "oci",
      ref: `ghcr.io/ublue-os/bazzite-deck:${v}`,
    });
  });

  it("uses the baked SteamOS VM at the key bake.yml uploads to", () => {
    const v = versions.targets["steamos-stable"].versions;
    expect(systemSource("steamos-stable", versions)).toMatchObject({
      kind: "baked-vm",
      version: v.latest,
      key: `steamos-stable/${v.latest}/steamos-stable-${v.latest}.qcow2`,
      sha256: v.sha256,
    });
  });

  it("uses the official CachyOS and ChimeraOS images", () => {
    expect(systemSource("cachyos-handheld", versions).ref).toBe(CACHYOS_IMAGE);
    expect(systemSource("chimeraos", versions).ref).toBe(CHIMERAOS_IMAGE);
  });

  it("refuses a target that is not a handheld Linux system", () => {
    expect(() => systemSource("win11-home", versions)).toThrow(/not one of/);
    expect(() => systemSource("nope", versions)).toThrow(/not a target/);
  });
});

describe("cachyosHandheldPackages", () => {
  const pacstrap = "---\nbasePackages:\n  - base\n  - linux-firmware\n  - sudo\n";
  const netinstall = `
- name: required
  selected: true
  packages: [cachyos-hooks, chwd]
- name: desktop kernels
  selected: true
  platform: desktop
  packages: [linux-cachyos, linux-cachyos-lts]
- name: handheld kernels
  selected: true
  platform: handheld
  packages: [linux-cachyos-deckify, linux-cachyos-deckify-headers]
- name: common
  selected: true
  subgroups:
    - name: firewall
      selected: true
      platform: desktop
      packages: [ufw]
    - name: fonts
      selected: true
      packages: [noto-fonts, sudo]
    - name: optional
      selected: false
      packages: [extra-thing]
- name: KDE
  selected: false
  packages: [plasma-desktop]
- name: handhelds
  selected: true
  platform: handheld
  packages: [cachyos-handheld, plasma-keyboard]
- name: browser
  selected: true
  packages: [firefox, firefox-i18n-$LOCALE]
`;

  it("takes the base list and the groups a handheld install selects by default, less kernels, firmware and language packs", () => {
    expect(cachyosHandheldPackages(pacstrap, netinstall)).toEqual([
      "base",
      "sudo",
      "cachyos-hooks",
      "chwd",
      "noto-fonts",
      "cachyos-handheld",
      "plasma-keyboard",
      "firefox",
    ]);
  });
});
