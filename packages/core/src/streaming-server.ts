import type { BootibleConfig } from "./bootible-config";

/**
 * Apollo is a fork of Sunshine and takes the same ports, so the two run one at a
 * time: Apollo's service will not start while Sunshine's runs (seen on a GitHub
 * Windows runner, `windows-real.yml` job `ally-setup`). Both installers set their
 * service to start with Windows, so after a restart either could win. When both
 * are picked, the person chooses which one starts with Windows and the other is
 * set to start by hand.
 */
export type StreamingServer = "sunshine" | "apollo";

const SERVICE: Record<StreamingServer, string> = {
  sunshine: "SunshineService",
  apollo: "ApolloService",
};
const NAME: Record<StreamingServer, string> = { sunshine: "Sunshine", apollo: "Apollo" };

export interface StreamingServers {
  /** Starts with Windows. */
  starts: { name: string; service: string };
  /** Installed, but starts only by hand. */
  byHand: { name: string; service: string };
}

/** Which server starts with Windows, when both Sunshine and Apollo are picked.
 *  Sunshine unless the person chose Apollo (settings.streaming_server). */
export function streamingServers(config: BootibleConfig): StreamingServers | null {
  const sunshine = !!config.modules?.includes("sunshine");
  const apps = (config.settings?.selected_apps as string[] | undefined) ?? [];
  const apollo = !!config.modules?.includes("apps") && apps.includes("apollo");
  if (!sunshine || !apollo) return null;
  const starts: StreamingServer =
    config.settings?.streaming_server === "apollo" ? "apollo" : "sunshine";
  const byHand: StreamingServer = starts === "apollo" ? "sunshine" : "apollo";
  return {
    starts: { name: NAME[starts], service: SERVICE[starts] },
    byHand: { name: NAME[byHand], service: SERVICE[byHand] },
  };
}

/** The device-script step that runs after the app installs: the server not
 *  chosen is stopped and set to start by hand, the chosen one starts with
 *  Windows and is started. Empty when the two are not both picked. */
export function generateStreamingServerChoice(config: BootibleConfig, logFn: string): string {
  const s = streamingServers(config);
  if (!s) return "";
  const { starts, byHand } = s;
  return `# ── ${starts.name} and ${byHand.name} take the same ports, so only ${starts.name} starts with Windows ──
try {
  if (Get-Service -Name '${byHand.service}' -ErrorAction SilentlyContinue) {
    Stop-Service -Name '${byHand.service}' -Force -ErrorAction SilentlyContinue
    Set-Service -Name '${byHand.service}' -StartupType Manual
    ${logFn} '${byHand.name} is installed but starts only when you start it: ${starts.name} starts with Windows'
  } else { ${logFn} "${byHand.name}'s service isn't installed yet, so it could not be set to start by hand" }
  if (Get-Service -Name '${starts.service}' -ErrorAction SilentlyContinue) {
    Set-Service -Name '${starts.service}' -StartupType Automatic
    Start-Service -Name '${starts.service}' -ErrorAction SilentlyContinue
  } else { ${logFn} "${starts.name}'s service isn't installed, so it can't start with Windows" }
} catch { ${logFn} "  couldn't choose which streaming server starts with Windows: $_" }`;
}
