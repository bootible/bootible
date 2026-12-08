// @vitest-environment jsdom
import type { DeviceEntry } from "@bootible/core";
import { catalogApp, planLines, RECOMMENDED_DECKY_PLUGINS } from "@bootible/core/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StreamingSettings } from "../components/StreamingSettings";
import { deckState } from "../features/deck/config";
import { rogAccess } from "../features/rog/access";
import { rogConfigure } from "../features/rog/configure";
import { isCleanInstall } from "../features/rog/request";
import { rog } from "../lib/rog-state";
import { session } from "../lib/session";
import { surface } from "../lib/surface";
import { createWebBridge } from "./bridge";
import { deckDownload, windowsDownload } from "./download";
import { setWebRegistry } from "./registry";

const registry: DeviceEntry[] = [
  {
    id: "rog-ally",
    name: "ROG Ally",
    os: "windows",
    provisioning_models: ["on-device"],
    detect: { manufacturer: "ASUSTeK", models: ["RC71L"] },
  },
  { id: "steamdeck", name: "Steam Deck", os: "steamos", provisioning_models: ["host-media-prep"] },
  { id: "ayn-thor", name: "AYN Thor", os: "android", provisioning_models: ["android-host"] },
];

let saved: { name: string; text: string }[] = [];

beforeEach(() => {
  surface.web = true;
  setWebRegistry(registry);
  window.bootible = createWebBridge(registry);
  saved = [];
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ name: this.download, text: "" });
  });
  rog.selectedBaseId = "steam-bp";
  rog.selectedApps.clear();
  rog.selectedRemovals.clear();
  rog.enabledExtras.clear();
  rog.disabledModules.clear();
  rog.hostname = "";
  rog.rdp = false;
});

afterEach(() => {
  surface.web = false;
  vi.restoreAllMocks();
});

describe("the web bridge", () => {
  it("offers only what a downloaded script can set up", async () => {
    const api = createWebBridge(registry);
    const platforms = (await api.getPlatforms()).filter((p) => p.status === "ready");
    expect(platforms.map((p) => p.id).sort()).toEqual(["linux", "windows"]);
    expect((await api.getDevices("android")).filter((d) => d.status === "ready")).toEqual([]);
    expect(await api.selectDevice("ayn-thor")).toBeNull();
    expect((await api.selectDevice("rog-ally"))?.name).toBe("ROG Ally");
  });

  it("names the Windows bases by what the script does, and leaves the duplicate out", async () => {
    const bases = await createWebBridge(registry).getBases();
    expect(bases.map((b) => b.label)).toEqual([
      "Tune Windows",
      "Tune Windows and start in Steam Big Picture",
    ]);
  });

  it("looks GitHub keys up where a browser is allowed to", async () => {
    const get = vi.fn(async () => new Response(JSON.stringify([{ id: 1, key: "ssh-ed25519 AA" }])));
    const api = createWebBridge(registry, get as unknown as typeof fetch);
    expect(await api.githubKeys("octo cat!")).toEqual({ ok: true, keys: ["ssh-ed25519 AA"] });
    expect(get).toHaveBeenCalledWith("https://api.github.com/users/octocat/keys");
    const missing = createWebBridge(
      registry,
      (async () => new Response("", { status: 404 })) as unknown as typeof fetch,
    );
    expect(await missing.githubKeys("nobody")).toEqual({ ok: true, keys: [], notFound: true });
    const down = createWebBridge(registry, (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch);
    expect((await down.githubKeys("octocat")).ok).toBe(false);
  });

  it("lists Decky plugins from its saved copy, without asking the store", async () => {
    const get = vi.fn();
    const plugins = await createWebBridge(
      registry,
      get as unknown as typeof fetch,
    ).getDeckyPlugins();
    expect(get).not.toHaveBeenCalled();
    const names = plugins.map((p) => p.name);
    for (const name of RECOMMENDED_DECKY_PLUGINS) expect(names).toContain(name);
    expect(plugins.every((p) => !("imageUrl" in p))).toBe(true);
  });
});

describe("a Windows handheld on the web", () => {
  it("asks for nothing a script cannot use", () => {
    session.deviceId = "rog-ally";
    expect(isCleanInstall()).toBe(false);
    const configure = rogConfigure();
    expect(configure.profileLoad).toBeUndefined();
    const access = rogAccess();
    for (const hidden of ["account", "edition", "images", "profileSave"] as const) {
      expect(access[hidden], hidden).toBeUndefined();
    }
    expect(access.network?.wifi).toBeUndefined();
    expect(access.network?.infer).toBeUndefined();
    expect(access.streaming?.showHost).toBe(false);
    expect(access.ssh?.generateKey).toBeUndefined();
    const rdp = access.remoteAccess?.options()[0];
    expect(rdp?.disabled).toBeFalsy();
    expect(rdp?.note).toBe("Needs Windows Pro. Skipped on Windows Home.");
  });

  it("downloads a script whose preview is the list shown on the page", async () => {
    session.deviceId = "rog-ally";
    session.deviceName = "ROG Ally";
    rog.selectedApps.add("discord");
    rog.hostname = "vengeance";
    const method = windowsDownload();
    expect(method.label).toBe("Download");
    expect(method.actionLabel).toBe("Download your script");
    const shown = method.guide?.().textContent ?? "";
    expect(shown).toContain(catalogApp("discord")?.name);
    expect(shown).toContain("Start in Steam Big Picture");
    expect(shown).toContain("Device name: vengeance");

    const result = await method.run();
    expect(result.kind).toBe("done");
    if (result.kind !== "done") return;
    expect(saved.map((s) => s.name)).toEqual(["bootible-setup.cmd"]);
    expect(result.receipt.artifactPath).toBeUndefined();
    const rows = Object.fromEntries(result.receipt.rows);
    expect(rows.file).toBe("bootible-setup.cmd");
    expect(rows["sha-256"]).toMatch(/^[0-9a-f]{64}$/);
    expect(result.receipt.sub).toContain("double-click it");
    // Chrome says this of every .cmd file; with no word here there is no reason to keep it.
    expect(result.receipt.sub).toContain(
      "could harm your device, as it does for any script: choose Keep.",
    );
    expect(result.receipt.sub).toContain("Nothing on the device has changed yet.");
  });
});

describe("a Steam Deck on the web", () => {
  it("downloads a script whose preview is the list shown on the page", async () => {
    session.deviceId = "steamdeck";
    session.deviceName = "Steam Deck";
    deckState.flatpakApps = ["flatseal", "discord"];
    const method = deckDownload();
    const shown = method.guide?.().textContent ?? "";
    for (const line of planLines([{ heading: "Install", items: ["Flatseal"] }])) {
      expect(shown).toContain(line.trim().replace(/^Install\s+/, ""));
    }
    const result = await method.run();
    expect(result.kind).toBe("done");
    if (result.kind !== "done") return;
    expect(saved.map((s) => s.name)).toEqual(["bootible-setup.sh"]);
    // The command is its own block with a Copy button, not a sentence.
    expect(result.receipt.command?.text).toBe("bash ~/Downloads/bootible-setup.sh");
    expect(result.receipt.sub).toContain("run the command below");
  });
});

describe("game streaming on the web", () => {
  it("takes the Sunshine user name and leaves the password to the device", () => {
    const root = StreamingSettings({
      value: { sunshineEnabled: true, moonlight: false },
      onChange: () => {},
    });
    expect(root.querySelector('[data-field="sunshine-user"]')).not.toBeNull();
    expect(root.querySelector('input[type="password"]')).toBeNull();
    expect(root.textContent).toContain("The script asks you to choose the password on the device.");
  });
});
