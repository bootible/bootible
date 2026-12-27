import type { AndroidConfig, DeviceEntry, SetupStepEvent } from "@bootible/core";
import { ANDROID_PROBES, DEFAULT_ANDROID_CONFIG } from "@bootible/core";
import { describe, expect, it } from "vitest";
import {
  type AdbResult,
  applyAndroid,
  type ExecutorDeps,
  openGoogleSignIn,
  openStorePage,
  planFor,
  type ReceiptEntry,
  storeAppsInstalled,
  typeOnDevice,
  undoAndroid,
} from "./android-executor";

const thor: DeviceEntry = {
  id: "ayn-thor",
  name: "AYN Thor",
  provisioning_models: ["android-host"],
  os: "android",
  adb_detect: { models: ["AYN Thor"], vendor: "ayn" },
};

interface FakeDevice {
  model: string;
  packages: string[];
  settings: Record<string, string>;
  /** API level and release; Android 13 when unset. */
  sdk?: number;
  release?: string;
  abis?: string[];
  /** What `adb install` prints; Success when unset. */
  installReply?: string;
  /** What the Azahar settings probe prints; nothing found when unset. */
  azahar?: string;
  /** What the Cocoon probe prints; no themes folder when unset. */
  cocoon?: string;
  /** What the backgrounds folder probe prints; nothing there when unset. */
  wallpapers?: string;
  /** What the Obtainium mark probe prints; no mark when unset. */
  obtainium?: string;
  /** What the ES-DE probe prints; no folder and no EmuDeck builds when unset. */
  esde?: string;
  /** `adb push` fails. */
  pushFails?: boolean;
}

/** A pretend device behind adb: answers the probes, records every command. */
function fakeDeps(device: FakeDevice, over: Partial<ExecutorDeps> = {}) {
  const ran: string[] = [];
  const installs: string[][] = [];
  const events: SetupStepEvent[] = [];
  const receipts = new Map<string, ReceiptEntry[]>();
  const ok = (stdout = ""): AdbResult => ({ code: 0, stdout, stderr: "" });
  const deps: ExecutorDeps = {
    adb: async (args) => {
      const [, , verb, cmd = ""] = args;
      if (verb === "push") {
        ran.push(`push ${args[3]} ${args[4]}`);
        return device.pushFails
          ? { code: 1, stdout: "", stderr: "adb: error: failed to copy" }
          : ok();
      }
      if (verb === "install") {
        ran.push(`install ${args.at(-1)}`);
        installs.push(args);
        return ok(device.installReply ?? "Performing Streamed Install\nSuccess\n");
      }
      if (cmd === "getprop") {
        return ok(
          `[ro.product.model]: [${device.model}]\n[ro.build.version.sdk]: [${device.sdk ?? 33}]\n[ro.build.version.release]: [${device.release ?? "13"}]\n[ro.product.cpu.abilist]: [${(device.abis ?? ["arm64-v8a"]).join(",")}]\n[ro.serialno]: [THOR1]\n`,
        );
      }
      if (cmd === "pm list packages")
        return ok(device.packages.map((p) => `package:${p}`).join("\n"));
      if (cmd === "wm size") return ok("Physical size: 1080x1920");
      if (cmd === ANDROID_PROBES.azahar) return ok(device.azahar ?? "");
      if (cmd === ANDROID_PROBES.cocoon) return ok(device.cocoon ?? "");
      if (cmd === ANDROID_PROBES.wallpapers) return ok(device.wallpapers ?? "");
      if (cmd === ANDROID_PROBES.obtainium) return ok(device.obtainium ?? "");
      if (cmd === ANDROID_PROBES.esde) return ok(device.esde ?? "");
      if (cmd === ANDROID_PROBES.googleAccount) return ok("");
      const get = cmd.match(/^settings get (\w+) (\S+)$/);
      if (get) return ok(device.settings[`${get[1]}/${get[2]}`] ?? "null");
      ran.push(cmd);
      return ok();
    },
    registry: () => [thor],
    resolveApk: async (pkg) => `https://example.test/${pkg}.apk`,
    stampFile: (path) => (path.includes("gone") ? null : `stamp${path.length}`),
    download: async (_url, pkg) => `C:\\cache\\${pkg}.apk`,
    readReceipt: (id) => [...(receipts.get(id) ?? [])],
    writeReceipt: (id, entries) => receipts.set(id, entries),
    emit: (e) => events.push(e),
    ...over,
  };
  return { deps, ran, installs, events, receipts };
}

