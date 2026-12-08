// @vitest-environment jsdom
import type { BasePlan, Profile } from "@bootible/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Capabilities } from "../../lib/capabilities";
import { type DeviceAdapter, registerAdapter, stepsFor } from "../../lib/device-adapter";
import { rog } from "../../lib/rog-state";
import { session } from "../../lib/session";
import "../deck/adapter";
import "../rog/adapter";
import { enterAccess, enterApps, enterConfigure, enterMedia } from "./screens";

// What the wizard shell does for every device: the grouped summary rail, steps
// that only exist when a device has something on them, what an earlier step
// still owes, and what the shared profile and SSH sections report.

const tick = () => new Promise((r) => setTimeout(r, 0));

const plan: BasePlan = {
  floor: [{ id: "debloat", name: "Debloat", description: "Removes trialware." }],
  base: [],
  extras: [],
};

function wizardView(step: string): string {
  return `<main class="view" data-view="${step}">
    <p data-field="${step}-eyebrow"></p>
    <h1 data-field="${step}-title"></h1>
    <p data-field="${step}-sub"></p>
    <div id="${step}-main"></div>
    <aside id="${step}-rail"></aside>
    <div id="${step}-foot"></div>
  </main>`;
}

const saved: Profile[] = [];
function stubApi(over: Record<string, unknown> = {}): void {
  (window as unknown as { bootible: unknown }).bootible = {
    getBases: vi.fn(async () => [
      { id: "raw", label: "Raw Windows", description: "Just Windows." },
    ]),
    getBasePlan: vi.fn(async () => plan),
    getAppGroups: vi.fn(async () => [
      { id: "browsers", label: "Browsers", apps: [{ id: "firefox", name: "Firefox" }] },
    ]),
    getRemovals: vi.fn(async () => []),
    getHostSshKeys: vi.fn(async () => []),
    suggestNetwork: vi.fn(async () => null),
    getDeckApps: vi.fn(async () => []),
    groupProfiles: vi.fn(async () => ({ model: saved.map((p) => ({ name: p.name })), family: [] })),
    saveProfile: vi.fn(async (p: Profile) => {
      saved.push(p);
      return { ok: true, name: p.name };
    }),
    getUsbDisks: vi.fn(async () => []),
    getLanguages: vi.fn(async () => [{ id: "en", label: "English", isoId: "en-us" }]),
    getRegions: vi.fn(async () => [{ id: "nz", label: "New Zealand" }]),
    getDevice: vi.fn(async () => null),
    resolveDeckImage: vi.fn(async () => null),
    ...over,
  };
}

const main = (step: string) => document.querySelector(`#${step}-main`) as HTMLElement;
const rail = (step: string) => document.querySelector(`#${step}-rail`) as HTMLElement;
const foot = (step: string) => document.querySelector(`#${step}-foot`) as HTMLElement;
const section = (step: string, capability: string) =>
  main(step).querySelector<HTMLElement>(`[data-capability="${capability}"]`);
const go = (step: string) =>
  foot(step).querySelector<HTMLButtonElement>("[data-action=continue]") as HTMLButtonElement;
/** The rail as { step name: [keys under it] }, in order. */
const railGroups = (step: string): Record<string, string[]> =>
  Object.fromEntries(
    [...rail(step).querySelectorAll<HTMLElement>(".rail-step")].map((item) => [
      item.querySelector(".rail-step-name")?.textContent ?? "",
      [...item.querySelectorAll(".rail-key")].map((key) => key.textContent ?? ""),
    ]),
  );

function asRog(): void {
  session.deviceId = "rog-ally";
  session.deviceName = "ROG Ally X";
  session.deviceOs = "windows";
  rog.selectedBaseId = "raw";
  rog.customiseHydrated = false;
  rog.accountMode = "local";
  rog.acctUser = "";
  rog.hostname = "";
  rog.githubUser = "";
  rog.github.fetchedFor = "";
  rog.github.keys = [];
  rog.github.failed = false;
  rog.github.pending = undefined;
  rog.profile.loadedName = "";
  rog.profile.status = "";
  rog.profile.baseline = null;
}

beforeEach(() => {
  document.body.innerHTML =
    wizardView("configure") +
    wizardView("access") +
    wizardView("media") +
    '<main class="view" data-view="apps"><h1 data-field="apps-title"></h1>' +
    '<p data-field="apps-sub"></p><p id="apps-count"></p><div id="apps-body"></div>' +
    '<aside id="apps-rail"></aside></main>';
  saved.length = 0;
  history.replaceState(null, "", "#configure");
  stubApi();
});

