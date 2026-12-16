// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BasePlan, Profile, RemovalEntry, UsbBuildRequest } from "@bootible/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rog } from "../../lib/rog-state";
import { session } from "../../lib/session";
import "../deck/adapter";
import { deckState } from "../deck/config";
import "../rog/adapter";
import { enterAccess, enterApps, enterConfigure, enterMedia } from "./screens";

const tick = () => new Promise((r) => setTimeout(r, 0));

const plan: BasePlan = {
  floor: [{ id: "debloat", name: "Debloat", description: "Removes trialware." }],
  base: [{ id: "armoury", name: "Armoury Crate", description: "ASUS control centre." }],
  extras: [{ id: "apps", name: "Apps", description: "Install the apps you pick." }],
};
const removals: RemovalEntry[] = [
  { id: "mcafee", name: "McAfee", recommended: true, note: "trialware" },
  { id: "phonelink", name: "Phone Link" },
];
const bases = [
  { id: "raw", label: "Raw Windows", description: "Just Windows." },
  { id: "full-rog", label: "Full ROG", description: "The factory image, stripped." },
];

function wizardView(step: string): string {
  return `<main class="view" data-view="${step}">
    <p data-field="${step}-sub"></p>
    <div id="${step}-main"></div>
    <aside id="${step}-rail"></aside>
    <div id="${step}-foot"></div>
  </main>`;
}

const saved: Profile[] = [];
function stubApi(over: Record<string, unknown> = {}): Record<string, ReturnType<typeof vi.fn>> {
  const api = {
    getBases: vi.fn(async () => bases),
    getBasePlan: vi.fn(async () => plan),
    getAppGroups: vi.fn(async () => [
      {
        id: "browsers",
        label: "Browsers",
        apps: [{ id: "firefox", name: "Firefox" }],
      },
      { id: "emulators", label: "Emulators", apps: [{ id: "dolphin", name: "Dolphin" }] },
    ]),
    getRemovals: vi.fn(async () => removals),
    getHostSshKeys: vi.fn(async () => []),
    suggestNetwork: vi.fn(async () => null),
    getDeckApps: vi.fn(async () => [
      { id: "firefox", name: "Firefox", category: "Browser" },
      { id: "dolphin", name: "Dolphin", category: "Emulator" },
    ]),
    groupProfiles: vi.fn(async () => ({ model: saved.map((p) => ({ name: p.name })), family: [] })),
    saveProfile: vi.fn(async (p: Profile) => {
      saved.push(p);
      return { ok: true, name: p.name };
    }),
    loadProfile: vi.fn(async (name: string) => saved.find((p) => p.name === name) ?? null),
    getUsbDisks: vi.fn(async () => []),
    getLanguages: vi.fn(async () => [{ id: "en", label: "English", isoId: "en-us" }]),
    getRegions: vi.fn(async () => [{ id: "nz", label: "New Zealand" }]),
    getDevice: vi.fn(async () => null),
    resolveDeckImage: vi.fn(async () => ({ name: "steamdeck-repair.img.zip", url: "" })),
    ...over,
  };
  (window as unknown as { bootible: unknown }).bootible = api;
  return api as Record<string, ReturnType<typeof vi.fn>>;
}

const main = (step: string) => document.querySelector(`#${step}-main`) as HTMLElement;
const rail = (step: string) => document.querySelector(`#${step}-rail`) as HTMLElement;
const foot = (step: string) => document.querySelector(`#${step}-foot`) as HTMLElement;
const section = (step: string, capability: string) =>
  main(step).querySelector<HTMLElement>(`[data-capability="${capability}"]`);
const go = (step: string) =>
  foot(step).querySelector<HTMLButtonElement>("[data-action=continue]") as HTMLButtonElement;
const type = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const railText = (step: string, key: string) => {
  const keys = [...rail(step).querySelectorAll(".rail-key")];
  return keys.find((k) => k.textContent === key)?.nextElementSibling?.textContent;
};

function resetRog(): void {
  rog.selectedBaseId = "";
  rog.customiseHydrated = false;
  rog.keepRestoredCustomise = false;
  rog.baseOptions = [];
  rog.disabledModules.clear();
  rog.enabledExtras.clear();
  rog.selectedApps.clear();
  rog.selectedRemovals.clear();
  rog.hostname = "";
  rog.acctUser = "";
  rog.acctPass = "";
  rog.accountMode = "local";
  rog.edition = "home";
  rog.rdp = false;
  rog.wifiSsid = "";
  rog.wifiPass = "";
  rog.staticIp = undefined;
  rog.profile.loadedName = "";
  rog.profile.status = "";
  rog.profile.baseline = null;
}