const thorDevice = (): FakeDevice => ({
  model: "AYN Thor",
  packages: ["com.odin.settings"],
  settings: {},
});

function config(over: Partial<AndroidConfig> = {}): AndroidConfig {
  return {
    ...structuredClone(DEFAULT_ANDROID_CONFIG),
    apps: [],
    dualScreenPresets: false,
    autoRotate: "unchanged",
    obtainium: { seed: false, links: [] },
    ...over,
  };
}

describe("planFor", () => {
  it("identifies the Thor and looks up each download", async () => {
    const { deps } = fakeDeps(thorDevice());
    const plan = await planFor(deps, "R5CT", config({ apps: ["obtainium"] }));
    expect(plan.device).toEqual({ id: "ayn-thor", name: "AYN Thor" });
    expect(plan.steps[0]?.url).toBe("https://example.test/dev.imranr.obtainium.apk");
  });

  it("previews with no device and reports a download it can't find", async () => {
    const { deps } = fakeDeps(thorDevice(), {
      resolveApk: async () => {
        throw new Error("GitHub said no");
      },
    });
    const plan = await planFor(deps, null, config({ apps: ["obtainium"] }));
    expect(plan.facts).toBeNull();
    expect(plan.steps[0]?.sourceError).toBe("GitHub said no");
  });
});

