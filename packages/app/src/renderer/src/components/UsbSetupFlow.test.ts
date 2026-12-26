// @vitest-environment jsdom
import type {
  AdbDevice,
  AdbDeviceScan,
  AndroidApplyResult,
  AndroidConfig,
  AndroidFacts,
  AndroidPlanResult,
  AndroidPlanStep,
  OpResult,
  SetupStepEvent,
  StoreCheckResult,
} from "@bootible/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type UsbSetupApi, UsbSetupFlow } from "./UsbSetupFlow";

const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => {
  document.body.replaceChildren();
  // What one test marked as done on a device must not reach the next.
  localStorage.clear();
});

const thor: AdbDevice = { serial: "THOR1", state: "device", model: "AYN Thor", wireless: false };
const phone: AdbDevice = { serial: "PIX8", state: "device", model: "Pixel 8", wireless: false };

const facts = (model: string, manufacturer: string, serial = "THOR1"): AndroidFacts => ({
  serial,
  deviceId: serial,
  model,
  manufacturer,
  androidVersion: "13",
  sdk: 33,
  soc: "SM8550",
  abis: ["arm64-v8a"],
  packages: [],
  settings: {},
});

const steps: AndroidPlanStep[] = [
  {
    id: "app:retroarch",
    label: "Install RetroArch",
    kind: "install",
    status: "todo",
    url: "https://example.test/retroarch.apk",
  },
  { id: "app:firefox", label: "Firefox is installed", kind: "install", status: "done" },
  {
    id: "controller-layout",
    label: "Set the Xbox button layout",
    kind: "settings",
    status: "todo",
    reason: "AYN controller setting",
    commands: ["settings put system temp_abxy_layout_mode 0"],
  },
];

const thorPlan: AndroidPlanResult = {
  facts: facts("AYN Thor", "AYN"),
  device: { id: "ayn-thor", name: "AYN Thor" },
  steps,
};
const phonePlan: AndroidPlanResult = {
  facts: facts("Pixel 8", "Google", "PIX8"),
  device: null,
  steps,
};

const config = (): AndroidConfig => ({
  apps: ["retroarch", "firefox"],
  dualScreenPresets: true,
  liftChildProcessLimit: false,
  autoRotate: "unchanged",
  ayn: { performance: "unchanged", fan: "unchanged", controllerStyle: "xbox" },
  cocoonBackgrounds: { top: "", bottom: "" },
  cocoonBackgroundFiles: { top: "", bottom: "" },
  storeApps: [],
  obtainium: { seed: true, links: [] },
  apkFiles: {},
});

const done = (over: Partial<AndroidApplyResult> = {}): AndroidApplyResult => ({
  ok: 2,
  failed: 0,
  skipped: 1,
  dryRun: false,
  changed: [],
  ...over,
});

interface Setup {
  scan?: AdbDeviceScan | (() => AdbDeviceScan);
  plan?: AndroidPlanResult | ((serial: string | null) => AndroidPlanResult);
  current?: { config: AndroidConfig };
}

function mount(setup: Setup = {}) {
  let onStep: ((event: SetupStepEvent) => void) | null = null;
  let finishApply: (result: AndroidApplyResult) => void = () => {};
  const current = setup.current ?? { config: config() };
  const scanOf = (): AdbDeviceScan =>
    typeof setup.scan === "function"
      ? setup.scan()
      : (setup.scan ?? { state: "ok", devices: [thor] });
  const api = {
    devices: vi.fn(async () => scanOf()),
    installAdb: vi.fn(async () => ({ found: true })),
    plan: vi.fn(async (serial: string | null) => {
      if (typeof setup.plan === "function") return setup.plan(serial);
      return setup.plan ?? (serial ? thorPlan : { facts: null, device: null, steps });
    }),
    apply: vi.fn(
      () =>
        new Promise<AndroidApplyResult>((resolve) => {
          finishApply = resolve;
        }),
    ),
    undo: vi.fn(async () => done({ ok: 1, skipped: 0 })),
    cancel: vi.fn(async () => ({ ok: true })),
    openAccount: vi.fn(async (): Promise<OpResult> => ({ ok: true })),
    openStore: vi.fn(async (): Promise<OpResult> => ({ ok: true })),
    typeText: vi.fn(async (): Promise<OpResult> => ({ ok: true })),
    checkStore: vi.fn(async (): Promise<StoreCheckResult> => ({ ok: true, installed: [] })),
    onStep: vi.fn((cb: (event: SetupStepEvent) => void) => {
      onStep = cb;
      return () => {
        onStep = null;
      };
    }),
  } satisfies UsbSetupApi;
  const onRunningChange = vi.fn();
  const openLog = vi.fn();
  const flow = UsbSetupFlow({
    api: () => api,
    config: () => current.config,
    device: () => ({ id: "ayn-thor", name: "AYN Thor" }),
    onRunningChange,
    openLog,
  });
  document.body.append(flow.root);
  const q = <T extends HTMLElement>(selector: string) => flow.root.querySelector<T>(selector) as T;
  const button = (action: string) => q<HTMLButtonElement>(`[data-action="${action}"]`);
  return {
    flow,
    api,
    current,
    onRunningChange,
    openLog,
    q,
    button,
    connect: () => q(".usb-connect-state").textContent ?? "",
    why: () => (q<HTMLElement>(".media-blocked").hidden ? "" : q(".media-blocked").textContent),
    row: (id: string) => q(`[data-step="${id}"]`),
    emit: (event: SetupStepEvent) => onStep?.(event),
    finish: (result: AndroidApplyResult) => finishApply(result),
    complete: () => q<HTMLElement>(".media-complete"),
    panel: () => q<HTMLElement>(".media-progress"),
  };
}

async function entered(setup: Setup = {}) {
  const m = mount(setup);
  await m.flow.enter();
  await flush();
  return m;
}