function asRog(): void {
  session.deviceId = "rog-ally";
  session.deviceName = "ROG Ally X";
  session.deviceOs = "windows";
}
function asDeck(): void {
  session.deviceId = "steamdeck";
  session.deviceName = "Steam Deck";
  session.deviceOs = "steamos";
}

beforeEach(() => {
  document.body.innerHTML =
    wizardView("configure") +
    wizardView("access") +
    wizardView("media") +
    '<main class="view" data-view="apps"><h1 data-field="apps-title"></h1>' +
    '<p data-field="apps-sub"></p><p id="apps-count"></p><div id="apps-body"></div></main>' +
    '<main class="view" data-view="done"><p data-field="done-eyebrow"></p>' +
    '<h1 data-field="done-title"></h1><p data-field="done-sub"></p>' +
    '<aside class="receipt"></aside><button data-action="open-artifact"></button></main>';
  saved.length = 0;
  resetRog();
  history.replaceState(null, "", "#configure");
  stubApi();
});

async function rogWithBase(base = "raw"): Promise<void> {
  asRog();
  rog.selectedBaseId = base;
  await enterConfigure();
}

describe("configure, Windows: the base is the first section (finding 26)", () => {
  it("asks for a base first and blocks the next step until one is picked", async () => {
    asRog();
    await enterConfigure();
    const cards = section("configure", "base")?.querySelectorAll<HTMLInputElement>(
      "input[type=radio]",
    );
    expect([...(cards ?? [])].map((r) => r.value)).toEqual(["raw", "full-rog"]);
    expect(section("configure", "options")).toBeNull();
    expect(go("configure").disabled).toBe(true);
    expect(foot("configure").textContent).toContain("Pick a base first.");
    expect(railText("configure", "base")).toBe("not picked yet");
  });

  it("picking a base shows what it runs, without leaving the screen", async () => {
    asRog();
    await enterConfigure();
    section("configure", "base")?.querySelector<HTMLInputElement>("input[value=raw]")?.click();
    await tick();
    expect(rog.selectedBaseId).toBe("raw");
    expect(location.hash).toBe("#configure");
    expect(section("configure", "options")?.textContent).toContain("Debloat");
    expect(go("configure").disabled).toBe(false);
    expect(go("configure").textContent).toBe("Continue to access");
    expect(railText("configure", "base")).toBe("Raw Windows");
    // The recommended removals are pre-ticked for a fresh base.
    expect([...rog.selectedRemovals]).toEqual(["mcafee"]);
  });

  it("a module tick changes the state and the rail in place, with no re-render", async () => {
    await rogWithBase();
    const row = [...main("configure").querySelectorAll<HTMLElement>(".toggle-row")].find((r) =>
      r.textContent?.includes("Debloat"),
    ) as HTMLElement;
    const box = row.querySelector("input") as HTMLInputElement;
    const warn = row.querySelector(".option-warning") as HTMLElement;
    expect(warn.hidden).toBe(true);
    expect(railText("configure", "core")).toBe("1 of 1");
    box.click();
    expect(rog.disabledModules.has("debloat")).toBe(true);
    expect(row.isConnected).toBe(true);
    // The warning is an icon and text, never a glyph.
    expect(warn.hidden).toBe(false);
    expect(warn.querySelector("svg")).not.toBeNull();
    expect(main("configure").textContent).not.toMatch(/[⚠→✓]/);
    expect(railText("configure", "core")).toBe("0 of 1");
  });

  it("opens the one picker screen on the list a row stands for", async () => {
    await rogWithBase();
    const row = main("configure").querySelector<HTMLElement>('[data-picker="emulators"]');
    row?.querySelector<HTMLButtonElement>("[data-action=open-picker]")?.click();
    expect(location.hash).toBe("#apps");
    expect(session.pickerKind).toBe("emulators");
    await enterApps();
    expect(document.querySelector("[data-field=apps-title]")?.textContent).toBe("Choose emulators");
    expect(document.querySelector("#apps-body")?.textContent).toContain("Dolphin");
    expect(document.querySelector("#apps-body")?.textContent).not.toContain("Firefox");
    document.querySelector<HTMLInputElement>("#apps-body .app-check")?.click();
    expect(document.querySelector("#apps-count")?.textContent).toBe("1 emulator selected");
  });

  it("the removals list is the shared picker, and Select recommended keeps it open", async () => {
    await rogWithBase();
    const group = () =>
      section("configure", "removals")?.querySelector<HTMLDetailsElement>("details.app-group");
    expect(group()?.querySelector(".app-group-count")?.textContent).toBe("1 / 2");
    const g = group() as HTMLDetailsElement;
    g.open = true;
    g.dispatchEvent(new Event("toggle"));
    rog.selectedRemovals.clear();
    section("configure", "removals")
      ?.querySelector<HTMLButtonElement>("[data-action=select-recommended]")
      ?.click();
    expect([...rog.selectedRemovals]).toEqual(["mcafee"]);
    expect(group()?.open).toBe(true);
  });

  it("says so, with a retry, when the options can't be loaded", async () => {
    asRog();
    let fail = true;
    stubApi({
      getBases: vi.fn(async () => {
        if (fail) throw new Error("offline");
        return bases;
      }),
    });
    await enterConfigure();
    expect(main("configure").querySelector(".status-error")?.textContent).toContain(
      "Couldn't load this device's options.",
    );
    fail = false;
    main("configure").querySelector<HTMLButtonElement>(".status-retry")?.click();
    await tick();
    expect(section("configure", "base")).not.toBeNull();
  });
});