describe("the summary rail is grouped by step and stays short", () => {
  it("on the first step, only that step has rows; later steps are names only", async () => {
    asRog();
    await enterConfigure();
    expect(rail("configure").querySelector(".rail-device")?.textContent).toBe("ROG Ally X");
    const groups = railGroups("configure");
    expect(Object.keys(groups)).toEqual(["Configure", "Access", "Build media"]);
    expect(groups.Configure).toEqual([
      "base",
      "core",
      "from base",
      "extras",
      "apps",
      "emulators",
      "removals",
    ]);
    expect(groups.Access).toEqual([]);
    expect(groups["Build media"]).toEqual([]);
    expect(rail("configure").querySelector("[aria-current=step]")?.textContent).toContain(
      "Configure",
    );
  });

  it("a step that is behind keeps only its headline rows, under its own heading", async () => {
    asRog();
    await enterConfigure();
    await enterAccess();
    const groups = railGroups("access");
    expect(groups.Configure).toEqual(["base", "apps", "emulators"]);
    expect(groups.Access).toEqual([
      "name",
      "account",
      "edition",
      "wi-fi",
      "address",
      "streaming",
      "ssh keys",
    ]);
    // A finished step is ticked with an icon that has a name, not a colour.
    const done = rail("access").querySelector(".rail-step .rail-step-mark svg");
    expect(done?.getAttribute("aria-label")).toBe("Done");
  });

  it("on the last step every step is summarised, in far fewer rows than before", async () => {
    asRog();
    rog.acctUser = "gavin";
    await enterConfigure();
    await enterMedia();
    const groups = railGroups("media");
    expect(groups.Configure).toEqual(["base", "apps", "emulators"]);
    expect(groups.Access).toEqual(["name", "account", "address", "ssh keys"]);
    expect(rail("media").querySelectorAll(".rail-key").length).toBeLessThanOrEqual(8);
  });

  it("the picker screen has the rail too, updated as things are ticked", async () => {
    asRog();
    await enterConfigure();
    session.pickerKind = "apps";
    await enterApps();
    const apps = () =>
      [...rail("apps").querySelectorAll(".rail-key")].find((k) => k.textContent === "apps")
        ?.nextElementSibling?.textContent;
    expect(apps()).toBe("0");
    document.querySelector<HTMLInputElement>("#apps-body .app-check")?.click();
    expect(apps()).toBe("1");
  });
});

describe("a step with nothing on it is not a step", () => {
  const bare = (access?: () => Partial<Capabilities>): DeviceAdapter => ({
    home: { flow: "", firstStep: "" },
    copy: {},
    prepareConfigure: async () => {},
    configure: () => ({
      options: {
        groups: [{ title: "Extras", rows: [{ label: "A thing", checked: false, onChange() {} }] }],
      },
    }),
    configureIncomplete: () => "",
    access,
    media: () => [
      {
        kind: "action",
        id: "export",
        label: "Export",
        intro: "Saves a file.",
        actionLabel: "Save",
        run: async () => ({ kind: "cancelled" }),
      },
    ],
    pickers: () => ({}),
    summary: () => [],
    reach: () => ({ user: "", address: "", userPlaceholder: "" }),
  });

  function as(os: string, adapter: DeviceAdapter): void {
    registerAdapter(os, adapter);
    session.deviceId = os;
    session.deviceName = "Test device";
    session.deviceOs = os;
  }

  it("stepsFor leaves out a step the device declares nothing for", () => {
    expect(stepsFor(bare())).toEqual(["configure", "media"]);
    expect(stepsFor(bare(() => ({})))).toEqual(["configure", "media"]);
    expect(
      stepsFor(bare(() => ({ deviceName: { value: "", set() {}, placeholder: "", help: "" } }))),
    ).toEqual(["configure", "access", "media"]);
  });

  it("Continue skips it, and the rail's step list doesn't show it", async () => {
    as(
      "test-no-access",
      bare(() => ({})),
    );
    await enterConfigure();
    expect(go("configure").textContent).toBe("Continue to build media");
    expect(Object.keys(railGroups("configure"))).toEqual(["Configure", "Build media"]);
    go("configure").click();
    expect(location.hash).toBe("#media");
  });

  it("opening it directly moves on to the next step the device has", async () => {
    as("test-no-access-2", bare());
    history.replaceState(null, "", "#access");
    await enterAccess();
    expect(location.hash).toBe("#media");
    expect(main("access").childElementCount).toBe(0);
  });

  it("the same when everything it declared has nothing to show right now", async () => {
    // A default browser can only be chosen once a browser is picked to install.
    as(
      "test-empty-access",
      bare(() => ({ defaultBrowser: { selectedApps: [], value: undefined, set() {} } })),
    );
    history.replaceState(null, "", "#access");
    await enterAccess();
    expect(location.hash).toBe("#media");
  });

  it("the three-step devices are unchanged", async () => {
    asRog();
    await enterConfigure();
    expect(Object.keys(railGroups("configure"))).toEqual(["Configure", "Access", "Build media"]);
    session.deviceId = "steamdeck";
    session.deviceName = "Steam Deck";
    session.deviceOs = "steamos";
    await enterConfigure();
    expect(Object.keys(railGroups("configure"))).toEqual(["Configure", "Access", "Build media"]);
  });
});