describe("UsbSetupFlow: each connection state says what it is (finding 24)", () => {
  it("ADB isn't on this PC: offers bootible's own download, with its size", async () => {
    let installed = false;
    const m = mount({
      scan: () => (installed ? { state: "ok", devices: [thor] } : { state: "no-adb", devices: [] }),
    });
    await m.flow.enter();
    await flush();
    expect(m.connect()).toMatch(/ADB.*isn't on this PC yet/);
    const get = m.button("install-adb");
    expect(get.textContent).toBe("Download ADB (about 8 MB)");
    expect(m.why()).toBe("Download ADB first, so bootible can talk to the device.");
    expect(m.button("setup").disabled).toBe(true);

    installed = true;
    get.click();
    await flush();
    await flush();
    expect(m.api.installAdb).toHaveBeenCalledOnce();
    // It looks for the device again by itself once ADB is there.
    expect(m.connect()).toContain("AYN Thor connected");
  });

  it("the ADB download failing says why, and offers it again", async () => {
    const m = mount({ scan: { state: "no-adb", devices: [] } });
    m.api.installAdb.mockResolvedValue({
      found: false,
      error: { message: "Couldn't set up ADB on this PC. Check your connection and try again." },
    } as never);
    await m.flow.enter();
    await flush();
    m.button("install-adb").click();
    await flush();
    expect(m.connect()).toContain("Check your connection and try again.");
    expect(m.button("install-adb")).not.toBeNull();
  });

  it("ADB failed: a plain message, Retry, and the raw text behind Show details", async () => {
    const m = await entered({
      scan: {
        state: "failed",
        devices: [],
        error: {
          message: "ADB couldn't talk to the device. Unplug it, plug it back in, then check again.",
          detail: "adb: cannot connect to daemon",
        },
      },
    });
    const state = m.q(".usb-connect-state");
    expect(state.querySelector(".status-text")?.textContent).toMatch(/ADB couldn't talk/);
    expect(state.querySelector(".status-text")?.textContent).not.toContain("daemon");
    expect(state.querySelector("details pre")?.textContent).toBe("adb: cannot connect to daemon");
    const retry = state.querySelector<HTMLButtonElement>(".status-retry") as HTMLButtonElement;
    retry.click();
    await flush();
    expect(m.api.devices).toHaveBeenCalledTimes(2);
    // A failure is never shown as "no device found".
    expect(m.connect()).not.toContain("No device found");
  });

  it("no device: first-time steps as a short numbered list, and no Wi-Fi promise (finding 9)", async () => {
    const m = await entered({ scan: { state: "ok", devices: [] } });
    expect(m.connect()).toContain("No device found");
    const list = m.q(".usb-connect-state ol");
    expect(list.children).toHaveLength(4);
    expect(list.textContent).toContain("USB debugging");
    expect(list.textContent).toContain("USB cable");
    expect(m.flow.root.textContent).not.toMatch(/wi-?fi/i);
    expect(m.why()).toBe("Connect your AYN Thor with a USB cable first.");
    expect(m.api.plan).not.toHaveBeenCalled();
  });

  it("unauthorized: tells the user to unlock it and tap Allow", async () => {
    const m = await entered({
      scan: { state: "ok", devices: [{ ...thor, state: "unauthorized" }] },
    });
    expect(m.connect()).toContain("Unlock the handheld and tap Allow on the USB debugging prompt.");
    expect(m.connect()).not.toContain("connected (");
    expect(m.button("setup").disabled).toBe(true);
    expect(m.why()).toMatch(/connected but not ready/);
    expect(m.api.plan).not.toHaveBeenCalled();
  });

  it("on a Mac and on Linux: names that computer, and the size of its own ADB", async () => {
    const before = window.bootible;
    const on = async (hostOs: string, scan: AdbDeviceScan): Promise<string> => {
      window.bootible = { hostOs } as unknown as typeof window.bootible;
      return (await entered({ scan })).connect();
    };
    try {
      const noAdb: AdbDeviceScan = { state: "no-adb", devices: [] };
      expect(await on("mac", noAdb)).toMatch(/isn't on this Mac yet.*about 17 MB/);
      expect(await on("linux", noAdb)).toMatch(/isn't on this computer yet.*about 10 MB/);
      const blocked: AdbDeviceScan = {
        state: "ok",
        devices: [{ ...thor, state: "no permissions" }],
      };
      expect(await on("linux", blocked)).toContain("Android USB rules");
      expect(await on("mac", { state: "ok", devices: [] })).toContain("into this Mac with a USB");
    } finally {
      window.bootible = before;
    }
  });

  it("offline: says so, with what to do", async () => {
    const m = await entered({ scan: { state: "ok", devices: [{ ...thor, state: "offline" }] } });
    expect(m.connect()).toMatch(/Connected but not responding\. Unplug it/);
  });

  it("connected and recognised: says which device, and checks the plan by itself (finding 10)", async () => {
    const m = await entered();
    expect(m.connect()).toBe("AYN Thor connected (AYN Thor, Android 13).");
    expect(m.api.plan).toHaveBeenCalledWith("THOR1", m.current.config);
    expect(m.row("app:retroarch").dataset.status).toBe("todo");
    expect(m.row("app:firefox").dataset.status).toBe("already-done");
    // The one primary button is ready, with no reason needed.
    expect(m.button("setup").disabled).toBe(false);
    expect(m.why()).toBe("");
    expect(m.flow.root.querySelectorAll(".btn-primary")).toHaveLength(1);
    expect(m.button("dry-run").className).toBe("btn-ghost");
  });

  it("connected but not the picked device: names it, and only previews", async () => {
    const m = await entered({ scan: { state: "ok", devices: [phone] }, plan: phonePlan });
    expect(m.connect()).toBe(
      "This is Google Pixel 8, Android 13, not a AYN Thor. bootible will only preview.",
    );
    // Never "connected", as if it were the right device.
    expect(m.connect()).not.toMatch(/Pixel 8 connected|AYN Thor connected/);
    expect(m.q(".usb-connect-state .status-warning")).not.toBeNull();
    expect(m.button("setup").disabled).toBe(true);
    expect(m.why()).toBe(
      "Only your AYN Thor can be set up. This device can be previewed with Dry run.",
    );
    expect(m.button("setup").getAttribute("aria-describedby")).toBe(m.q(".media-blocked").id);
    expect(m.button("dry-run").disabled).toBe(false);
  });

  it("another handheld bootible knows is still not the picked one", async () => {
    const m = await entered({
      scan: { state: "ok", devices: [{ ...phone, model: "Retroid Pocket 5" }] },
      plan: {
        facts: facts("Retroid Pocket 5", "Retroid", "PIX8"),
        device: { id: "retroid-pocket-5", name: "Retroid Pocket 5" },
        steps,
      },
    });
    expect(m.connect()).toContain("not a AYN Thor. bootible will only preview.");
    expect(m.connect()).toContain("Go back and pick Retroid Pocket 5");
    expect(m.button("setup").disabled).toBe(true);
  });

  it("a device already connected over Wi-Fi is simply listed", async () => {
    const m = await entered({
      scan: { state: "ok", devices: [{ ...thor, serial: "10.0.0.5:5555", wireless: true }] },
    });
    expect(m.connect()).toBe("AYN Thor connected over Wi-Fi (AYN Thor, Android 13).");
  });

  it("two ready devices: the user chooses which, and the plan follows", async () => {
    const m = await entered({
      scan: { state: "ok", devices: [thor, phone] },
      plan: (serial) => (serial === "PIX8" ? phonePlan : thorPlan),
    });
    const radios = [...m.flow.root.querySelectorAll<HTMLInputElement>("input[type=radio]")];
    expect(radios.map((r) => r.value)).toEqual(["THOR1", "PIX8"]);
    expect(m.button("setup").disabled).toBe(false);
    (radios[1] as HTMLInputElement).click();
    await flush();
    expect(m.api.plan).toHaveBeenLastCalledWith("PIX8", m.current.config);
    expect(m.connect()).toContain("not a AYN Thor");
    expect(m.button("setup").disabled).toBe(true);
  });

  it("a device that can't be read is an error with Retry, not a plan", async () => {
    const m = await entered({ plan: { facts: null, device: null, steps } });
    expect(m.connect()).toMatch(/Couldn't read the device/);
    expect(m.button("setup").disabled).toBe(true);
    expect(m.why()).toBe("bootible couldn't read the device. Press Retry above.");
  });

  it("outside the app there is no bridge: says so instead of looking forever", async () => {
    const flow = UsbSetupFlow({
      api: () => undefined,
      config,
      device: () => ({ id: "ayn-thor", name: "AYN Thor" }),
    });
    await flow.enter();
    expect(flow.root.textContent).toContain("only works inside the bootible app");
  });

  it("keeps the keyboard where it was: on Refresh, and on the device just picked", async () => {
    const m = await entered({
      scan: { state: "ok", devices: [thor, phone] },
      plan: (serial) => (serial === "PIX8" ? phonePlan : thorPlan),
    });
    const refresh = m.button("refresh");
    refresh.focus();
    refresh.click();
    // Still usable and still focused while it looks, and after.
    expect(refresh.disabled).toBe(false);
    expect(document.activeElement).toBe(refresh);
    await flush();
    await flush();
    expect(document.activeElement).toBe(refresh);

    const second = m.flow.root.querySelectorAll<HTMLInputElement>("input[type=radio]")[1];
    second?.focus();
    second?.click();
    await flush();
    const active = document.activeElement as HTMLInputElement;
    expect(active.type).toBe("radio");
    expect(active.value).toBe("PIX8");
  });

  it("Retry after a failed look leaves the keyboard on Refresh, not nowhere", async () => {
    let ok = false;
    const m = await entered({
      scan: () =>
        ok
          ? { state: "ok", devices: [] }
          : {
              state: "failed",
              devices: [],
              error: { message: "ADB couldn't talk to the device." },
            },
    });
    const retry = m.q<HTMLButtonElement>(".usb-connect-state .status-retry");
    retry.focus();
    ok = true;
    retry.click();
    await flush();
    expect(m.connect()).toContain("No device found");
    expect(document.activeElement).toBe(m.button("refresh"));
  });
});

describe("UsbSetupFlow: never a stale connection or plan (finding 41)", () => {
  it("looks for the device again on every entry and on Refresh", async () => {
    let devices: AdbDevice[] = [thor];
    const m = await entered({ scan: () => ({ state: "ok", devices }) });
    expect(m.connect()).toContain("AYN Thor connected");

    devices = [];
    await m.flow.enter();
    await flush();
    expect(m.api.devices).toHaveBeenCalledTimes(2);
    expect(m.connect()).toContain("No device found");
    expect(m.connect()).not.toContain("connected (");
    // The plan made for the device that left goes with it.
    expect(m.flow.root.querySelector("[data-step]")).toBeNull();
    expect(m.button("setup").disabled).toBe(true);

    devices = [thor];
    m.button("refresh").click();
    await flush();
    await flush();
    expect(m.connect()).toContain("AYN Thor connected");
    expect(m.row("app:retroarch")).not.toBeNull();
  });

  it("re-checks the plan when the choices change, and not when they haven't", async () => {
    const m = await entered();
    expect(m.api.plan).toHaveBeenCalledTimes(1);
    await m.flow.enter();
    await flush();
    expect(m.api.plan).toHaveBeenCalledTimes(1);

    m.current.config = { ...config(), apps: ["retroarch"] };
    await m.flow.enter();
    await flush();
    expect(m.api.plan).toHaveBeenCalledTimes(2);
    expect(m.api.plan).toHaveBeenLastCalledWith("THOR1", m.current.config);
  });

  it("with no device, a preview is on request and says nothing was checked", async () => {
    const m = await entered({ scan: { state: "ok", devices: [] } });
    expect(m.button("dry-run").hidden).toBe(true);
    m.button("preview").click();
    await flush();
    expect(m.api.plan).toHaveBeenCalledWith(null, m.current.config);
    expect(m.q(".usb-plan-note").textContent).toMatch(/No device connected/);
    expect(m.row("app:retroarch")).not.toBeNull();
    // A preview never unlocks the real run.
    expect(m.button("setup").disabled).toBe(true);
  });

  it("says why when there is nothing left to do", async () => {
    const m = await entered({
      plan: { ...thorPlan, steps: steps.filter((s) => s.status === "done") },
    });
    expect(m.button("setup").disabled).toBe(true);
    expect(m.why()).toBe("Everything you picked is already on the device.");
  });
});

describe("UsbSetupFlow: the plan's reasons are plain, the raw text is behind details (finding 23)", () => {
  it("an install shows what will happen; its address is in Show details", async () => {
    const m = await entered();
    const row = m.row("app:retroarch");
    expect(row.querySelector(".step-reason")?.textContent).toBe(
      "Downloads the app, then installs it.",
    );
    expect(row.querySelector(".step-reason")?.textContent).not.toContain("http");
    expect(row.querySelector("details pre")?.textContent).toBe(
      "https://example.test/retroarch.apk",
    );
    expect(m.row("controller-layout").querySelector("details pre")?.textContent).toBe(
      "settings put system temp_abxy_layout_mode 0",
    );
  });

  it("a failed step never shows adb's output as its message", async () => {
    const m = await entered();
    m.button("setup").click();
    await flush();
    m.emit({
      id: "app:retroarch",
      label: "Install RetroArch",
      status: "failed",
      detail: "adb: failed to install retroarch.apk: Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]",
    });
    const row = m.row("app:retroarch");
    expect(row.querySelector(".step-reason")?.textContent).toBe(
      "This step failed. The other steps carried on.",
    );
    expect(row.querySelector("details pre")?.textContent).toContain("INSTALL_FAILED");
  });
});

describe("UsbSetupFlow: a run is live (findings 8, 41)", () => {
  it("steps update in place as they arrive, with a live summary and focus kept", async () => {
    const m = await entered();
    const before = m.row("app:retroarch");
    m.button("setup").click();
    await flush();
    expect(m.api.apply).toHaveBeenCalledWith({
      serial: "THOR1",
      config: m.current.config,
      dryRun: false,
    });
    expect(m.onRunningChange).toHaveBeenLastCalledWith(true);
    expect(m.flow.running).toBe(true);
    expect(m.button("setup").disabled).toBe(true);
    expect(m.button("refresh").disabled).toBe(true);

    const cancel = m.q<HTMLButtonElement>(".media-progress-cancel");
    cancel.focus();
    m.emit({ id: "app:retroarch", label: "Install RetroArch", status: "running" });
    // The result isn't back yet, and the step is already showing.
    expect(m.row("app:retroarch").dataset.status).toBe("running");
    const live = m.q(".media-progress-msg");
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.textContent).toBe("Step 1 of 3: Install RetroArch");

    m.emit({ id: "app:retroarch", label: "Install RetroArch", status: "ok" });
    m.emit({ id: "app:firefox", label: "Firefox is installed", status: "skipped" });
    expect(m.row("app:retroarch").dataset.status).toBe("ok");
    expect(live.textContent).toBe("2 of 3 steps finished");
    // Patched, not rebuilt: the same row, and the keyboard is still on Cancel.
    expect(m.row("app:retroarch")).toBe(before);
    expect(document.activeElement).toBe(cancel);

    m.finish(done());
    await flush();
    expect(m.flow.running).toBe(false);
    expect(m.onRunningChange).toHaveBeenLastCalledWith(false);
  });

  it("starting a run clears the last result: no stale dry-run verdict", async () => {
    const m = await entered();
    m.button("dry-run").click();
    await flush();
    m.emit({ id: "app:retroarch", label: "Install RetroArch", status: "would-run" });
    m.finish(done({ ok: 0, skipped: 1, dryRun: true }));
    await flush();
    expect(m.complete().hidden).toBe(false);
    expect(m.complete().textContent).toContain("Dry run finished");
    expect(m.complete().textContent).toContain("Nothing on the device was changed.");
    expect(m.row("app:retroarch").dataset.status).toBe("would-run");

    m.button("setup").click();
    await flush();
    expect(m.complete().hidden).toBe(true);
    // The list is back to the plan, ready for this run's own events.
    expect(m.row("app:retroarch").dataset.status).toBe("todo");
  });

  it("Cancel asks main to stop, and the result says the rest was skipped", async () => {
    const m = await entered();
    m.button("setup").click();
    await flush();
    m.emit({ id: "app:retroarch", label: "Install RetroArch", status: "running" });
    const cancel = m.q<HTMLButtonElement>(".media-progress-cancel");
    cancel.click();
    expect(m.api.cancel).toHaveBeenCalledOnce();
    expect(cancel.disabled).toBe(true);
    m.emit({
      id: "controller-layout",
      label: "Set the Xbox button layout",
      status: "skipped",
      detail: "Cancelled before this step ran",
    });
    expect(m.row("controller-layout").querySelector(".step-reason")?.textContent).toBe(
      "Cancelled before this step ran",
    );
    m.finish(done({ ok: 1, skipped: 2, cancelled: true }));
    await flush();
    const panel = m.complete();
    expect(panel.hidden).toBe(false);
    expect(panel.dataset.tone).toBe("attention");
    expect(panel.querySelector(".media-complete-title")?.textContent).toBe("Setup stopped");
    expect(panel.textContent).toContain("The remaining steps were skipped.");
  });

  it("a run main refused is an error with a way to try again, not a result", async () => {
    const m = await entered();
    m.button("setup").click();
    await flush();
    m.finish(
      done({
        ok: 0,
        skipped: 0,
        blocked: "Couldn't read the device. Is USB debugging allowed on it?",
      }),
    );
    await flush();
    expect(m.complete().hidden).toBe(true);
    expect(m.panel().dataset.state).toBe("failed");
    expect(m.panel().textContent).toContain("Is USB debugging allowed");
  });

  it("the call itself failing is a plain message with the raw error behind details", async () => {
    const m = await entered();
    m.api.apply.mockRejectedValueOnce(new Error("Error invoking remote method 'android:apply'"));
    m.button("setup").click();
    await flush();
    expect(m.panel().dataset.state).toBe("failed");
    expect(m.q(".media-progress-msg").textContent).toMatch(/stopped unexpectedly/);
    expect(m.q(".media-progress-msg").textContent).not.toContain("remote method");
    expect(m.panel().querySelector(".media-progress-raw")?.textContent).toContain("remote method");
    expect(m.flow.running).toBe(false);
  });
});

describe("UsbSetupFlow: it ends in the shared completion panel (finding 40)", () => {
  it("shows what was done, skipped and failed, and what to do next", async () => {
    const m = await entered();
    m.button("setup").click();
    await flush();
    m.finish(done({ ok: 2, skipped: 1, failed: 0 }));
    await flush();
    const panel = m.complete();
    expect(panel.hidden).toBe(false);
    expect(panel.dataset.tone).toBe("success");
    expect(panel.querySelector(".media-complete-title")?.textContent).toBe("Setup finished");
    const pairs = [...panel.querySelectorAll("dt")].map(
      (dt) => `${dt.textContent}=${dt.nextElementSibling?.textContent}`,
    );
    expect(pairs).toEqual(["done=2", "skipped=1", "failed=0"]);
    expect(panel.querySelector(".media-complete-next")?.textContent).toBe(
      "Your AYN Thor is set up. You can unplug it.",
    );
    // Nothing was changed that can be put back, so no undo is offered.
    expect(panel.querySelector("[data-action=undo]")).toBeNull();
    // The focus goes to the result, so it is announced.
    expect(document.activeElement).toBe(panel.querySelector(".media-complete-title"));
  });

  it("failures are not shown as a success", async () => {
    const m = await entered();
    m.button("setup").click();
    await flush();
    m.finish(done({ ok: 1, failed: 1, skipped: 1 }));
    await flush();
    const panel = m.complete();
    expect(panel.dataset.tone).toBe("attention");
    expect(panel.querySelector(".media-complete-title")?.textContent).toBe(
      "Setup finished, 1 step failed",
    );
  });

  it("offers the log of a run that kept one, and opens it", async () => {
    const m = await entered();
    m.button("setup").click();
    await flush();
    m.finish(done({ logPath: "C:\\logs\\android-setup.log" }));
    await flush();
    const open = m
      .complete()
      .querySelector<HTMLButtonElement>("[data-action=open-log]") as HTMLButtonElement;
    expect(open.textContent).toBe("Open the log file");
    open.click();
    expect(m.openLog).toHaveBeenCalledWith("C:\\logs\\android-setup.log");
  });

  it("offers no log for a run that kept none", async () => {
    const m = await entered();
    m.button("setup").click();
    await flush();
    m.finish(done());
    await flush();
    expect(m.complete().querySelector("[data-action=open-log]")).toBeNull();
  });

  it("offers to put changed settings back, and runs the undo", async () => {
    const m = await entered();
    m.button("setup").click();
    await flush();
    m.finish(done({ changed: ["Set the Xbox button layout"] }));
    await flush();
    const panel = m.complete();
    expect(panel.textContent).toContain(
      "Settings bootible changed on the device: Set the Xbox button layout.",
    );
    const undo = panel.querySelector<HTMLButtonElement>("[data-action=undo]") as HTMLButtonElement;
    expect(undo.textContent).toBe("Put those back");
    undo.click();
    await flush();
    await flush();
    expect(m.api.undo).toHaveBeenCalledWith("THOR1");
    expect(m.complete().querySelector(".media-complete-title")?.textContent).toBe(
      "Settings put back",
    );
    expect(m.complete().querySelector("[data-action=undo]")).toBeNull();
  });

  it("after a real run it reads the device again, so the button follows what is left", async () => {
    let after = false;
    const m = await entered({
      plan: () =>
        after
          ? { ...thorPlan, steps: steps.map((s) => ({ ...s, status: "done" as const })) }
          : thorPlan,
    });
    m.button("setup").click();
    await flush();
    after = true;
    m.finish(done());
    await flush();
    await flush();
    expect(m.api.plan).toHaveBeenCalledTimes(2);
    expect(m.button("setup").disabled).toBe(true);
    expect(m.why()).toBe("Everything you picked is already on the device.");
    // The run's own steps and result stay on screen.
    expect(m.complete().hidden).toBe(false);
  });

  it("a dry run can't be started on nothing, and never changes the plan check", async () => {
    const m = await entered({ scan: { state: "ok", devices: [phone] }, plan: phonePlan });
    m.button("dry-run").click();
    await flush();
    expect(m.api.apply).toHaveBeenCalledWith({
      serial: "PIX8",
      config: m.current.config,
      dryRun: true,
    });
    m.finish(done({ ok: 0, dryRun: true }));
    await flush();
    expect(m.api.plan).toHaveBeenCalledTimes(1);
    // Still only a preview on a device that isn't the picked one.
    expect(m.button("setup").disabled).toBe(true);
  });
});

describe("UsbSetupFlow: the apps only the Play Store has", () => {
  const play = (id: string, name: string, status: "todo" | "done" = "todo"): AndroidPlanStep => ({
    id: `app:${id}`,
    label: `${name}, from the Play Store`,
    kind: status === "done" ? "install" : "store",
    status,
    app: { id, name, package: `pkg.${id}`, source: { kind: "play" } },
  });
  const withPlay: AndroidPlanResult = {
    ...thorPlan,
    steps: [...steps, play("chrome", "Chrome"), play("discord", "Discord")],
  };
  const list = (m: ReturnType<typeof mount>) => m.q<HTMLElement>(".store-apps");
  const install = (m: ReturnType<typeof mount>, id: string) =>
    m.q<HTMLButtonElement>(`[data-store-app="${id}"] .store-install`);
  const count = (m: ReturnType<typeof mount>) => m.q(".store-count").textContent;

  async function finished() {
    const m = await entered({ plan: withPlay });
    m.button("setup").click();
    await flush();
    m.finish(done());
    await flush();
    await flush();
    return m;
  }

  it("are in the plan but not in the run, and their list waits for it to end", async () => {
    const m = await entered({ plan: withPlay });
    expect(m.row("app:chrome").textContent).toContain("Chrome, from the Play Store");
    expect(list(m).hidden).toBe(true);
    m.button("setup").click();
    await flush();
    expect(m.row("app:chrome")).toBeNull();
    m.emit({ id: "app:retroarch", label: "Install RetroArch", status: "running" });
    expect(m.q(".media-progress-msg").textContent).toBe("Step 1 of 3: Install RetroArch");
    expect(list(m).hidden).toBe(true);
    m.finish(done());
    await flush();
    expect(list(m).hidden).toBe(false);
    expect(count(m)).toBe("0 of 2 installed");
    expect(m.q(".media-complete-next").textContent).toContain("in the list below");
    expect(m.api.openStore).not.toHaveBeenCalled();
    // Still the one primary button on the screen.
    expect(m.flow.root.querySelectorAll(".btn-primary")).toHaveLength(1);
  });

  it("Install opens that app's page only, and the tick comes when it is there", async () => {
    const m = await finished();
    vi.useFakeTimers();
    try {
      const button = install(m, "discord");
      expect(button.textContent).toBe("Install Discord");
      button.focus();
      button.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(m.api.openStore).toHaveBeenCalledTimes(1);
      expect(m.api.openStore).toHaveBeenCalledWith("THOR1", "discord");
      expect(m.q('[data-store-app="discord"]').textContent).toContain("tap Install there");

      await vi.advanceTimersByTimeAsync(3000);
      expect(count(m)).toBe("0 of 2 installed");
      m.api.checkStore.mockResolvedValue({ ok: true, installed: ["discord"] });
      await vi.advanceTimersByTimeAsync(3000);
      expect(m.q<HTMLElement>('[data-store-app="discord"]').dataset.installed).toBe("true");
      expect(button.hidden).toBe(true);
      expect(count(m)).toBe("1 of 2 installed");
      // The keyboard goes to the next app to install, not nowhere.
      expect(document.activeElement).toBe(install(m, "chrome"));

      // Nothing is waiting any more, so the device isn't asked again.
      const asked = m.api.checkStore.mock.calls.length;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(m.api.checkStore).toHaveBeenCalledTimes(asked);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the last one says so, and nothing is left to set up", async () => {
    const m = await finished();
    vi.useFakeTimers();
    try {
      m.api.checkStore.mockResolvedValue({ ok: true, installed: ["chrome", "discord"] });
      install(m, "chrome").click();
      await vi.advanceTimersByTimeAsync(3000);
      expect(count(m)).toBe("All 2 installed. You can unplug your AYN Thor.");
      expect(list(m).hidden).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Skip leaves an app out, and the last one skipped ends the list", async () => {
    const m = await finished();
    const skip = (id: string) => m.q<HTMLButtonElement>(`[data-store-app="${id}"] .store-skip`);
    const row = (id: string) => m.q<HTMLElement>(`[data-store-app="${id}"]`);
    expect(skip("chrome").textContent).toBe("Skip Chrome");
    expect(list(m).textContent).toContain("Press Skip on any you don't want.");

    skip("chrome").focus();
    skip("chrome").click();
    expect(row("chrome").dataset.skipped).toBe("true");
    expect(row("chrome").querySelector(".step-word")?.textContent).toBe("Skipped");
    expect(skip("chrome").hidden).toBe(true);
    // It can still be installed after all.
    expect(install(m, "chrome").hidden).toBe(false);
    expect(count(m)).toBe("0 of 2 installed, 1 skipped");
    // The keyboard goes to the next app still to deal with.
    expect(document.activeElement).toBe(install(m, "discord"));
    expect(m.api.openStore).not.toHaveBeenCalled();

    skip("discord").click();
    expect(count(m)).toBe("0 installed, 2 skipped. You can unplug your AYN Thor.");
    expect(list(m).hidden).toBe(false);
  });

  it("an app skipped and then installed counts as installed", async () => {
    const m = await finished();
    vi.useFakeTimers();
    try {
      m.q<HTMLButtonElement>('[data-store-app="chrome"] .store-skip').click();
      m.q<HTMLButtonElement>('[data-store-app="discord"] .store-skip').click();
      // Install on a skipped app takes the skip back and opens its page.
      install(m, "discord").click();
      await vi.advanceTimersByTimeAsync(0);
      expect(m.api.openStore).toHaveBeenCalledWith("THOR1", "discord");
      expect(m.q<HTMLElement>('[data-store-app="discord"]').dataset.skipped).toBe("false");
      expect(count(m)).toBe("0 of 2 installed, 1 skipped");
      m.api.checkStore.mockResolvedValue({ ok: true, installed: ["discord"] });
      await vi.advanceTimersByTimeAsync(3000);
      expect(count(m)).toBe("1 installed, 1 skipped. You can unplug your AYN Thor.");
      // Nothing is waiting, so the device isn't asked again.
      const asked = m.api.checkStore.mock.calls.length;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(m.api.checkStore).toHaveBeenCalledTimes(asked);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a page that wouldn't open, or a device that doesn't answer, says so and keeps the list", async () => {
    const m = await finished();
    vi.useFakeTimers();
    try {
      m.api.openStore.mockResolvedValueOnce({
        ok: false,
        error: { message: "This device has no Play Store.", detail: "unable to resolve Intent" },
      });
      install(m, "chrome").click();
      await vi.advanceTimersByTimeAsync(0);
      expect(m.q(".store-problem").textContent).toContain("no Play Store");

      m.api.checkStore.mockRejectedValueOnce(new Error("gone"));
      install(m, "chrome").click();
      await vi.advanceTimersByTimeAsync(3000);
      expect(m.q(".store-problem").textContent).toContain("still plugged in");
      expect(count(m)).toBe("0 of 2 installed");
      // Plugged back in: it carries on by itself.
      m.api.checkStore.mockResolvedValue({ ok: true, installed: ["chrome"] });
      await vi.advanceTimersByTimeAsync(3000);
      expect(m.q(".store-problem").textContent).toBe("");
      expect(count(m)).toBe("1 of 2 installed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("coming back later with only those left goes straight to the list", async () => {
    const m = await entered({
      plan: {
        ...thorPlan,
        steps: [
          ...steps.filter((s) => s.status === "done"),
          play("chrome", "Chrome"),
          play("discord", "Discord", "done"),
        ],
      },
    });
    expect(m.button("setup").disabled).toBe(true);
    expect(m.why()).toBe("What's left comes from the Play Store. Use the list below.");
    expect(list(m).hidden).toBe(false);
    expect(count(m)).toBe("1 of 2 installed");
    expect(install(m, "discord").hidden).toBe(true);
  });

  it("isn't offered for a device that isn't the picked one", async () => {
    const m = await entered({
      scan: { state: "ok", devices: [phone] },
      plan: { ...phonePlan, steps: [play("chrome", "Chrome")] },
    });
    expect(list(m).hidden).toBe(true);
  });

  it("a dry run opens nothing and says the person installs them", async () => {
    const m = await entered({ plan: withPlay });
    m.button("dry-run").click();
    await flush();
    m.finish(done({ dryRun: true }));
    await flush();
    expect(m.q(".media-complete-next").textContent).toContain(
      "You install 2 apps from the Play Store yourself, at the end.",
    );
    expect(list(m).hidden).toBe(true);
  });
});

describe("UsbSetupFlow: a device with no Google account is asked to sign in first", () => {
  const planWith = (over: Partial<AndroidFacts>): AndroidPlanResult => ({
    ...thorPlan,
    facts: { ...facts("AYN Thor", "AYN"), packages: ["com.android.vending"], ...over },
  });
  const prompt = (m: ReturnType<typeof mount>) =>
    m.flow.root.querySelector<HTMLElement>('[data-prompt="google-account"]');

  it("says what the account is for, and a setup can still be started", async () => {
    const m = await entered({ plan: planWith({ googleAccount: false }) });
    expect(prompt(m)?.textContent).toContain(
      "Your AYN Thor isn't signed in to Google. Sign in to your Google account to use the Play Store and back up your data.",
    );
    expect(m.button("setup").disabled).toBe(false);
    // Still the one primary button on the screen.
    expect(m.flow.root.querySelectorAll(".btn-primary")).toHaveLength(1);
  });

  it("opens the sign-in screen on the device, then reads the device again when asked", async () => {
    let signedIn = false;
    const m = await entered({ plan: () => planWith({ googleAccount: signedIn }) });
    const open = prompt(m)?.querySelector<HTMLButtonElement>(".status-action");
    expect(open?.textContent).toBe("Open sign-in on your AYN Thor");
    open?.click();
    await flush();
    expect(m.api.openAccount).toHaveBeenCalledWith("THOR1");
    expect(prompt(m)?.textContent).toContain("Sign-in is open on your AYN Thor");

    signedIn = true;
    const again = prompt(m)?.querySelector<HTMLButtonElement>(".status-action");
    expect(again?.textContent).toBe("Check again");
    again?.click();
    await flush();
    expect(prompt(m)).toBeNull();
    expect(m.connect()).toContain("AYN Thor connected");
  });

  it("asks again when the device still has no account after Check again", async () => {
    const m = await entered({ plan: planWith({ googleAccount: false }) });
    prompt(m)?.querySelector<HTMLButtonElement>(".status-action")?.click();
    await flush();
    prompt(m)?.querySelector<HTMLButtonElement>(".status-action")?.click();
    await flush();
    expect(prompt(m)?.querySelector(".status-action")?.textContent).toBe(
      "Open sign-in on your AYN Thor",
    );
  });

  it("Skip takes it away for that device, through a Refresh too", async () => {
    const m = await entered({ plan: planWith({ googleAccount: false }) });
    const skip = m.button("skip-account");
    expect(skip.textContent).toBe("Skip signing in to Google");
    skip.click();
    expect(prompt(m)).toBeNull();
    m.button("refresh").click();
    await flush();
    expect(prompt(m)).toBeNull();
    expect(m.api.openAccount).not.toHaveBeenCalled();
  });

  it("says when the sign-in screen wouldn't open, and keeps the way past", async () => {
    const m = await entered({ plan: planWith({ googleAccount: false }) });
    m.api.openAccount.mockResolvedValueOnce({
      ok: false,
      error: { message: "Couldn't open the sign-in screen on the device." },
    });
    prompt(m)?.querySelector<HTMLButtonElement>(".status-action")?.click();
    await flush();
    expect(prompt(m)?.textContent).toContain("Couldn't open the sign-in screen");
    expect(prompt(m)?.querySelector(".status-action")?.textContent).toBe(
      "Open sign-in on your AYN Thor",
    );
    expect(m.button("skip-account")).not.toBeNull();
  });

  it("stays quiet for a device that is signed in, didn't say, or has no Play Store", async () => {
    for (const plan of [
      planWith({ googleAccount: true }),
      planWith({}),
      planWith({ googleAccount: false, packages: [] }),
    ]) {
      const m = await entered({ plan });
      expect(prompt(m)).toBeNull();
      document.body.replaceChildren();
    }
  });

  it("stays quiet for a device bootible will only preview", async () => {
    const m = await entered({
      scan: { state: "ok", devices: [phone] },
      plan: {
        ...phonePlan,
        facts: {
          ...facts("Pixel 8", "Google", "PIX8"),
          packages: ["com.android.vending"],
          googleAccount: false,
        },
      },
    });
    expect(prompt(m)).toBeNull();
  });
});

describe("a token for Obtainium's own settings", () => {
  const tokened = (obtainium: Partial<AndroidConfig["obtainium"]>) => ({
    current: {
      config: {
        ...config(),
        apps: ["obtainium", "retroarch"],
        obtainium: { seed: true, links: [], ...obtainium },
      },
    },
  });
  const section = (m: Awaited<ReturnType<typeof entered>>) => m.q<HTMLElement>(".obtainium-tokens");

  it("is not offered when no token is set", async () => {
    const m = await entered(tokened({}));
    expect(section(m).hidden).toBe(true);
  });

  it("is typed into the open box on the device when its button is pressed", async () => {
    const m = await entered(tokened({ githubToken: "ghp_exampletoken" }));
    expect(section(m).hidden).toBe(false);
    expect(section(m).textContent).toContain(
      'open Obtainium on your AYN Thor, then Settings, then Source-specific, and tap "GitHub access token"',
    );
    expect(section(m).textContent).not.toContain("ghp_exampletoken");
    expect(section(m).querySelector("[data-action=type-gitlabToken]")).toBeNull();
    const type = m.button("type-githubToken");
    expect(type.textContent).toBe("Type my GitHub token");
    type.click();
    await flush();
    expect(m.api.typeText).toHaveBeenCalledWith("THOR1", "ghp_exampletoken");
    expect(section(m).querySelector("[role=status]")?.textContent).toBe(
      "Typed. Check the box on your AYN Thor and save it there.",
    );
  });

  it("has a button for each token, and says when typing failed", async () => {
    const m = await entered(tokened({ githubToken: "ghp_one", gitlabToken: "glpat-two" }));
    m.api.typeText.mockResolvedValueOnce({
      ok: false,
      error: { message: "Couldn't type on the device." },
    });
    m.button("type-gitlabToken").click();
    await flush();
    expect(m.api.typeText).toHaveBeenCalledWith("THOR1", "glpat-two");
    expect(section(m).querySelector("[role=status]")?.textContent).toBe(
      "Couldn't type on the device.",
    );
  });

  it("remembers a token it typed on this device, and stops asking for it", async () => {
    const m = await entered(tokened({ githubToken: "ghp_exampletoken" }));
    const type = m.button("type-githubToken");
    type.focus();
    type.click();
    await flush();
    const again = m.button("type-githubToken");
    expect(again.textContent).toBe("Type my GitHub token again");
    expect(document.activeElement).toBe(again);
    expect(section(m).querySelector("[data-action=have-githubToken]")).toBeNull();
    expect(section(m).querySelector(".store-note")?.textContent).toBe(
      "Done on this AYN Thor: your GitHub token. bootible can't read Obtainium's settings to check, so it goes by what was done here. To type one again, tap its box in Obtainium's settings first, then press its button.",
    );
    expect(section(m).querySelector("[role=status]")?.textContent).toBe(
      "Typed. Check the box on your AYN Thor and save it there.",
    );
    // Nothing of the token is kept, only that it was done.
    expect(JSON.stringify({ ...localStorage })).not.toContain("exampletoken");

    // The next time this device is set up, it is still done.
    document.body.replaceChildren();
    const later = await entered(tokened({ githubToken: "ghp_exampletoken" }));
    expect(later.button("type-githubToken").textContent).toBe("Type my GitHub token again");
  });

  it("takes the person's word that a token is already there, without typing", async () => {
    const m = await entered(tokened({ githubToken: "ghp_one", gitlabToken: "glpat-two" }));
    const have = m.button("have-gitlabToken");
    expect(have.textContent).toBe("My GitLab token is already there");
    have.focus();
    have.click();
    expect(m.api.typeText).not.toHaveBeenCalled();
    expect(section(m).querySelector("[data-action=have-gitlabToken]")).toBeNull();
    expect(m.button("type-gitlabToken").textContent).toBe("Type my GitLab token again");
    expect(document.activeElement).toBe(m.button("type-gitlabToken"));
    // The other one is still to do, so how to do it is still said.
    expect(m.button("type-githubToken").textContent).toBe("Type my GitHub token");
    expect(m.button("have-githubToken").textContent).toBe("My GitHub token is already there");
    expect(section(m).textContent).toContain("then Settings, then Source-specific");
  });

  it("is not offered with no device connected", async () => {
    const m = await entered({
      ...tokened({ githubToken: "ghp_exampletoken" }),
      scan: { state: "ok", devices: [] },
    });
    expect(section(m).hidden).toBe(true);
  });
});
