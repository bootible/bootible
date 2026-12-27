// @vitest-environment jsdom
import type {
  AdbDeviceScan,
  AndroidAppOption,
  AndroidPlanResult,
  ApkAccountState,
  PictureKept,
  Profile,
  SetupStepEvent,
  StoreLookup,
} from "@bootible/core";
import { DEFAULT_ANDROID_CONFIG, dualScreenHelp } from "@bootible/core/browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { currentAdapter } from "../../lib/device-adapter";
import { session } from "../../lib/session";
import "../android/adapter";
import { androidProfile, androidState } from "../android/state";
import "../deck/adapter";
import { enterAccess, enterApps, enterConfigure, enterMedia } from "./screens";

// Android goes through the same wizard as every other device: configure,
// then a step to save, then its setup over a USB cable. Nothing here runs adb.

const tick = () => new Promise((r) => setTimeout(r, 0));

const apps: AndroidAppOption[] = [
  { id: "obtainium", name: "Obtainium", category: "Utility", source: "github", recommended: true },
  { id: "firefox", name: "Firefox", category: "Browser", source: "vendor" },
  { id: "chrome", name: "Chrome", category: "Browser", source: "play" },
  { id: "droiddeck", name: "DroidDeck", category: "Launcher", source: "github" },
  {
    id: "neostation",
    name: "NeoStation",
    category: "Frontend",
    source: "byo",
    page: "https://example.test/neostation",
  },
  { id: "cocoon", name: "Cocoon", category: "Frontend", source: "github" },
  {
    id: "neostation-art",
    name: "NeoStation Art",
    category: "Frontend",
    source: "github",
    under: "neostation",
  },
  {
    id: "emudeck",
    name: "EmuDeck",
    category: "Emulator",
    source: "byo",
    page: "https://example.test/emudeck",
  },
  { id: "retroarch", name: "RetroArch", category: "Emulator", source: "github" },
  { id: "melonds", name: "melonDS (Nintendo DS)", category: "Emulator", source: "github" },
];