describe("media says what an earlier step still owes, on arrival", () => {
  const notice = () => main("media").querySelector<HTMLElement>(".media-blockers");

  it("a missing Windows username: a warning with the way back, and Write gives the same reason", async () => {
    stubApi({
      getUsbDisks: vi.fn(async () => [
        { number: 3, name: "SanDisk", sizeGb: 28.7, letters: "E:", label: "" },
      ]),
    });
    asRog();
    await enterConfigure();
    await enterMedia();
    await tick();
    const warning = notice()?.querySelector(".status-warning") as HTMLElement;
    expect(warning.textContent).toContain("enter a Windows username first");
    expect(warning.querySelector("svg")).not.toBeNull();
    // It sits above the builder, not buried in a tab.
    expect(main("media").firstElementChild).toBe(notice());

    main("media").querySelector<HTMLInputElement>(".disk-radio")?.click();
    const write = main("media").querySelector<HTMLButtonElement>(".media-go .btn-primary");
    expect(write?.disabled).toBe(true);
    expect(main("media").querySelector(".media-blocked")?.textContent).toBe(
      warning.querySelector(".status-text")?.textContent,
    );

    const back = warning.querySelector<HTMLButtonElement>(".status-action");
    expect(back?.textContent).toBe("Go to Access");
    back?.click();
    expect(location.hash).toBe("#access");
  });

  it("nothing is shown once it is filled in, or when the device needs no account", async () => {
    asRog();
    rog.acctUser = "gavin";
    await enterConfigure();
    await enterMedia();
    expect(notice()?.childElementCount).toBe(0);

    rog.acctUser = "";
    rog.accountMode = "microsoft";
    await enterMedia();
    expect(notice()?.childElementCount).toBe(0);

    session.deviceId = "steamdeck";
    session.deviceName = "Steam Deck";
    session.deviceOs = "steamos";
    await enterMedia();
    expect(notice()?.childElementCount).toBe(0);
  });
});

describe("profiles: the save reason and the real sync state", () => {
  const cloud = (key: Record<string, unknown>, sync: unknown = null) => ({
    keyStatus: vi.fn(async () => ({
      signedIn: false,
      hasServerKey: false,
      unlocked: false,
      checkFailed: false,
      ...key,
    })),
    syncNow: vi.fn(async () => sync),
  });
  const bar = () => section("access", "profileSave") as HTMLElement;
  const syncLine = () => bar().querySelector<HTMLElement>("[data-field=sync]");

  async function open(over: Record<string, unknown>): Promise<void> {
    stubApi(over);
    asRog();
    rog.acctUser = "gavin";
    await enterConfigure();
    await enterAccess();
    await tick();
    await tick();
  }
  async function save(name: string): Promise<void> {
    const input = bar().querySelector("[data-field=name]") as HTMLInputElement;
    input.value = name;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    bar().querySelector<HTMLButtonElement>("[data-action=save-new]")?.click();
    for (let i = 0; i < 4; i++) await tick();
  }

  it("says Not signed in when there is no account", async () => {
    await open({ cloud: cloud({ signedIn: false }) });
    expect(syncLine()?.textContent).toBe("Not signed in. Profiles stay on this PC.");
    expect(syncLine()?.hidden).toBe(false);
  });

  it("says This PC only while sync is locked, and Synced once it is unlocked", async () => {
    await open({ cloud: cloud({ signedIn: true, hasServerKey: true, unlocked: false }) });
    expect(syncLine()?.textContent).toMatch(/^This PC only\. Unlock sync/);

    await open({ cloud: cloud({ signedIn: true, hasServerKey: true, unlocked: true }) });
    expect(syncLine()?.textContent).toBe("Synced to your bootible account.");
  });

  it("says nothing about an account the app has no bridge to", async () => {
    await open({});
    expect(syncLine()?.textContent).toBe("This PC only");
  });

  it("after a save, the line follows what the sync really did", async () => {
    const failed = { pulled: [], pushed: [], conflicted: [], failed: [{ id: "x", error: "503" }] };
    await open({ cloud: cloud({ signedIn: true, hasServerKey: true, unlocked: true }, failed) });
    await save("Mine");
    expect(bar().textContent).toContain("Saved “Mine” to this computer.");
    expect(syncLine()?.textContent).toBe(
      "This PC only. The sync didn't finish; it is tried again next time.",
    );
  });

  it("a save that fails shows main's reason, as an error", async () => {
    await open({
      saveProfile: vi.fn(async (p: Profile) => ({
        ok: false,
        name: p.name,
        error: "This computer wouldn't write the file. Check its disk has room, then try again.",
      })),
    });
    await save("Mine");
    const status = bar().querySelector("[data-field=status] .status-error");
    expect(status?.textContent).toBe(
      "Couldn't save “Mine”. This computer wouldn't write the file. Check its disk has room, then try again.",
    );
    expect(rog.profile.loadedName).toBe("");
  });

  it("a save call that throws is still an explained failure", async () => {
    await open({
      saveProfile: vi.fn(async () => {
        throw new Error("Error invoking remote method");
      }),
    });
    await save("Mine");
    const status = bar().querySelector("[data-field=status] .status-error");
    expect(status?.textContent).toMatch(/^Couldn't save “Mine”\. Check this computer's disk/);
    expect(status?.textContent).not.toContain("remote method");
  });
});