describe("access, Windows", () => {
  async function open(base = "raw"): Promise<void> {
    await rogWithBase(base);
    await enterAccess();
  }

  it("requires a username: Continue shows an inline error and stays put (finding 56)", async () => {
    await open();
    expect(rog.acctUser).toBe("");
    const user = section("access", "account")?.querySelector<HTMLInputElement>(
      "[data-field=username]",
    ) as HTMLInputElement;
    expect(user.value).toBe("");
    expect(section("access", "account")?.textContent).toContain("e.g. sam");
    history.replaceState(null, "", "#access");
    go("access").click();
    expect(location.hash).toBe("#access");
    expect(user.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(`${user.id}-error`)?.textContent).toContain(
      "Enter the username",
    );
    expect(document.activeElement).toBe(user);
    type(user, "gavin");
    expect(user.hasAttribute("aria-invalid")).toBe(false);
    go("access").click();
    expect(location.hash).toBe("#media");
    expect(rog.acctUser).toBe("gavin");
  });

  it("shows the Windows name a long device name becomes, as it is typed", async () => {
    await open();
    const name = section("access", "deviceName")?.querySelector<HTMLInputElement>(
      "[data-field=device-name]",
    ) as HTMLInputElement;
    const result = () =>
      section("access", "deviceName")?.querySelector<HTMLElement>("[data-field=resulting-name]");
    expect(result()?.hidden).toBe(true);
    type(name, "ally-x");
    expect(result()?.hidden).toBe(true);
    type(name, "living-room-handheld");
    expect(result()?.hidden).toBe(false);
    expect(result()?.textContent).toContain("living-room-han");
    expect(result()?.textContent).toContain("15 characters");
    expect(railText("access", "name")).toBe("living-room-han");
  });

  it("Wi-Fi lives in Network, and turning it off really clears it (finding 39)", async () => {
    await open();
    const net = section("access", "network") as HTMLElement;
    const toggle = net.querySelector<HTMLInputElement>("[data-field=wifi-on]") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    toggle.click();
    type(net.querySelector("[data-field=wifi-ssid]") as HTMLInputElement, "HomeWiFi");
    type(net.querySelector("[data-field=password]") as HTMLInputElement, "secret");
    expect(rog.wifiSsid).toBe("HomeWiFi");
    expect(rog.wifiPass).toBe("secret");
    expect(net.querySelector("[data-field=warning]")?.textContent).toContain("plaintext");
    toggle.click();
    expect(rog.wifiSsid).toBe("");
    expect(rog.wifiPass).toBe("");
  });

  it("Remove clears a chosen wallpaper, and shows only while one is chosen", async () => {
    rog.wallpaperPath = "/Users/someone/Pictures/wallpaper.jpg";
    rog.lockscreenPath = "";
    await open();
    const rows = [...(section("access", "images")?.querySelectorAll(".img-pick") ?? [])];
    const [wall, lock] = rows.map((r) => ({
      name: r.querySelector(".img-name") as HTMLElement,
      remove: r.querySelector<HTMLButtonElement>(".link-button") as HTMLButtonElement,
    }));
    expect(wall?.name.textContent).toBe("wallpaper.jpg");
    expect(wall?.remove.hidden).toBe(false);
    expect(wall?.remove.getAttribute("aria-label")).toBe("Remove wallpaper");
    expect(lock?.remove.hidden).toBe(true);
    wall?.remove.click();
    expect(rog.wallpaperPath).toBe("");
    expect(wall?.name.textContent).toBe("");
    expect(wall?.remove.hidden).toBe(true);
  });

  it("Wi-Fi left on with no name blocks Continue", async () => {
    await open();
    rog.acctUser = "gavin";
    await enterAccess();
    const net = section("access", "network") as HTMLElement;
    net.querySelector<HTMLInputElement>("[data-field=wifi-on]")?.click();
    history.replaceState(null, "", "#access");
    go("access").click();
    expect(location.hash).toBe("#access");
    expect(net.querySelector("[data-field=wifi-ssid]")?.getAttribute("aria-invalid")).toBe("true");
  });

  it("an invalid fixed address blocks Continue (NetworkSettings.isValid)", async () => {
    await open();
    rog.acctUser = "gavin";
    rog.staticIp = { iface: "wifi", ip: "999.1.1.1", prefix: 24 };
    await enterAccess();
    history.replaceState(null, "", "#access");
    go("access").click();
    expect(location.hash).toBe("#access");
  });

  it("uses choice cards for sign-in and edition; Home keeps Remote Desktop in place, disabled", async () => {
    await open();
    expect(section("access", "account")?.querySelector("fieldset.choice-cards")).not.toBeNull();
    expect(section("access", "edition")?.querySelector("fieldset.choice-cards")).not.toBeNull();
    const rdp = () =>
      section("access", "remoteAccess")?.querySelector("input[type=checkbox]") as HTMLInputElement;
    expect(rdp().disabled).toBe(true);
    expect(section("access", "remoteAccess")?.textContent).toContain("Needs Windows Pro.");
    section("access", "edition")?.querySelector<HTMLInputElement>("input[value=pro]")?.click();
    await tick();
    expect(rog.edition).toBe("pro");
    expect(rdp().disabled).toBe(false);
  });

  it("a Microsoft account has no local username to require", async () => {
    await open();
    section("access", "account")
      ?.querySelector<HTMLInputElement>("input[value=microsoft]")
      ?.click();
    await tick();
    expect(section("access", "account")?.querySelector("[data-field=username]")).toBeNull();
    history.replaceState(null, "", "#access");
    go("access").click();
    expect(location.hash).toBe("#media");
  });

  it("a restored factory image has no account, edition or Wi-Fi to set", async () => {
    await open("full-rog");
    expect(section("access", "account")).toBeNull();
    expect(section("access", "edition")).toBeNull();
    expect(section("access", "network")?.querySelector("[data-field=wifi-on]")).toBeNull();
    expect(section("access", "ssh")).not.toBeNull();
  });

  it("goes back to configure when no base was picked", async () => {
    asRog();
    history.replaceState(null, "", "#access");
    await enterAccess();
    expect(location.hash).toBe("#configure");
  });
});

