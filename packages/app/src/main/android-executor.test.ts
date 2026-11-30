import type { AndroidConfig, AndroidStepEvent, DeviceEntry } from "@bootible/core";
import { DEFAULT_ANDROID_CONFIG } from "@bootible/core";
import { describe, expect, it } from "vitest";
import {
  type AdbResult,
  applyAndroid,
  type ExecutorDeps,
  planFor,
  type ReceiptEntry,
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
}

/** A pretend device behind adb: answers the probes, records every command. */
function fakeDeps(device: FakeDevice, over: Partial<ExecutorDeps> = {}) {
  const ran: string[] = [];
  const events: AndroidStepEvent[] = [];
  const receipts = new Map<string, ReceiptEntry[]>();
  const ok = (stdout = ""): AdbResult => ({ code: 0, stdout, stderr: "" });
  const deps: ExecutorDeps = {
    adb: async (args) => {
      const [, , verb, cmd = ""] = args;
      if (verb === "install") {
        ran.push(`install ${args.at(-1)}`);
        return ok("Performing Streamed Install\nSuccess\n");
      }
      if (cmd === "getprop") {
        return ok(
          `[ro.product.model]: [${device.model}]\n[ro.build.version.sdk]: [33]\n[ro.build.version.release]: [13]\n[ro.serialno]: [THOR1]\n`,
        );
      }
      if (cmd === "pm list packages")
        return ok(device.packages.map((p) => `package:${p}`).join("\n"));
      if (cmd === "wm size") return ok("Physical size: 1080x1920");
      const get = cmd.match(/^settings get (\w+) (\S+)$/);
      if (get) return ok(device.settings[`${get[1]}/${get[2]}`] ?? "null");
      ran.push(cmd);
      return ok();
    },
    registry: () => [thor],
    resolveApk: async (pkg) => `https://example.test/${pkg}.apk`,
    download: async (_url, pkg) => `C:\\cache\\${pkg}.apk`,
    readReceipt: (id) => [...(receipts.get(id) ?? [])],
    writeReceipt: (id, entries) => receipts.set(id, entries),
    emit: (e) => events.push(e),
    ...over,
  };
  return { deps, ran, events, receipts };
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
});

describe("undoAndroid", () => {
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