describe("applyAndroid", () => {
  it("installs, changes settings and records how to undo them", async () => {
    const { deps, ran, receipts } = fakeDeps(thorDevice());
    const result = await applyAndroid(deps, {
      serial: "R5CT",
      dryRun: false,
      config: config({ apps: ["obtainium", "droiddeck"] }),
    });
    expect(result).toMatchObject({
      ok: 3,
      failed: 0,
      changed: ["Turn off the child-process limit"],
    });
    expect(ran).toContain("settings put global settings_enable_monitor_phantom_procs false");
    expect(ran).toContain("install C:\\cache\\dev.imranr.obtainium.apk");
    expect(receipts.get("THOR1")?.[0]?.undo).toContain(
      "settings delete global settings_enable_monitor_phantom_procs",
    );
  });

  it("sets Azahar's layout in the settings file it finds, and records the way back", async () => {
    const ini = "/sdcard/Azahar/config/config.ini";
    const { deps, ran, receipts } = fakeDeps({
      ...thorDevice(),
      azahar: `${ini}:layout_option = 2\n${ini}:secondary_display_layout = 4\n`,
    });
    const result = await applyAndroid(deps, {
      serial: "R5CT",
      dryRun: false,
      config: config({ apps: ["azahar"], dualScreenPresets: true }),
    });
    expect(result.changed).toEqual(["Use both screens in Azahar"]);
    expect(ran).toContain(`sed -i 's/^layout_option *=.*/layout_option = 1/' '${ini}'`);
    expect(receipts.get("THOR1")?.[0]?.undo).toEqual([
      "am force-stop org.azahar_emu.azahar",
      `sed -i 's/^layout_option *=.*/layout_option = 2/' '${ini}'`,
    ]);
  });

  it("changes nothing on a dry run", async () => {
    const { deps, ran, events } = fakeDeps(thorDevice());
    const result = await applyAndroid(deps, {
      serial: "R5CT",
      dryRun: true,
      config: config({ apps: ["obtainium"], liftChildProcessLimit: true }),
    });
    expect(ran).toEqual([]);
    expect(result.dryRun).toBe(true);
    expect(events.every((e) => e.status === "would-run" || e.status === "skipped")).toBe(true);
  });

  it("refuses to change a device it doesn't recognise, but previews it", async () => {
    const pixel = { model: "Pixel 7", packages: [], settings: {} };
    const real = fakeDeps(pixel);
    const blocked = await applyAndroid(real.deps, {
      serial: "P7",
      dryRun: false,
      config: config({ apps: ["obtainium"] }),
    });
    expect(blocked.blocked).toMatch(/won't change it/);
    expect(real.ran).toEqual([]);
    const preview = await applyAndroid(fakeDeps(pixel).deps, {
      serial: "P7",
      dryRun: true,
      config: config({ apps: ["obtainium"] }),
    });
    expect(preview.blocked).toBeUndefined();
  });

  it("carries on past a failed step and reports it", async () => {
    const { deps, events } = fakeDeps(thorDevice(), {
      download: async () => {
        throw new Error("connection reset");
      },
    });
    const result = await applyAndroid(deps, {
      serial: "R5CT",
      dryRun: false,
      config: config({
        apps: ["obtainium"],
        ayn: { performance: "unchanged", fan: "unchanged", controllerStyle: "xbox" },
      }),
    });
    expect(result).toMatchObject({ ok: 1, failed: 1 });
    expect(events.find((e) => e.status === "failed")?.detail).toBe("connection reset");
  });

  it("treats a settings error printed with exit 0 as a failure", async () => {
    const base = fakeDeps(thorDevice());
    const { deps } = fakeDeps(thorDevice(), {
      adb: async (args) =>
        args[3]?.startsWith("device_config")
          ? { code: 0, stdout: "Security exception: not allowed", stderr: "" }
          : base.deps.adb(args),
    });
    const result = await applyAndroid(deps, {
      serial: "R5CT",
      dryRun: false,
      config: config({ liftChildProcessLimit: true }),
    });
    expect(result.failed).toBe(1);
    expect(result.changed).toEqual([]);
  });

  it("stops before the next step when cancelled, keeping what already ran", async () => {
    let stop = false;
    const { deps, events, receipts } = fakeDeps(thorDevice(), { cancelled: () => stop });
    const emit = deps.emit;
    // Ask to stop as soon as the first step has finished.
    deps.emit = (e) => {
      emit(e);
      if (e.status === "ok") stop = true;
    };
    const result = await applyAndroid(deps, {
      serial: "R5CT",
      dryRun: false,
      config: config({ apps: ["obtainium", "droiddeck"] }),
    });
    expect(result).toMatchObject({ ok: 1, failed: 0, skipped: 2, cancelled: true });
    expect(events.filter((e) => e.status === "skipped").map((e) => e.detail)).toEqual([
      "Cancelled before this step ran",
      "Cancelled before this step ran",
    ]);
    // The receipt is still written, so anything that did change can be undone.
    expect(receipts.has("THOR1")).toBe(true);
  });

  it("reports a step cut short by the cancel as cancelled, not as a device fault", async () => {
    let stop = false;
    const base = fakeDeps(thorDevice(), { cancelled: () => stop });
    const adb = base.deps.adb;
    base.deps.adb = async (args) => {
      if (args[2] === "install") {
        stop = true; // the cancel kills the running adb
        return { code: 1, stdout: "", stderr: "killed" };
      }
      return adb(args);
    };
    const result = await applyAndroid(base.deps, {
      serial: "R5CT",
      dryRun: false,
      config: config({ apps: ["obtainium"], liftChildProcessLimit: false }),
    });
    expect(result.cancelled).toBe(true);
    expect(base.events.find((e) => e.status === "failed")?.detail).toBe(
      "Cancelled part-way through this step",
    );
  });
});

describe("undoAndroid", () => {
  it("undoes the latest change first, and keeps what failed in its order", async () => {
    const entry = (id: string) => ({ id, label: id, undo: [`settings delete global ${id}`] });
    const { deps, ran, receipts } = fakeDeps(thorDevice());
    receipts.set("THOR1", ["a", "b", "c"].map(entry));
    await undoAndroid(deps, "R5CT");
    expect(ran.filter((c) => c.startsWith("settings delete"))).toEqual([
      "settings delete global c",
      "settings delete global b",
      "settings delete global a",
    ]);

    receipts.set("THOR1", ["a", "b", "c"].map(entry));
    const { adb } = deps;
    deps.adb = async (args) =>
      /delete global [ab]$/.test(args.at(-1) ?? "")
        ? { code: 1, stdout: "", stderr: "device offline" }
        : adb(args);
    const result = await undoAndroid(deps, "R5CT");
    expect(result).toMatchObject({ ok: 1, failed: 2, changed: ["a", "b"] });
    expect(receipts.get("THOR1")?.map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("runs the recorded undo commands and clears them", async () => {
    const { deps, ran, receipts } = fakeDeps(thorDevice());
    receipts.set("THOR1", [{ id: "x", label: "Something", undo: ["settings delete global foo"] }]);
    const result = await undoAndroid(deps, "R5CT");
    expect(ran).toEqual(["settings delete global foo"]);
    expect(result).toMatchObject({ ok: 1, changed: [] });
    expect(receipts.get("THOR1")).toEqual([]);
  });
});

describe("bring-your-own APKs", () => {
  it("installs the chosen file without looking up or downloading anything", async () => {
    const looked: string[] = [];
    const { deps, ran } = fakeDeps(thorDevice(), {
      resolveApk: async (pkg) => {
        looked.push(pkg);
        return `https://example.test/${pkg}.apk`;
      },
      download: async () => {
        throw new Error("should not download");
      },
    });
    const result = await applyAndroid(deps, {
      serial: "R5CT",
      dryRun: false,
      config: config({ apps: ["jump"], apkFiles: { jump: "D:/apks/Jump-1.9.1.apk" } }),
    });
    expect(result.failed).toBe(0);
    expect(ran).toContain("install D:/apks/Jump-1.9.1.apk");
    expect(looked).toEqual([]);
  });
});

describe("apps the device can't run", () => {
  const phone: DeviceEntry = {
    id: "test-phone",
    name: "Test phone",
    provisioning_models: ["android-host"],
    os: "android",
    adb_detect: { models: ["HUAWEI LUA-L02"] },
  };
  const oldPhone = (installReply: string): FakeDevice => ({
    model: "HUAWEI LUA-L02",
    packages: [],
    settings: {},
    sdk: 22,
    release: "5.1",
    abis: ["armeabi-v7a", "armeabi"],
    installReply,
  });
  const run = (device: FakeDevice) => {
    const fake = fakeDeps(device, { registry: () => [thor, phone] });
    return applyAndroid(fake.deps, {
      serial: "LUA",
      dryRun: false,
      config: config({ apps: ["obtainium"] }),
    }).then((result) => ({ ...fake, result }));
  };

  it("skips an app with no build for a 32-bit processor, saying why", async () => {
    const { result, events } = await run(
      oldPhone(
        "Failure [INSTALL_FAILED_NO_MATCHING_ABIS: Failed to extract native libraries, res=-113]",
      ),
    );
    expect(result).toMatchObject({ ok: 0, failed: 0, skipped: 1 });
    expect(events.find((e) => e.status === "skipped")?.detail).toBe(
      "This app has no build for this device's 32-bit processor",
    );
  });

  it("skips an app that needs a newer Android, saying which one the device has", async () => {
    const { result, events } = await run(oldPhone("Failure [INSTALL_FAILED_OLDER_SDK]"));
    expect(result).toMatchObject({ ok: 0, failed: 0, skipped: 1 });
    expect(events.find((e) => e.status === "skipped")?.detail).toBe(
      "This app needs a newer Android than this device's Android 5.1",
    );
  });

  it("looks up the download for the device's own processor types", async () => {
    const asked: string[][] = [];
    const fake = fakeDeps(oldPhone("Success"), {
      registry: () => [thor, phone],
      resolveApk: async (pkg, _source, abis) => {
        asked.push(abis);
        return `https://example.test/${pkg}.apk`;
      },
    });
    await planFor(fake.deps, "LUA", config({ apps: ["obtainium"] }));
    expect(asked).toEqual([["armeabi-v7a", "armeabi"]]);
  });

  it("still fails an install the device refuses for any other reason", async () => {
    const { result } = await run(oldPhone("Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]"));
    expect(result).toMatchObject({ ok: 0, failed: 1, skipped: 0 });
  });

  it("only asks to grant permissions on Android 6 and later, which have them", async () => {
    const old = await run(oldPhone("Success"));
    expect(old.result.ok).toBe(1);
    expect(old.installs[0]).not.toContain("-g");
    const modern = fakeDeps(thorDevice());
    await applyAndroid(modern.deps, {
      serial: "R5CT",
      dryRun: false,
      config: config({ apps: ["obtainium"] }),
    });
    expect(modern.installs[0]).toContain("-g");
  });
});

describe("apps only the Play Store has", () => {
  it("a run leaves them alone: no page opens by itself, and they aren't counted", async () => {
    const { deps, ran, events } = fakeDeps(thorDevice());
    const result = await applyAndroid(deps, {
      serial: "R5CT",
      dryRun: false,
      config: config({ apps: ["obtainium", "chrome", "discord"] }),
    });
    expect(result).toMatchObject({ ok: 1, failed: 0, skipped: 0 });
    expect(ran.filter((cmd) => cmd.startsWith("am start"))).toEqual([]);
    expect(events.map((e) => e.id)).not.toContain("app:chrome");
  });

  it("opens the one page asked for", async () => {
    const { deps, ran } = fakeDeps(thorDevice());
    expect(await openStorePage(deps, "R5CT", "chrome")).toEqual({ ok: true });
    expect(ran).toEqual([
      "am start -a android.intent.action.VIEW -d 'market://details?id=com.android.chrome' -p com.android.vending",
    ]);
  });

  it("opens the Google sign-in screen on the device, and says when it wouldn't", async () => {
    const { deps, ran } = fakeDeps(thorDevice());
    expect(await openGoogleSignIn(deps, "R5CT")).toEqual({ ok: true });
    expect(ran).toEqual([
      "am start -a android.settings.ADD_ACCOUNT_SETTINGS --esa account_types com.google",
    ]);
    const answer = (over: Partial<AdbResult>) =>
      openGoogleSignIn({ adb: async () => ({ code: 0, stdout: "", stderr: "", ...over }) }, "R5CT");
    const none = await answer({
      stdout: "Error: Activity not started, unable to resolve Intent { act=ADD_ACCOUNT }",
    });
    expect(none.error?.message).toContain("Settings, then Accounts");
    const gone = await answer({ code: 1, stderr: "error: device 'R5CT' not found" });
    expect(gone.error?.detail).toContain("not found");
  });

  it("opens the page of one of the person's own Play Store apps, by its package", async () => {
    const { deps, ran } = fakeDeps(thorDevice());
    expect(await openStorePage(deps, "R5CT", "store:com.chucklefish.stardewvalley")).toEqual({
      ok: true,
    });
    expect(ran).toEqual([
      "am start -a android.intent.action.VIEW -d 'market://details?id=com.chucklefish.stardewvalley' -p com.android.vending",
    ]);
  });

  it("opens nothing for an app that doesn't come from the Play Store", async () => {
    const { deps, ran } = fakeDeps(thorDevice());
    expect((await openStorePage(deps, "R5CT", "obtainium")).ok).toBe(false);
    expect((await openStorePage(deps, "R5CT", "x'; reboot")).ok).toBe(false);
    expect((await openStorePage(deps, "R5CT", "store:x'; reboot")).ok).toBe(false);
    expect(ran).toEqual([]);
  });

  it("says when there is no Play Store, and when the page wouldn't open", async () => {
    const answer = (over: Partial<AdbResult>) =>
      openStorePage(
        { adb: async () => ({ code: 0, stdout: "", stderr: "", ...over }) },
        "R5CT",
        "chrome",
      );
    const none = await answer({
      stdout: "Error: Activity not started, unable to resolve Intent { act=VIEW }",
    });
    expect(none.error?.message).toContain("no Play Store");
    const gone = await answer({ code: 1, stderr: "error: device 'R5CT' not found" });
    expect(gone.error?.message).toContain("still plugged in");
    expect(gone.error?.detail).toContain("not found");
  });

  it("reads which of them are on the device, and never calls no answer an empty list", async () => {
    const { deps } = fakeDeps({
      ...thorDevice(),
      packages: ["com.android.chrome", "dev.imranr.obtainium"],
    });
    expect(await storeAppsInstalled(deps, "R5CT")).toEqual({ ok: true, installed: ["chrome"] });
    // The person's own apps are asked after by package, and answered by their id.
    expect(
      await storeAppsInstalled(deps, "R5CT", ["dev.imranr.obtainium", "com.not.there"]),
    ).toEqual({ ok: true, installed: ["chrome", "store:dev.imranr.obtainium"] });
    const silent = await storeAppsInstalled(
      { adb: async () => ({ code: 1, stdout: "", stderr: "error: no devices" }) },
      "R5CT",
    );
    expect(silent).toMatchObject({ ok: false, error: { detail: "error: no devices" } });
  });
});

describe("applyAndroid: Cocoon backgrounds", () => {
  const TOP = "C:\\pics\\top.png";
  const DIR = "/sdcard/Cocoon/themes/bootible-b0071b1e";
  const MARKER = `top=stamp${TOP.length} bottom=-`;
  const withCocoon = (over: Partial<FakeDevice> = {}): FakeDevice => ({
    ...thorDevice(),
    packages: [...thorDevice().packages, "rip.moth.cocoonshell"],
    cocoon: "/sdcard/Cocoon/themes\n",
    // Pictures/wallpapers already holds the picture, so only Cocoon's step runs.
    wallpapers: `${MARKER}\ntop.png\n`,
    ...over,
  });
  const run = async (device: FakeDevice, top = TOP, dryRun = false) => {
    const fake = fakeDeps(device);
    const result = await applyAndroid(fake.deps, {
      serial: "R5CT",
      dryRun,
      config: config({ cocoonBackgrounds: { top, bottom: "" } }),
    });
    return { ...fake, result };
  };

  it("copies the picture, writes the theme, stops Cocoon, and records nothing to undo", async () => {
    const { ran, result, events, receipts } = await run(withCocoon());
    expect(result).toMatchObject({ ok: 1, failed: 0, changed: [] });
    expect(ran[0]).toBe(`push ${TOP} ${DIR}/wallpapers/main.png`);
    expect(ran.slice(1).map((c) => c.split(" ")[0])).toEqual([
      "rm",
      "printf",
      "printf",
      "am",
      "am",
    ]);
    expect(ran).toContain(`printf '%s' '${MARKER}' > '${DIR}/.bootible'`);
    expect(events.at(-1)).toMatchObject({
      status: "ok",
      detail: "Pick the bootible theme in Cocoon's theme picker to use them",
    });
    expect(receipts.get("THOR1") ?? []).toEqual([]);
  });

  it("does nothing when the theme already holds this picture", async () => {
    const { ran, result } = await run(withCocoon({ cocoon: `/sdcard/Cocoon/themes\n${MARKER}\n` }));
    expect(ran).toEqual([]);
    // The copy to Pictures/wallpapers and the theme: both already there.
    expect(result).toMatchObject({ ok: 0, skipped: 2 });
  });

  it("puts the picture in Pictures/wallpapers too, and tells Android's picture index", async () => {
    const { ran, result } = await run(withCocoon({ wallpapers: "" }));
    expect(result).toMatchObject({ ok: 2, failed: 0, changed: [] });
    expect(ran[0]).toBe(`push ${TOP} /sdcard/Pictures/wallpapers/top.png`);
    expect(ran).toContain(`printf '%s' '${MARKER}' > '/sdcard/.bootible/wallpapers'`);
    expect(ran).toContain(
      "am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d 'file:///sdcard/Pictures/wallpapers/top.png'",
    );
    // With no Cocoon on the device, that copy is all there is.
    const bare = await run({ ...thorDevice(), wallpapers: "" });
    expect(bare.result).toMatchObject({ ok: 1, failed: 0 });
    expect(bare.ran.some((c) => c.includes("/sdcard/Cocoon/"))).toBe(false);
  });

  it("fails the step, and writes no theme, when the copy fails", async () => {
    const { ran, result, events } = await run(withCocoon({ pushFails: true }));
    expect(result).toMatchObject({ ok: 0, failed: 1 });
    expect(ran).toHaveLength(1);
    expect(events.at(-1)?.detail).toContain("failed to copy");
  });

  it("skips a picture that is not on this computer", async () => {
    const { ran, result, events } = await run(withCocoon(), "C:\\gone\\top.png");
    expect(ran).toEqual([]);
    expect(result).toMatchObject({ skipped: 1, failed: 0 });
    expect(events.at(-1)?.detail).toBe(
      "top.png is not on this computer. Choose it again on the Save step.",
    );
  });

  it("lists the copy on a dry run and changes nothing", async () => {
    const { ran, events } = await run(withCocoon(), TOP, true);
    expect(ran).toEqual([]);
    expect(events.at(-1)).toMatchObject({ status: "would-run" });
    expect(events.at(-1)?.detail).toContain(`${TOP} → ${DIR}/wallpapers/main.png`);
  });
});

describe("applyAndroid: Obtainium's list", () => {
  const withObtainium = (over: Partial<FakeDevice> = {}): FakeDevice => ({
    ...thorDevice(),
    packages: [...thorDevice().packages, "dev.imranr.obtainium", "me.magnum.melondualds"],
    ...over,
  });
  const run = async (device: FakeDevice, dryRun = false) => {
    const fake = fakeDeps(device);
    const result = await applyAndroid(fake.deps, {
      serial: "R5CT",
      dryRun,
      config: config({
        apps: ["obtainium", "watermelonds"],
        obtainium: { seed: true, links: ["https://gitlab.com/group/two"] },
      }),
    });
    return { ...fake, result };
  };

  it("opens the list in Obtainium, marks it, and records nothing to undo", async () => {
    const { ran, result, receipts } = await run(withObtainium());
    expect(result).toMatchObject({ ok: 1, failed: 0, changed: [] });
    expect(ran.map((c) => c.split(" ")[0])).toEqual(["am", "mkdir", "printf"]);
    expect(ran[0]).toContain("obtainium://apps/");
    expect(decodeURIComponent(ran[0] ?? "")).toContain("https://gitlab.com/group/two");
    expect(receipts.get("THOR1") ?? []).toEqual([]);
  });

  it("sends nothing when the device already has this list's mark", async () => {
    const first = await run(withObtainium());
    const mark = first.ran[2]?.split("'")[3] ?? "";
    const { ran, result } = await run(withObtainium({ obtainium: `${mark}\n` }));
    expect(ran).toEqual([]);
    expect(result).toMatchObject({ ok: 0, failed: 0 });
  });

  it("changes nothing on a dry run", async () => {
    const { ran } = await run(withObtainium(), true);
    expect(ran).toEqual([]);
  });
});

describe("applyAndroid: ES-DE and EmuDeck's builds", () => {
  const RETROARCH = "emudeck.retroarch/com.retroarch.browser.retroactivity.RetroActivityFuture";
  const withBoth = (esde: string): FakeDevice => ({
    ...thorDevice(),
    packages: [...thorDevice().packages, "com.emudeck.emudeck", "org.es_de.frontend"],
    esde,
  });
  const run = async (device: FakeDevice, dryRun = false) => {
    const fake = fakeDeps(device);
    const result = await applyAndroid(fake.deps, {
      serial: "R5CT",
      dryRun,
      config: config({ apps: [] }),
    });
    return { ...fake, result };
  };

  it("writes ES-DE a rules file naming the EmuDeck build the device has", async () => {
    const { ran, result, receipts } = await run(withBoth(`dir=/sdcard/ES-DE\n${RETROARCH}\n`));
    expect(result).toMatchObject({ ok: 1, failed: 0, changed: [] });
    expect(ran.map((c) => c.split(" ")[0])).toEqual(["mkdir", "printf", "am"]);
    expect(ran[1]).toContain(`<entry>${RETROARCH}</entry>`);
    expect(ran[1]).toContain("> '/sdcard/ES-DE/custom_systems/es_find_rules.xml'");
    expect(ran[2]).toBe("am force-stop org.es_de.frontend");
    expect(receipts.get("THOR1") ?? []).toEqual([]);
  });

  it("writes nothing until EmuDeck has installed a build, and does not fail", async () => {
    const { ran, result } = await run(withBoth("dir=/sdcard/ES-DE\nNo activity found\n"));
    expect(ran).toEqual([]);
    expect(result).toMatchObject({ ok: 0, failed: 0 });
  });

  it("changes nothing on a dry run", async () => {
    const { ran } = await run(withBoth(`dir=/sdcard/ES-DE\n${RETROARCH}\n`), true);
    expect(ran).toEqual([]);
  });
});

describe("a token for Obtainium", () => {
  const TOKEN = "ghp_exampletoken";
  const tokened = () =>
    config({
      apps: ["obtainium", "watermelonds"],
      obtainium: { seed: true, links: [], githubToken: TOKEN },
    });
  const withObtainium = (): FakeDevice => ({
    ...thorDevice(),
    packages: ["com.odin.settings", "dev.imranr.obtainium"],
  });

  it("goes to the device in the list, and is not in the plan shown", async () => {
    const { deps, ran } = fakeDeps(withObtainium());
    const plan = await planFor(deps, "R5CT", tokened());
    const step = plan.steps.find((s) => s.id === "obtainium-apps");
    expect(step?.status).toBe("todo");
    expect(JSON.stringify(plan)).not.toContain(TOKEN);
    expect(step?.commands?.[0]).toContain("(hidden)");

    await applyAndroid(deps, { serial: "R5CT", dryRun: false, config: tokened() });
    expect(ran.find((cmd) => cmd.startsWith("am start"))).toContain(TOKEN);
  });

  it("is not in what a preview run says it would do", async () => {
    const { deps, events } = fakeDeps(withObtainium());
    await applyAndroid(deps, { serial: "R5CT", dryRun: true, config: tokened() });
    const said = events.find((e) => e.id === "obtainium-apps");
    expect(said?.status).toBe("would-run");
    expect(said?.detail).toContain("(hidden)");
    expect(JSON.stringify(events)).not.toContain(TOKEN);
  });

  it("is not in what a failed hand-over reports, though Android repeats the link", async () => {
    const { deps, events } = fakeDeps(withObtainium());
    const adb = deps.adb;
    deps.adb = async (args) =>
      String(args[3]).startsWith("am start")
        ? { code: 1, stdout: "", stderr: `Error: Activity not started ${args[3]}` }
        : adb(args);
    const result = await applyAndroid(deps, { serial: "R5CT", dryRun: false, config: tokened() });
    const said = events.find((e) => e.id === "obtainium-apps" && e.status === "failed");
    expect(result.failed).toBe(1);
    expect(said?.detail).toContain("Activity not started");
    expect(JSON.stringify(events)).not.toContain(TOKEN);
  });
});

describe("typeOnDevice", () => {
  it("types a token into the box that is open on the device", async () => {
    const { deps, ran } = fakeDeps(thorDevice());
    expect(await typeOnDevice(deps, "R5CT", "github_pat_11AB-cd.EF")).toEqual({ ok: true });
    expect(ran).toEqual(["input text 'github_pat_11AB-cd.EF'"]);
  });

  it("types nothing a shell or the keyboard would read as something else", async () => {
    const { deps, ran } = fakeDeps(thorDevice());
    for (const text of ["two words", "it's", "a%sb", "$(reboot)", "a;b", ""]) {
      const typed = await typeOnDevice(deps, "R5CT", text);
      expect(typed.ok).toBe(false);
      expect(typed.error?.message).toContain("Type this one on the device");
    }
    expect(ran).toEqual([]);
  });

  it("says it failed without the token or the command", async () => {
    const { deps } = fakeDeps(thorDevice());
    deps.adb = async (args) => ({
      code: 1,
      stdout: "",
      stderr: `Command failed: ${args.join(" ")}`,
    });
    const typed = await typeOnDevice(deps, "R5CT", "ghp_exampletoken");
    expect(typed.ok).toBe(false);
    expect(JSON.stringify(typed)).not.toContain("ghp_exampletoken");
  });
});
