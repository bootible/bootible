import { describe, expect, it } from "vitest";
import { allyExecutor } from "./ally-executor";
import { generateBootstrapScript } from "./bootstrap";
import type { WindowsBuildManifest } from "./build-manifest";
import { buildConfig } from "./config";
import { describeWindowsPlan } from "./plan-description";
import { type BuildChoice, buildSettings, resolveModules } from "./provisioning-plan";
import type { DeviceEntry } from "./registry";
import { generateStreamingServerChoice, streamingServers } from "./streaming-server";
import { generateStripScript } from "./strip";
import { windowsVerifyChecks } from "./windows-verify";

// Apollo and Sunshine take the same ports: Apollo's service won't start while
// Sunshine's runs (windows-real.yml, job ally-setup). With both picked, the one
// chosen starts with Windows and the other is set to start by hand.

const both: BuildChoice = {
  modules: [],
  remoteAccess: { sunshine: true },
  sunshineUser: "deck",
  sunshinePass: "a-test-password",
  selectedApps: ["apollo"],
};

const configFor = (req: BuildChoice) =>
  buildConfig({ device: "rog-ally", modules: resolveModules(req), settings: buildSettings(req) });

const manifestFor = (req: BuildChoice): WindowsBuildManifest => ({
  schema: 1,
  os: "windows",
  path: "usb",
  config: configFor(req),
});

const device: DeviceEntry = {
  id: "rog-ally",
  name: "ROG Ally",
  provisioning_models: ["on-device"],
};

describe("which streaming server starts with Windows", () => {
  it("is only asked when both Sunshine and Apollo are picked", () => {
    expect(streamingServers(configFor({ ...both, selectedApps: ["vlc"] }))).toBeNull();
    expect(streamingServers(configFor({ ...both, remoteAccess: {} }))).toBeNull();
    expect(buildSettings({ ...both, remoteAccess: {} }).streaming_server).toBeUndefined();
  });

  it("is Sunshine unless Apollo is chosen", () => {
    expect(buildSettings(both).streaming_server).toBe("sunshine");
    expect(streamingServers(configFor(both))).toEqual({
      starts: { name: "Sunshine", service: "SunshineService" },
      byHand: { name: "Apollo", service: "ApolloService" },
    });
    const apollo = { ...both, streamingServer: "apollo" as const };
    expect(buildSettings(apollo).streaming_server).toBe("apollo");
    expect(streamingServers(configFor(apollo))).toEqual({
      starts: { name: "Apollo", service: "ApolloService" },
      byHand: { name: "Sunshine", service: "SunshineService" },
    });
  });

  it("stops the other server and sets it to start by hand", () => {
    const ps = generateStreamingServerChoice(
      configFor({ ...both, streamingServer: "apollo" }),
      "Write-Strip",
    );
    expect(ps).toContain("Stop-Service -Name 'SunshineService' -Force");
    expect(ps).toContain("Set-Service -Name 'SunshineService' -StartupType Manual");
    expect(ps).toContain("Set-Service -Name 'ApolloService' -StartupType Automatic");
    expect(ps).toContain("Start-Service -Name 'ApolloService'");
    expect(generateStreamingServerChoice(configFor({ ...both, selectedApps: [] }), "x")).toBe("");
  });

  it("runs after Apollo installs, in the strip script and the first-logon script", () => {
    const strip = generateStripScript(configFor(both));
    const step = strip.indexOf("Set-Service -Name 'ApolloService' -StartupType Manual");
    expect(step).toBeGreaterThan(strip.indexOf("ClassicOldSong/Apollo"));
    const boot = generateBootstrapScript({
      device,
      config: configFor(both),
      executorFactory: allyExecutor,
    });
    const bootStep = boot.indexOf("Set-Service -Name 'ApolloService' -StartupType Manual");
    expect(bootStep).toBeGreaterThan(boot.indexOf("ClassicOldSong/Apollo"));
  });

  it("is in the plan the person reads", () => {
    const lines = describeWindowsPlan(configFor({ ...both, streamingServer: "apollo" })).flatMap(
      (s) => s.items,
    );
    expect(lines).toContain("Only Apollo starts with Windows");
  });

  it("is checked by Verify, and Sunshine being off is not a failure when Apollo was chosen", () => {
    const sunshineChecks = windowsVerifyChecks(manifestFor(both));
    const one = sunshineChecks.find((c) => c.id === "streaming:starts-with-windows");
    expect(one?.label).toBe("Only Sunshine starts with Windows");
    expect(one?.body).toContain("ApolloService starts $($off.StartType)");
    const running = sunshineChecks.find((c) => c.id === "sunshine-creds:service");
    expect(running?.body).toContain("Get-Service SunshineService");

    const apolloChecks = windowsVerifyChecks(manifestFor({ ...both, streamingServer: "apollo" }));
    expect(apolloChecks.find((c) => c.id === "sunshine-creds:service")?.body).toContain(
      "SKIP: Apollo starts with Windows instead",
    );
    expect(
      windowsVerifyChecks(manifestFor({ ...both, selectedApps: ["vlc"] })).some(
        (c) => c.id === "streaming:starts-with-windows",
      ),
    ).toBe(false);
  });
});