describe("profiles (ProfileBar dirty state from real changes)", () => {
  it("marks unsaved changes after a save, once a choice really changes", async () => {
    await rogWithBase();
    rog.acctUser = "gavin";
    await enterAccess();
    await tick();
    const bar = () => section("access", "profileSave") as HTMLElement;
    const dirty = () => bar().querySelector<HTMLElement>("[data-field=dirty]");
    expect(dirty()?.hidden).toBe(true);
    type(bar().querySelector("[data-field=name]") as HTMLInputElement, "Mine");
    bar().querySelector<HTMLButtonElement>("[data-action=save-new]")?.click();
    await tick();
    await tick();
    expect(saved[0]?.name).toBe("Mine");
    expect(bar().textContent).toContain("Saved “Mine” to this computer.");
    expect(dirty()?.hidden).toBe(true);
    type(
      section("access", "deviceName")?.querySelector(
        "[data-field=device-name]",
      ) as HTMLInputElement,
      "ally-x",
    );
    expect(dirty()?.hidden).toBe(false);
    type(
      section("access", "deviceName")?.querySelector(
        "[data-field=device-name]",
      ) as HTMLInputElement,
      "",
    );
    expect(dirty()?.hidden).toBe(true);
  });
});

describe("the same screens on a Steam Deck", () => {
  it("configure is assembled from the Deck's capabilities, with the same sections", async () => {
    asDeck();
    await enterConfigure();
    expect(section("configure", "base")).toBeNull();
    expect(section("configure", "pickers")?.textContent).toContain("Password managers");
    expect(section("configure", "options")?.textContent).toContain("Proton-GE");
    expect(go("configure").textContent).toBe("Continue to access");
    expect(go("configure").disabled).toBe(false);
  });

  it("the plugin picker row follows Decky Loader, in place", async () => {
    asDeck();
    deckState.decky.enabled = false;
    await enterConfigure();
    const row = main("configure").querySelector<HTMLElement>('[data-picker="plugins"]');
    expect(row?.hidden).toBe(true);
    const gate = [...main("configure").querySelectorAll<HTMLElement>(".toggle-row")].find((r) =>
      r.textContent?.includes("Decky Loader"),
    );
    gate?.querySelector("input")?.click();
    expect(deckState.decky.enabled).toBe(true);
    expect(row?.hidden).toBe(false);
    expect(row?.isConnected).toBe(true);
  });

  it("the summary counts every section of options, and follows each tick", async () => {
    asDeck();
    await enterConfigure();
    const groups = [
      ...(section("configure", "options")?.querySelectorAll<HTMLElement>(".config-section") ?? []),
    ];
    expect(groups.length).toBe(3);
    for (const group of groups) {
      const key = (group.querySelector(".section-name")?.textContent ?? "").toLowerCase();
      const boxes = [...group.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
      const ticked = () => boxes.filter((b) => b.checked).length;
      const before = ticked();
      expect(railText("configure", key), key).toBe(`${before} of ${boxes.length}`);
      boxes[0]?.click();
      expect(ticked()).not.toBe(before);
      expect(railText("configure", key), key).toBe(`${ticked()} of ${boxes.length}`);
      boxes[0]?.click();
    }
  });

  it("access has no account or Wi-Fi section, and SSH offers a port", async () => {
    asDeck();
    await enterAccess();
    expect(section("access", "account")).toBeNull();
    expect(section("access", "edition")).toBeNull();
    expect(section("access", "network")?.querySelector("[data-field=wifi-on]")).toBeNull();
    expect(section("access", "ssh")?.querySelector("[data-field=port]")).not.toBeNull();
    expect(section("access", "deviceName")).not.toBeNull();
    expect(go("access").textContent).toBe("Continue to build media");
  });
});

describe("media: one shell, the device's methods as tabs (findings 27, 48)", () => {
  const tabs = () => [...main("media").querySelectorAll("[role=tab]")].map((t) => t.textContent);
  const panelOf = (label: string) => {
    const tab = [...main("media").querySelectorAll<HTMLElement>("[role=tab]")].find(
      (t) => t.textContent === label,
    );
    tab?.click();
    return document.getElementById(tab?.getAttribute("aria-controls") ?? "") as HTMLElement;
  };

  it("Windows clean install: Build USB, Export, Run on device", async () => {
    await rogWithBase();
    await enterMedia();
    expect(tabs()).toEqual(["Build USB", "Export", "Run on device"]);
  });

  it("Windows factory image: Build USB, Save kit, Run on device", async () => {
    await rogWithBase("full-rog");
    await enterMedia();
    expect(tabs()).toEqual(["Build USB", "Save kit", "Run on device"]);
    expect(panelOf("Build USB").querySelector(".btn-primary")?.textContent).toBe("Write USB");
  });

  it("Steam Deck: the same first label, then its own methods", async () => {
    asDeck();
    await enterMedia();
    expect(tabs()).toEqual(["Build USB", "Full reimage", "Export"]);
    await tick();
    expect(panelOf("Full reimage").querySelector("[data-field=image]")?.textContent).toContain(
      "steamdeck-repair.img.zip",
    );
  });

  it("Run on device is disabled in place on a PC that isn't a handheld (finding 34)", async () => {
    await rogWithBase();
    await enterMedia();
    const panel = panelOf("Run on device");
    expect(panel.querySelector<HTMLButtonElement>(".btn-primary")?.disabled).toBe(true);
    expect(panel.querySelector(".media-unavailable")?.textContent).toContain(
      "bootible isn't running on a supported handheld.",
    );
  });

  it("a local ISO can be swapped back for the download, which states its size (finding 75)", async () => {
    stubApi({ browseIso: vi.fn(async () => "D:\\Win11.iso") });
    await rogWithBase();
    rog.usbState.isoPath = "";
    await enterMedia();
    const panel = panelOf("Build USB");
    const image = () => panel.querySelector("[data-field=image]")?.textContent ?? "";
    const useDownload = panel.querySelector<HTMLButtonElement>("[data-action=use-download]");
    expect(image()).toContain("about 6 GB");
    expect(useDownload?.hidden).toBe(true);
    panel.querySelector<HTMLButtonElement>("[data-action=browse-iso]")?.click();
    await tick();
    expect(rog.usbState.isoPath).toBe("D:\\Win11.iso");
    expect(image()).toContain("D:\\Win11.iso");
    expect(useDownload?.hidden).toBe(false);
    useDownload?.click();
    expect(rog.usbState.isoPath).toBe("");
    expect(image()).toContain("about 6 GB");
  });

  it("a Windows image kept from an earlier write is used again, and can be deleted", async () => {
    let there = true;
    const keptDownload = vi.fn(async () =>
      there
        ? {
            path: "C:\\app\\downloads\\windows\\en-us.iso",
            sizeBytes: 5.4 * 1024 ** 3,
            savedAt: "2026-12-08T03:00:00.000Z",
          }
        : null,
    );
    const removeKeptDownload = vi.fn(async () => {
      there = false;
      return true;
    });
    stubApi({ keptDownload, removeKeptDownload });
    await rogWithBase();
    rog.usbState.isoPath = "";
    await enterMedia();
    await tick();
    await tick();
    const panel = panelOf("Build USB");
    const image = () => panel.querySelector("[data-field=image]")?.textContent ?? "";
    expect(keptDownload).toHaveBeenLastCalledWith({ kind: "windows-iso", isoId: "en-us" });
    expect(image()).toContain("bootible downloaded earlier");
    expect(image()).toContain("5.4 GB");
    expect(image()).toContain("Nothing is downloaded again.");
    expect(panel.querySelector("[data-field=kept-path]")?.textContent).toBe(
      "Kept at C:\\app\\downloads\\windows\\en-us.iso",
    );
    panel.querySelector<HTMLButtonElement>("[data-action=delete-kept]")?.click();
    await tick();
    await tick();
    expect(removeKeptDownload).toHaveBeenCalledWith({ kind: "windows-iso", isoId: "en-us" });
    expect(image()).toContain("about 6 GB");
    expect(image()).toContain("keeps it on this computer for next time");
    expect(panel.querySelector<HTMLElement>(".kept-download")?.hidden).toBe(true);
  });

  it("a local ISO is used as it is, whatever has been kept", async () => {
    const keptDownload = vi.fn(async () => ({
      path: "C:\\app\\downloads\\windows\\en-us.iso",
      sizeBytes: 1,
      savedAt: "2026-12-08T03:00:00.000Z",
    }));
    stubApi({ keptDownload });
    await rogWithBase();
    rog.usbState.isoPath = "D:\\Mine.iso";
    await enterMedia();
    await tick();
    await tick();
    const panel = panelOf("Build USB");
    expect(panel.querySelector("[data-field=image]")?.textContent).toBe(
      "Using your file: D:\\Mine.iso",
    );
    expect(panel.querySelector<HTMLElement>(".kept-download")?.hidden).toBe(true);
    rog.usbState.isoPath = "";
  });

  it("Steam Deck: an image kept from an earlier write is used again", async () => {
    const keptDownload = vi.fn(async () => ({
      path: "C:\\app\\downloads\\steamos\\steamdeck-repair.img",
      sizeBytes: 7.5 * 1024 ** 3,
      savedAt: "2026-12-08T03:00:00.000Z",
    }));
    asDeck();
    stubApi({ keptDownload });
    await enterMedia();
    await tick();
    await tick();
    const panel = panelOf("Full reimage");
    expect(keptDownload).toHaveBeenCalledWith({
      kind: "steamos-image",
      name: "steamdeck-repair.img.zip",
    });
    const image = panel.querySelector("[data-field=image]")?.textContent ?? "";
    expect(image).toContain("steamdeck-repair.img.zip (the latest recovery image).");
    expect(image).toContain("7.5 GB");
    expect(image).toContain("so nothing is downloaded again.");
    expect(panel.querySelector("[data-field=kept-path]")?.textContent).toContain(
      "steamdeck-repair.img",
    );
  });

  it("Windows Export sends the full request and says what it does: a local file (finding 32)", async () => {
    const exportConfig = vi.fn(async (_req: UsbBuildRequest) => ({
      ok: true as const,
      path: "C:\\out\\config.yml",
    }));
    stubApi({ exportConfig });
    await rogWithBase();
    rog.selectedApps.add("firefox");
    rog.staticIp = { iface: "wifi", ip: "192.168.1.50", prefix: 24 };
    rog.edition = "pro";
    rog.sunshineEnabled = true;
    rog.acctUser = "gavin";
    await enterMedia();
    const panel = panelOf("Export");
    expect(panel.textContent).toContain("config file (config.yml) on this computer");
    expect(panel.textContent).not.toMatch(/bootible account/);
    panel.querySelector<HTMLButtonElement>(".btn-primary")?.click();
    await tick();
    const sent = exportConfig.mock.calls[0]?.[0];
    expect(sent).toMatchObject({
      baseId: "raw",
      selectedApps: ["firefox"],
      selectedRemovals: ["mcafee"],
      staticIp: { ip: "192.168.1.50" },
      edition: "pro",
      remoteAccess: { sunshine: true },
      account: { mode: "local", username: "gavin" },
    });
    expect(location.hash).toBe("#done");
    expect(document.querySelector("[data-field=done-title]")?.textContent).toBe(
      "Config file saved",
    );
    expect(document.querySelector(".receipt")?.textContent).toContain("C:\\out\\config.yml");
    rog.sunshineEnabled = false;
  });

  it("Deck export fills its own receipt and artifact path (finding 36)", async () => {
    stubApi({
      exportDeck: vi.fn(async () => ({ ok: true as const, path: "C:\\out\\bootible-deck" })),
    });
    asDeck();
    await enterMedia();
    panelOf("Export").querySelector<HTMLButtonElement>(".btn-primary")?.click();
    await tick();
    expect(location.hash).toBe("#done");
    expect(document.querySelector("[data-field=done-title]")?.textContent).toBe(
      "Setup folder saved",
    );
    const receipt = document.querySelector(".receipt")?.textContent ?? "";
    expect(receipt).toContain("Steam Deck");
    expect(receipt).toContain("C:\\out\\bootible-deck");
    expect(receipt).not.toContain("ROG");
    const { artifactPath } = await import("../../lib/done");
    expect(artifactPath()).toBe("C:\\out\\bootible-deck");
  });

  it("the install USB can't be written without a Windows username", async () => {
    stubApi({
      getUsbDisks: vi.fn(async () => [
        { number: 3, name: "SanDisk", sizeGb: 28.7, letters: "E:", label: "" },
      ]),
    });
    await rogWithBase();
    await enterMedia();
    await tick();
    const panel = panelOf("Build USB");
    panel.querySelector<HTMLInputElement>(".disk-radio")?.click();
    expect(panel.querySelector(".media-blocked")?.textContent).toBe(
      "Go back to Access and enter a Windows username first.",
    );
    expect(panel.querySelector<HTMLButtonElement>(".btn-primary")?.disabled).toBe(true);
  });
});

describe("the capability registry rule", () => {
  // The three screens are assembled from capabilities: they never ask which
  // device they are showing (ui-ux standard "zero if (device === …)").
  it("the shared wizard code names no device and reads no device identity to branch", () => {
    const dir = join(__dirname);
    for (const file of ["screens.ts", "sections.ts"]) {
      const code = readFileSync(join(dir, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/deviceOs|steamos|android|"windows"|rog-ally|steamdeck/i);
      expect(code, file).not.toMatch(/from "\.\.\/(rog|deck|android)\//);
      expect(code, file).not.toMatch(/deviceId\s*[!=]==/);
    }
  });
});