const thorPlan: AndroidPlanResult = {
  facts: {
    serial: "THOR1",
    deviceId: "THOR1",
    model: "AYN Thor",
    manufacturer: "AYN",
    androidVersion: "13",
    sdk: 33,
    soc: "SM8550",
    abis: ["arm64-v8a"],
    packages: [],
    settings: {},
  },
  device: { id: "ayn-thor", name: "AYN Thor" },
  steps: [{ id: "app:retroarch", label: "Install RetroArch", kind: "install", status: "todo" }],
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
let scan: AdbDeviceScan;
function stubApi() {
  const android = {
    devices: vi.fn(async () => scan),
    installAdb: vi.fn(async () => ({ found: true })),
    browseApk: vi.fn(async () => "C:\\Downloads\\neostation.apk"),
    keepApk: vi.fn(
      async (_id: string, path: string): Promise<ApkAccountState> => (path ? "kept" : "not-kept"),
    ),
    forgetApk: vi.fn(async () => undefined),
    keepPicture: vi.fn(
      async (path: string, _known: string): Promise<PictureKept> =>
        path ? { state: "kept", id: `cocoon-${"ab".repeat(16)}` } : { state: "not-kept", id: "" },
    ),
    plan: vi.fn(async () => thorPlan),
    apply: vi.fn(async () => ({ ok: 1, failed: 0, skipped: 0, dryRun: false, changed: [] })),
    undo: vi.fn(async () => ({ ok: 0, failed: 0, skipped: 0, dryRun: false, changed: [] })),
    cancel: vi.fn(async () => ({ ok: true })),
    openAccount: vi.fn(async () => ({ ok: true })),
    openStore: vi.fn(async () => ({ ok: true })),
    checkStore: vi.fn(async () => ({ ok: true, installed: [] })),
    onStep: vi.fn((_cb: (event: SetupStepEvent) => void) => () => {}),
  };
  const api = {
    getAndroidApps: vi.fn(async () => apps),
    getDeckApps: vi.fn(async () => []),
    android,
    openPath: vi.fn(async () => ""),
    groupProfiles: vi.fn(async () => ({ model: saved.map((p) => ({ name: p.name })), family: [] })),
    saveProfile: vi.fn(async (p: Profile) => {
      saved.push(p);
      return { ok: true, name: p.name };
    }),
    loadProfile: vi.fn(async (name: string) => saved.find((p) => p.name === name) ?? null),
  };
  (window as unknown as { bootible: unknown }).bootible = api;
  return api;
}

const main = (step: string) => document.querySelector(`#${step}-main`) as HTMLElement;
const rail = (step: string) => document.querySelector(`#${step}-rail`) as HTMLElement;
const foot = (step: string) => document.querySelector(`#${step}-foot`) as HTMLElement;
const section = (step: string, capability: string) =>
  main(step).querySelector<HTMLElement>(`[data-capability="${capability}"]`);
const field = (name: string) => document.querySelector(`[data-field="${name}"]`)?.textContent;
const railText = (step: string, key: string) =>
  [...rail(step).querySelectorAll(".rail-key")].find((k) => k.textContent === key)
    ?.nextElementSibling?.textContent;
const railSteps = (step: string) =>
  [...rail(step).querySelectorAll(".rail-step-name")].map((n) => n.textContent);

/** NeoStation's APK row in the apps list, with NeoStation picked so it shows. */
async function apkRow(): Promise<HTMLElement> {
  androidState.apps = ["obtainium", "neostation"];
  session.pickerKind = "apps";
  await enterApps();
  return document.querySelector<HTMLElement>('#apps-body [data-file="neostation"]') as HTMLElement;
}

let api: ReturnType<typeof stubApi>;
beforeEach(() => {
  document.body.innerHTML =
    wizardView("configure") +
    wizardView("access") +
    wizardView("media") +
    '<main class="view" data-view="apps"><p data-field="apps-eyebrow"></p>' +
    '<h1 data-field="apps-title"></h1><p data-field="apps-sub"></p><p id="apps-count"></p>' +
    '<div id="apps-body"></div><aside id="apps-rail"></aside></main>';
  saved.length = 0;
  Object.assign(androidState, structuredClone(DEFAULT_ANDROID_CONFIG), {
    apps: ["obtainium"],
    apkFiles: {},
  });
  androidProfile.state.loadedName = "";
  androidProfile.state.status = "";
  androidProfile.state.baseline = null;
  session.deviceId = "ayn-thor";
  session.deviceName = "AYN Thor";
  session.deviceOs = "android";
  scan = { state: "ok", devices: [] };
  history.replaceState(null, "", "#configure");
  api = stubApi();
});

describe("Android configure: the shared sections, not its own page (findings 26, 40)", () => {
  it("is assembled from capabilities, in the shared order", async () => {
    await enterConfigure();
    expect(
      [...main("configure").children].map((node) => (node as HTMLElement).dataset.capability),
    ).toEqual(["profileLoad", "pickers", "options", "selects", "lines"]);
    // An app's own APK is chosen on its row in the list, and Obtainium has one
    // control, under its own row: neither is a section or a switch here.
    expect(main("configure").textContent).not.toMatch(/Your own APKs|Keep apps up to date/);
    // One profile bar here (load); the save bar is on its own step.
    expect(main("configure").querySelectorAll(".profile-bar")).toHaveLength(1);
    // No device connection, plan or apply on configure: those are the last step.
    expect(main("configure").textContent).not.toMatch(/Set it up|Dry run|Find devices|ADB/);
  });

  it("says what the dual-screen setting really does, for the emulators it lists", async () => {
    await enterConfigure();
    const text = section("configure", "options")?.textContent ?? "";
    expect(text).toContain("Set up dual-screen layouts");
    // The list here has one dual-screen emulator, and bootible sets no layout in it.
    expect(dualScreenHelp(apps)).toBe("bootible doesn't set melonDS yet.");
    expect(text).toContain(dualScreenHelp(apps));
    expect(text).not.toMatch(/whichever of these you pick|GamePad on the bottom/);
  });

  it("has the controller, performance and fan settings by AYN's own names, then auto-rotate", async () => {
    await enterConfigure();
    const selects = [
      ...(section("configure", "selects")?.querySelectorAll<HTMLSelectElement>("select") ?? []),
    ];
    const labels = [...(section("configure", "selects")?.querySelectorAll("label") ?? [])];
    expect(labels.map((l) => l.textContent)).toEqual([
      "Controller style",
      "Performance mode",
      "Fan mode",
      "Auto-rotate screen",
    ]);
    expect(selects.map((s) => s.value)).toEqual(["unchanged", "unchanged", "unchanged", "off"]);
    expect([...(selects[1]?.options ?? [])].map((o) => o.text)).toEqual([
      "Leave as is",
      "Standard",
      "Performance",
      "High Performance",
    ]);
    const [, performance, fan, rotate] = selects as [
      HTMLSelectElement,
      HTMLSelectElement,
      HTMLSelectElement,
      HTMLSelectElement,
    ];
    performance.value = "high";
    performance.dispatchEvent(new Event("change", { bubbles: true }));
    fan.value = "sports";
    fan.dispatchEvent(new Event("change", { bubbles: true }));
    expect(androidState.ayn).toMatchObject({ performance: "high", fan: "sports" });
    expect([...rotate.options].map((o) => o.text)).toEqual(["Leave as is", "Off", "On"]);
    rotate.value = "on";
    rotate.dispatchEvent(new Event("change", { bubbles: true }));
    expect(androidState.autoRotate).toBe("on");
  });

  it("the controller style is a labelled select bound to the state and the rail", async () => {
    await enterConfigure();
    const select = section("configure", "selects")?.querySelector("select") as HTMLSelectElement;
    expect(select.value).toBe("unchanged");
    expect(railText("configure", "controller")).toBe("Leave as is");
    select.value = "nintendo";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(androidState.ayn.controllerStyle).toBe("nintendo");
    expect(railText("configure", "controller")).toBe("Nintendo layout (A on the right)");
  });

  it("toggles change the state in place", async () => {
    await enterConfigure();
    const row = [...main("configure").querySelectorAll<HTMLElement>(".toggle-row")].find((r) =>
      r.textContent?.includes("Let games run many processes"),
    ) as HTMLElement;
    expect(row.textContent).toContain("DroidDeck needs this");
    row.querySelector("input")?.click();
    expect(androidState.liftChildProcessLimit).toBe(true);
    expect(row.isConnected).toBe(true);
    expect(railText("configure", "many processes")).toBe("on");
  });

  it("apps and emulators open the one picker screen, each with its own list and count", async () => {
    androidState.apps = ["obtainium", "retroarch"];
    await enterConfigure();
    const rows = [...main("configure").querySelectorAll<HTMLElement>("[data-picker]")];
    expect(rows.map((r) => r.dataset.picker)).toEqual(["apps", "emulators"]);
    expect(rows[1]?.textContent).toContain("Choose emulators (1)");
    rows[1]?.querySelector<HTMLButtonElement>("[data-action=open-picker]")?.click();
    expect(location.hash).toBe("#apps");
    expect(session.pickerKind).toBe("emulators");

    await enterApps();
    expect(field("apps-title")).toBe("Choose emulators");
    const body = document.querySelector("#apps-body") as HTMLElement;
    expect(body.textContent).toContain("RetroArch");
    expect(body.textContent).not.toContain("Firefox");
    expect(document.querySelector("#apps-count")?.textContent).toBe("1 emulator selected");
    body.querySelector<HTMLInputElement>('[data-item="melonds"]')?.click();
    expect(androidState.apps).toContain("melonds");
    expect(document.querySelector("#apps-count")?.textContent).toBe("2 emulators selected");
    // The picker carries the summary rail, kept in step with every tick.
    expect(railSteps("apps")).toEqual(["Configure", "Save", "Set up"]);
    expect(railText("apps", "emulators")).toBe("2");
  });

  it("a chosen APK is kept in the account, and the row says where it stands", async () => {
    const row = await apkRow();
    const account = () => row.querySelector(".file-pick-account")?.textContent;
    await tick();
    expect(account()).toBe("");

    row.querySelector<HTMLButtonElement>("[data-action=choose-file]")?.click();
    await tick();
    expect(api.android.keepApk).toHaveBeenLastCalledWith(
      "neostation",
      "C:\\Downloads\\neostation.apk",
    );
    await tick();
    expect(account()).toBe(
      "Kept in your bootible account, so any computer you sign in on can install it.",
    );

    api.android.keepApk.mockResolvedValueOnce("signed-out");
    row.querySelector<HTMLButtonElement>("[data-action=choose-file]")?.click();
    await tick();
    await tick();
    expect(account()).toBe("It is only on this PC. Sign in to keep it in your bootible account.");

    row.querySelector<HTMLButtonElement>("[data-action=clear-file]")?.click();
    expect(api.android.forgetApk).toHaveBeenCalledWith("neostation");
  });

  it("an APK that is only in the account says bootible will fetch it", async () => {
    api.android.keepApk.mockResolvedValue("kept");
    const row = await apkRow();
    await tick();
    expect(row.querySelector(".file-pick-account")?.textContent).toBe(
      "In your bootible account. bootible fetches it when it sets up your device.",
    );
  });

  it("EmuDeck is its own switch above the emulator list, on with or without the list", async () => {
    androidState.apps = ["retroarch"];
    session.pickerKind = "emulators";
    await enterApps();
    const body = document.querySelector("#apps-body") as HTMLElement;
    expect(body.querySelector('[data-item="emudeck"]')).toBeNull();
    const row = body.firstElementChild as HTMLElement;
    expect(row.textContent).toContain("EmuDeck");
    expect(row.textContent).toContain("your own APK");
    const sw = row.querySelector<HTMLInputElement>("input[type=checkbox]") as HTMLInputElement;
    expect(sw.checked).toBe(false);

    sw.click();
    expect(androidState.apps).toEqual(["retroarch", "emudeck"]);
    expect(document.querySelector("#apps-count")?.textContent).toBe("2 emulators selected");

    body.querySelector<HTMLInputElement>('[data-item="retroarch"]')?.click();
    expect(androidState.apps).toEqual(["emudeck"]);
    expect(document.querySelector("#apps-count")?.textContent).toBe("1 emulator selected");
  });

  it("the apps list says where each app comes from, and picking DroidDeck lifts the limit", async () => {
    session.pickerKind = "apps";
    await enterApps();
    const body = document.querySelector("#apps-body") as HTMLElement;
    expect(body.textContent).not.toContain("RetroArch");
    expect(body.textContent).toContain("Play Store: you install it from a list at the end");
    expect(body.querySelector('[data-item="neostation"]')?.closest("label")?.textContent).toContain(
      "You bring the APK",
    );
    expect(androidState.liftChildProcessLimit).toBe(false);
    body.querySelector<HTMLInputElement>('[data-item="droiddeck"]')?.click();
    expect(androidState.apps).toContain("droiddeck");
    expect(androidState.liftChildProcessLimit).toBe(true);
  });

  it("a bring-your-own app is listed once, with its APK chosen under its own row", async () => {
    session.pickerKind = "apps";
    await enterApps();
    const body = document.querySelector("#apps-body") as HTMLElement;
    // One row for the app, under its group's "You bring the APK" heading.
    expect(body.querySelectorAll('[data-item="neostation"]')).toHaveLength(1);
    const group = body.querySelector('[data-group="Frontend"]') as HTMLElement;
    expect(group.querySelector(".picker-run")?.textContent).toBe("You bring the APK");
    const row = body.querySelector<HTMLElement>('[data-file="neostation"]') as HTMLElement;
    const under = row.closest<HTMLElement>(".picker-under") as HTMLElement;
    // Nothing to choose until the app is picked.
    expect(under.hidden).toBe(true);
    body.querySelector<HTMLInputElement>('[data-item="neostation"]')?.click();
    expect(under.hidden).toBe(false);
    expect(androidState.apps).toContain("neostation");

    const status = () => row.querySelector(".file-pick-status")?.textContent;
    expect(status()).toBe("No file chosen yet, so bootible skips NeoStation.");
    const choose = row.querySelector<HTMLButtonElement>("[data-action=choose-file]");
    expect(choose?.textContent).toBe("Choose APK…");
    expect(row.querySelector<HTMLElement>("[data-action=clear-file]")?.hidden).toBe(true);
    expect(railText("apps", "own APKs")).toBe("0 of 1 chosen");

    row.querySelector<HTMLButtonElement>("[data-action=get-file]")?.click();
    expect(api.openPath).toHaveBeenCalledWith("https://example.test/neostation");

    choose?.click();
    await tick();
    expect(api.android.browseApk).toHaveBeenCalledWith("NeoStation");
    expect(androidState.apkFiles.neostation).toBe("C:\\Downloads\\neostation.apk");
    expect(status()).toBe("C:\\Downloads\\neostation.apk");
    expect(choose?.textContent).toBe("Choose another…");
    expect(railText("apps", "own APKs")).toBe("1 of 1 chosen");

    row.querySelector<HTMLButtonElement>("[data-action=clear-file]")?.click();
    expect(androidState.apkFiles.neostation).toBeUndefined();
    expect(status()).toBe("No file chosen yet, so bootible skips NeoStation.");
    expect(railText("apps", "own APKs")).toBe("0 of 1 chosen");
  });

  it("EmuDeck's APK is chosen under its own switch, once it is on", async () => {
    session.pickerKind = "emulators";
    await enterApps();
    const body = document.querySelector("#apps-body") as HTMLElement;
    const row = body.querySelector<HTMLElement>('[data-file="emudeck"]') as HTMLElement;
    expect(row.hidden).toBe(true);
    (body.firstElementChild as HTMLElement).querySelector<HTMLInputElement>("input")?.click();
    expect(row.hidden).toBe(false);
    expect(row.querySelector("[data-action=get-file]")?.textContent).toBe("Get EmuDeck");
  });

  it("front ends and game launchers are groups of their own", async () => {
    session.pickerKind = "apps";
    await enterApps();
    const body = document.querySelector("#apps-body") as HTMLElement;
    const names = (group: string) =>
      [...body.querySelectorAll(`[data-group="${group}"] > .app-items .app-name`)].map(
        (n) => n.textContent,
      );
    expect([...body.querySelectorAll(".app-group-name")].map((n) => n.textContent)).toEqual([
      "Utilities",
      "Browsers",
      "Front ends",
      "Game launchers",
    ]);
    expect(names("Frontend")).toEqual(["Cocoon", "NeoStation", "NeoStation Art"]);
    expect(names("Launcher")).toEqual(["DroidDeck"]);
  });

  it("an app that adds to another is a tick box under it, and goes when it does", async () => {
    session.pickerKind = "apps";
    await enterApps();
    const body = document.querySelector("#apps-body") as HTMLElement;
    const box = (id: string) =>
      body.querySelector<HTMLInputElement>(`[data-item="${id}"]`) as HTMLInputElement;
    const under = box("neostation-art").closest<HTMLElement>(".picker-under") as HTMLElement;
    expect(under).toBe(box("neostation").closest(".picker-item")?.querySelector(".picker-under"));
    expect(under.hidden).toBe(true);

    box("neostation").click();
    box("neostation-art").click();
    expect(androidState.apps).toEqual(["obtainium", "neostation", "neostation-art"]);
    expect(document.querySelector("#apps-count")?.textContent).toBe("3 apps selected");

    box("neostation").click();
    expect(androidState.apps).toEqual(["obtainium"]);
    expect(under.hidden).toBe(true);
    expect(document.querySelector("#apps-count")?.textContent).toBe("1 app selected");
  });
});

describe("Android configure: Obtainium's list", () => {
  it("has one box, under Obtainium's own row, for handing it the picked apps: on by default", async () => {
    session.pickerKind = "apps";
    await enterApps();
    const body = document.querySelector("#apps-body") as HTMLElement;
    const box = body.querySelector<HTMLInputElement>(
      '[data-setting="obtainium-list"]',
    ) as HTMLInputElement;
    const under = box.closest<HTMLElement>(".picker-under") as HTMLElement;
    expect(box.closest("label")?.textContent).toContain(
      "Manage all GitHub and GitLab apps with Obtainium",
    );
    // Obtainium is picked, so its box is shown; it is not one of the apps counted.
    expect(under.hidden).toBe(false);
    expect(box.checked).toBe(true);
    expect(railText("apps", "Obtainium")).toBe("manages your apps");
    expect(document.querySelector("#apps-count")?.textContent).toBe("1 app selected");

    box.click();
    expect(androidState.obtainium.seed).toBe(false);
    expect(railText("apps", "Obtainium")).toBe("not given your apps");
    expect(document.querySelector("#apps-count")?.textContent).toBe("1 app selected");

    body.querySelector<HTMLInputElement>('[data-item="obtainium"]')?.click();
    expect(under.hidden).toBe(true);
    expect(railText("apps", "Obtainium")).toBe("not picked");
  });

  it("takes as many project links as are typed, one per line, and says which can't be used", async () => {
    await enterConfigure();
    const links = section("configure", "lines") as HTMLElement;
    const box = links.querySelector<HTMLTextAreaElement>("textarea") as HTMLTextAreaElement;
    expect(links.querySelector("label")?.textContent).toBe("Project links");

    box.value = "https://github.com/owner/one\n\n  gitlab.com/group/two  \nhttps://github.com/a/b";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    expect(androidState.obtainium.links).toEqual([
      "https://github.com/owner/one",
      "gitlab.com/group/two",
      "https://github.com/a/b",
    ]);
    expect(box.getAttribute("aria-invalid")).toBeNull();

    box.value = "https://github.com/owner/one\nmy favourite app";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    expect(androidState.obtainium.links).toEqual(["https://github.com/owner/one"]);
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(links.querySelector(".form-field-error-text")?.textContent).toBe(
      "Not a GitHub or GitLab project link, so left out: my favourite app",
    );
  });
});

describe("Android configure: Play Store apps of the person's own", () => {
  const STARDEW = { package: "com.chucklefish.stardewvalley", name: "Stardew Valley" };
  const AUTHY = { package: "com.authy.authy", name: "Twilio Authy Authenticator" };
  const withLookup = (answers: Record<string, StoreLookup>) => {
    const lookUpStoreApp = vi.fn(
      async (line: string): Promise<StoreLookup> =>
        answers[line] ?? { ok: false, reason: "missing" },
    );
    Object.assign(api.android, { lookUpStoreApp });
    return lookUpStoreApp;
  };
  const parts = () => {
    const root = section("configure", "lookups") as HTMLElement;
    return {
      root,
      box: root.querySelector<HTMLTextAreaElement>("textarea") as HTMLTextAreaElement,
      find: root.querySelector<HTMLButtonElement>(
        "[data-action=find-lookups]",
      ) as HTMLButtonElement,
      rows: () => [...root.querySelectorAll<HTMLElement>(".lookup-item")],
      error: () => root.querySelector(".form-field-error-text")?.textContent ?? null,
    };
  };

  it("sends the person to bootible's own list for an app that is on it", async () => {
    withLookup({ chrome: { ok: false, reason: "listed", id: "chrome" } });
    await enterConfigure();
    const { box, find, rows, error } = parts();
    box.value = "chrome";
    find.click();
    await tick();
    await tick();
    expect(androidState.storeApps).toEqual([]);
    expect(rows()).toHaveLength(0);
    expect(error()).toBe(
      "Chrome is already in bootible's own list, under Browser. Tick it there instead.",
    );
    expect(box.value).toBe("chrome");
  });

  it("is left out where apps can't be looked up", async () => {
    await enterConfigure();
    expect(section("configure", "lookups")).toBeNull();
  });

  it("sits after the Obtainium links and says what the buttons at the end do", async () => {
    withLookup({});
    await enterConfigure();
    const order = [...main("configure").children].map(
      (node) => (node as HTMLElement).dataset.capability,
    );
    expect(order.slice(-2)).toEqual(["lines", "lookups"]);
    const { root, find, rows } = parts();
    expect(root.querySelector("label")?.textContent).toBe("App names or Play Store links");
    expect(find.textContent).toBe("Find apps");
    expect(root.textContent).toContain("opens its page on your AYN Thor");
    expect(rows()).toHaveLength(0);
  });

  it("looks each typed line up, lists what it found, and keeps what it couldn't find in the box", async () => {
    const lookUp = withLookup({
      "stardew valley": { ok: true, app: STARDEW },
      "https://play.google.com/store/apps/details?id=com.authy.authy": { ok: true, app: AUTHY },
    });
    await enterConfigure();
    const { box, find, rows, error, root } = parts();
    box.value =
      "stardew valley\n\nno such app\n  https://play.google.com/store/apps/details?id=com.authy.authy ";
    find.click();
    await tick();
    await tick();

    expect(lookUp.mock.calls.map((call) => call[0])).toEqual([
      "stardew valley",
      "no such app",
      "https://play.google.com/store/apps/details?id=com.authy.authy",
    ]);
    expect(androidState.storeApps).toEqual([STARDEW, AUTHY]);
    expect(rows().map((row) => row.textContent)).toEqual([
      "Stardew Valleycom.chucklefish.stardewvalleyRemove",
      "Twilio Authy Authenticatorcom.authy.authyRemove",
    ]);
    expect(root.textContent).toContain("2 apps to install from the Play Store");
    expect(box.value).toBe("no such app");
    expect(error()).toBe(
      'The Play Store has no app for "no such app". Check the spelling, or paste the app\'s Play Store link.',
    );
    expect(find.disabled).toBe(false);
    expect(railText("configure", "own Play Store apps")).toBe("2");
  });

  it("does not list the same app twice, and says when the Play Store couldn't be reached", async () => {
    withLookup({
      stardew: { ok: true, app: STARDEW },
      "Stardew Valley": { ok: true, app: STARDEW },
      authy: { ok: false, reason: "unreachable" },
    });
    await enterConfigure();
    const { box, find, rows, error } = parts();
    box.value = "stardew\nStardew Valley\nauthy";
    find.click();
    await tick();
    await tick();
    expect(rows()).toHaveLength(1);
    expect(androidState.storeApps).toEqual([STARDEW]);
    expect(box.value).toBe("authy");
    expect(error()).toBe(
      'Couldn\'t reach the Play Store to look up "authy". Check your internet connection, then press Find apps again.',
    );
  });

  it("takes an app off the list with its own Remove button", async () => {
    withLookup({});
    androidState.storeApps = [STARDEW, AUTHY];
    await enterConfigure();
    const { rows, root } = parts();
    const remove = rows()[0]?.querySelector<HTMLButtonElement>("button") as HTMLButtonElement;
    expect(remove.getAttribute("aria-label")).toBe("Remove Stardew Valley");
    remove.click();
    expect(androidState.storeApps).toEqual([AUTHY]);
    expect(rows().map((row) => row.dataset.lookup)).toEqual(["com.authy.authy"]);
    expect(root.textContent).toContain("1 app to install from the Play Store");
    expect(document.activeElement).toBe(rows()[0]?.querySelector("button"));
  });

  it("a profile keeps the list", async () => {
    withLookup({});
    androidState.storeApps = [STARDEW];
    const profile = androidProfile.capture("mine");
    androidState.storeApps = [];
    androidProfile.apply(profile);
    expect(androidState.storeApps).toEqual([STARDEW]);
  });
});

describe("Android steps: only what it has (finding 40)", () => {
  it("the save step holds the background pictures and the profile save, and nothing else", async () => {
    await enterAccess();
    await tick();
    expect(
      [...main("access").children].map((node) => (node as HTMLElement).dataset.capability),
    ).toEqual(["images", "profileSave"]);
    // The step is named for what it is here, not "Access".
    expect(field("access-eyebrow")).toBe("Save");
    expect(field("access-title")).toBe("Save your choices");
    expect(railSteps("access")).toEqual(["Configure", "Save", "Set up"]);
    expect(
      foot("access").querySelector<HTMLButtonElement>("[data-action=continue]")?.textContent,
    ).toBe("Continue to set up");
  });

  it("a background is chosen for each screen on its own, and removed again", async () => {
    const pictures = ["C:\\Pictures\\red sun.png", "C:\\Pictures\\floor.jpg"];
    Object.assign(api, { browseImage: vi.fn(async () => pictures.shift() ?? null) });
    await enterAccess();
    await tick();
    const personalise = section("access", "images") as HTMLElement;
    const buttons = [...personalise.querySelectorAll<HTMLButtonElement>(".img-btn")];
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Choose top screen background…",
      "Choose bottom screen background…",
    ]);
    // Where they go, so they can be used with or without Cocoon.
    expect(personalise.querySelector(".form-hint")?.textContent).toBe(
      "bootible puts them in Pictures/wallpapers on the device, as top and bottom. Choose them from there in your home app's background setting. With Cocoon, they are also added as a theme called bootible.",
    );
    expect(railText("access", "top background")).toBe("none");

    buttons[1]?.click();
    await tick();
    expect(androidState.cocoonBackgrounds).toEqual({
      top: "",
      bottom: "C:\\Pictures\\red sun.png",
    });
    buttons[0]?.click();
    await tick();
    expect(androidState.cocoonBackgrounds.top).toBe("C:\\Pictures\\floor.jpg");
    expect(railText("access", "top background")).toBe("floor.jpg");
    expect(railText("access", "bottom background")).toBe("red sun.png");
    expect(androidProfile.capture("Thor").ui).toMatchObject({
      cocoonBackgrounds: { top: "C:\\Pictures\\floor.jpg", bottom: "C:\\Pictures\\red sun.png" },
    });

    personalise.querySelectorAll<HTMLButtonElement>(".link-button")[0]?.click();
    expect(androidState.cocoonBackgrounds.top).toBe("");
    expect(railText("access", "top background")).toBe("none");
  });

  it("a chosen background is kept in the account, and the profile names it there", async () => {
    const id = `cocoon-${"ab".repeat(16)}`;
    Object.assign(api, { browseImage: vi.fn(async () => "C:\\Pictures\\red sun.png") });
    await enterAccess();
    await tick();
    const personalise = section("access", "images") as HTMLElement;
    const says = (): (string | null)[] =>
      [...personalise.querySelectorAll(".img-account")].map((line) => line.textContent);
    expect(says()).toEqual(["", ""]);

    personalise.querySelectorAll<HTMLButtonElement>(".img-btn")[0]?.click();
    await tick();
    expect(api.android.keepPicture).toHaveBeenLastCalledWith("C:\\Pictures\\red sun.png", "");
    expect(says()).toEqual([
      "Kept in your bootible account, so the bootible app on your handheld can use it too.",
      "",
    ]);
    expect(androidProfile.capture("Thor").ui).toMatchObject({
      cocoonBackgroundFiles: { top: id, bottom: "" },
    });

    // Signed out, the picture stays on this computer and the profile names none.
    api.android.keepPicture.mockResolvedValueOnce({ state: "signed-out", id: "" });
    personalise.querySelectorAll<HTMLButtonElement>(".img-btn")[1]?.click();
    await tick();
    expect(says()[1]).toContain("Sign in to keep it in your bootible account.");
    expect(androidState.cocoonBackgroundFiles).toEqual({ top: id, bottom: "" });

    personalise.querySelectorAll<HTMLButtonElement>(".link-button")[0]?.click();
    await tick();
    expect(androidState.cocoonBackgroundFiles.top).toBe("");
    expect(says()[0]).toBe("");
  });

  it("a saved background is checked against the account when the step opens", async () => {
    const id = `cocoon-${"cd".repeat(16)}`;
    androidState.cocoonBackgrounds.top = "D:\\other-pc\\top.png";
    androidState.cocoonBackgroundFiles.top = id;
    api.android.keepPicture.mockResolvedValueOnce({ state: "kept", id });
    await enterAccess();
    await tick();
    expect(api.android.keepPicture).toHaveBeenCalledWith("D:\\other-pc\\top.png", id);
    expect(androidState.cocoonBackgroundFiles.top).toBe(id);
  });

  it("a profile round-trips every choice, and one saved with old settings still loads", async () => {
    androidState.apps = ["retroarch"];
    androidState.ayn.controllerStyle = "xbox";
    await enterAccess();
    await tick();
    const bar = section("access", "profileSave") as HTMLElement;
    const name = bar.querySelector("[data-field=name]") as HTMLInputElement;
    name.value = "Thor";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    bar.querySelector<HTMLButtonElement>("[data-action=save-new]")?.click();
    await tick();
    await tick();
    expect(saved[0]?.deviceModel).toBe("ayn-thor");
    expect(saved[0]?.ui).toMatchObject({ apps: ["retroarch"], ayn: { controllerStyle: "xbox" } });

    // A profile that already held a performance and fan mode.
    androidProfile.apply({
      name: "Old",
      ui: {
        apps: ["melonds"],
        ayn: { performance: "high", fan: "quiet", controllerStyle: "nintendo" },
      },
      secrets: {},
    });
    expect(androidState.apps).toEqual(["melonds"]);
    expect(androidState.ayn).toEqual({
      performance: "high",
      fan: "quiet",
      controllerStyle: "nintendo",
    });
    // Saving it again keeps what it held.
    expect(androidProfile.capture("Old").ui).toMatchObject({ ayn: { performance: "high" } });
  });

  it("the last step is set up over USB, in the shared shell", async () => {
    scan = {
      state: "ok",
      devices: [{ serial: "THOR1", state: "device", model: "AYN Thor", wireless: false }],
    };
    await enterMedia();
    await tick();
    expect(field("media-eyebrow")).toBe("Set up");
    expect(field("media-title")).toBe("Set up your device");
    const tabs = [...main("media").querySelectorAll("[role=tab]")].map((t) => t.textContent);
    expect(tabs).toEqual(["Set up over USB"]);
    expect(main("media").querySelector(".media-intro")?.textContent).toContain("USB cable");
    expect(main("media").textContent).not.toMatch(/wi-?fi/i);
    // The device was looked for on arrival, and its plan checked without a click.
    expect(api.android.devices).toHaveBeenCalledOnce();
    expect(api.android.plan).toHaveBeenCalledWith(
      "THOR1",
      expect.objectContaining({ apps: ["obtainium"] }),
    );
    expect(main("media").textContent).toContain("AYN Thor connected");
    const setup = main("media").querySelector<HTMLButtonElement>("[data-action=setup]");
    expect(setup?.disabled).toBe(false);
    expect(main("media").querySelectorAll(".btn-primary")).toHaveLength(1);
    // It is the last step: Back, and no Continue.
    expect(foot("media").querySelector("[data-action=continue]")).toBeNull();
  });

  it("coming back to the last step looks for the device again (finding 41)", async () => {
    scan = {
      state: "ok",
      devices: [{ serial: "THOR1", state: "device", model: "AYN Thor", wireless: false }],
    };
    await enterMedia();
    await tick();
    expect(main("media").textContent).toContain("AYN Thor connected");
    scan = { state: "ok", devices: [] };
    await enterMedia();
    await tick();
    expect(api.android.devices).toHaveBeenCalledTimes(2);
    expect(main("media").textContent).not.toContain("AYN Thor connected");
    expect(main("media").textContent).toContain("No device found");
    const setup = main("media").querySelector<HTMLButtonElement>("[data-action=setup]");
    expect(setup?.disabled).toBe(true);
    // The reason is on screen, not left to be guessed.
    expect(main("media").querySelector(".media-blocked")?.textContent).toBe(
      "Connect your AYN Thor with a USB cable first.",
    );
  });
});