describe("SSH: a GitHub lookup that failed is not 'no keys'", () => {
  const ssh = () => section("access", "ssh") as HTMLElement;
  async function lookUp(result: unknown): Promise<void> {
    stubApi({ githubKeys: vi.fn(async () => result) });
    asRog();
    rog.acctUser = "gavin";
    rog.githubUser = "octocat";
    await enterConfigure();
    await enterAccess();
    await tick();
    await tick();
  }

  it("shows the error state, with a way to try again", async () => {
    await lookUp({ ok: false, error: { message: "Couldn't reach GitHub." } });
    expect(ssh().textContent).toContain("Couldn't reach GitHub to check octocat's keys");
    expect(ssh().querySelector("[data-action=github-retry]")).not.toBeNull();
    expect(ssh().querySelector("[data-field=github-count]")).toBeNull();
    expect(rog.github.failed).toBe(true);
  });

  it("an account with no keys says exactly that", async () => {
    await lookUp({ ok: true, keys: [] });
    expect(ssh().querySelector("[data-field=github-count]")?.textContent).toContain(
      "octocat has no public keys on GitHub",
    );
    expect(ssh().querySelector("[data-action=github-retry]")).toBeNull();
    expect(rog.github.failed).toBe(false);
  });

  it("a name GitHub does not know says so, not that it has no keys", async () => {
    await lookUp({ ok: true, keys: [], notFound: true });
    expect(ssh().textContent).toContain("GitHub has no account named octocat");
    expect(ssh().textContent).not.toContain("no public keys");
    expect(ssh().querySelector("[data-action=github-retry]")).toBeNull();
    expect(rog.github.failed).toBe(false);
  });

  it("keys that were found are counted", async () => {
    await lookUp({ ok: true, keys: ["ssh-ed25519 AAAA one", "ssh-ed25519 BBBB two"] });
    expect(rog.github.keys).toHaveLength(2);
    expect(ssh().querySelector("[data-field=github-count]")?.textContent).toContain("2 keys");
  });

  it("a lookup still in flight is unknown, and a rebuilt screen hears the answer", async () => {
    let answer: (result: unknown) => void = () => {};
    const waiting = new Promise((resolve) => {
      answer = resolve;
    });
    stubApi({ githubKeys: vi.fn(() => waiting) });
    asRog();
    rog.acctUser = "gavin";
    rog.githubUser = "octocat";
    await enterConfigure();
    await enterAccess();
    await tick();
    // The screen is built again while GitHub is still answering.
    await enterAccess();
    await tick();
    expect(ssh().querySelector("[data-field=github-count]")).toBeNull();
    expect(ssh().textContent).not.toContain("no public keys");
    answer({ ok: true, keys: ["ssh-ed25519 AAAA one", "ssh-ed25519 BBBB two"] });
    await tick();
    await tick();
    expect(ssh().querySelector("[data-field=github-count]")?.textContent).toContain("2 keys");
  });
});