describe("home copy is true for each device", () => {
  it("Android says what it does today: no 'coming', no Wi-Fi promise (findings 9, 43)", () => {
    const adapter = currentAdapter();
    const copy = [
      adapter?.home.flow,
      adapter?.home.firstStep,
      ...Object.values(adapter?.copy ?? {}),
    ];
    for (const line of copy) {
      expect(line).not.toMatch(/coming|wi-?fi|soon/i);
    }
    expect(adapter?.home.flow).toContain("USB cable");
    expect(adapter?.home.firstStep).toBe("choose your apps");
  });

  it.each(["android", "steamos"])("%s has no Windows wording on its home read-out", (os) => {
    session.deviceOs = os;
    const home = currentAdapter()?.home;
    expect(home?.flow).toBeTruthy();
    expect(`${home?.flow} ${home?.firstStep}`).not.toMatch(/windows|wipe/i);
  });
});

describe("Android configure: Obtainium's tokens and proxy", () => {
  const type = (setting: string, value: string): HTMLInputElement => {
    const input = document.querySelector<HTMLInputElement>(
      `#apps-body [data-setting="${setting}"] input`,
    ) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return input;
  };

  it("are typed under Obtainium's row, and the tokens are kept with the profile's passwords", async () => {
    session.pickerKind = "apps";
    await enterApps();
    const github = type("obtainium-githubToken", " ghp_example ");
    expect(github.type).toBe("password");
    expect(
      github.closest(".picker-under")?.querySelector('[data-setting="obtainium-list"]'),
    ).not.toBeNull();
    type("obtainium-gitlabToken", "glpat-example");
    const proxy = type("obtainium-githubProxy", "https://gh-proxy.com/");
    expect(androidState.obtainium).toMatchObject({
      githubToken: "ghp_example",
      gitlabToken: "glpat-example",
      githubProxy: "gh-proxy.com",
    });

    const profile = androidProfile.capture("Thor");
    expect(profile.secrets).toEqual({
      obtainiumGithubToken: "ghp_example",
      obtainiumGitlabToken: "glpat-example",
    });
    expect(JSON.stringify(profile.ui)).not.toContain("example");
    expect(profile.ui).toMatchObject({ obtainium: { githubProxy: "gh-proxy.com" } });

    type("obtainium-githubProxy", "not a proxy");
    expect(proxy.getAttribute("aria-invalid")).toBe("true");
    expect(androidState.obtainium.githubProxy).toBeUndefined();
    type("obtainium-githubToken", "");
    expect(androidProfile.capture("Thor").secrets).toEqual({
      obtainiumGitlabToken: "glpat-example",
    });
  });

  it("come back from a loaded profile's passwords, and never from its choices", () => {
    androidProfile.apply({
      name: "Thor",
      ui: { obtainium: { seed: true, links: [], githubToken: "from-choices" } },
      secrets: { obtainiumGitlabToken: "glpat-example" },
    });
    expect(androidState.obtainium.githubToken).toBeUndefined();
    expect(androidState.obtainium.gitlabToken).toBe("glpat-example");

    androidProfile.apply({ name: "Bare", ui: {}, secrets: {} });
    expect(androidState.obtainium.gitlabToken).toBeUndefined();
  });

  it("are not offered where bootible can't set a device up itself", async () => {
    Reflect.deleteProperty(api.android, "apply");
    session.pickerKind = "apps";
    await enterApps();
    expect(document.querySelector('#apps-body [data-setting="obtainium-list"]')).not.toBeNull();
    expect(document.querySelector('#apps-body [data-setting^="obtainium-g"]')).toBeNull();
  });
});
