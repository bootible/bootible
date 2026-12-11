import type { Case } from "./payload.mts";
import type { CaseResult } from "../lib/report.mts";
import { type Machine, needContext } from "../lib/backend.mts";
import { withTiKey, genDeckProvision } from "../lib/generate.mts";
import { RUN_PROVISION, linkLost, push, runBash } from "../lib/remote.mts";
import { receiptHasOk } from "../lib/assert.mts";
import { deepVerify } from "../lib/deepverify.mts";
import { outputTail } from "../lib/vmcase.mts";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function deckCase(
  id: string,
  config: any,
  expectOk: string[],
  timeoutMs = 240_000,
  /** Fit the config to the VM it runs on (e.g. its own network). */
  adapt: (config: any, m: Machine) => any = (c) => c,
): Case & { config: any } {
  return {
    id,
    vm: "bazzite",
    os: "linux",
    kind: "deck-provision",
    tier: "auto",
    timeoutMs,
    config: withTiKey(config),
    async run(ctx): Promise<CaseResult> {
      const { backend, vm } = needContext(ctx, id);
      // A dropped SSH link says nothing about the provisioner, so the case
      // runs again on a fresh VM; twice is a skip, never a failure.
      let lost = "";
      for (let attempt = 1; attempt <= 2; attempt++) {
        const m = await backend.pristine(vm);
        const t = m.target;
        const sh = genDeckProvision(adapt(config, m), [m.pubkey]);
        const tmp = join(tmpdir(), `${id.replace(/[:]/g, "_")}.sh`);
        writeFileSync(tmp, sh);
        await push(t, tmp, "~/provision.sh", m.key);
        const r = await runBash(t, RUN_PROVISION, m.key, timeoutMs);
        if (linkLost(r)) {
          lost = outputTail(r.out);
          console.log(`  ${id}: lost the SSH link to the VM (attempt ${attempt})${lost}`);
          continue;
        }
        const receipt = (await runBash(t, "cat ~/.bootible/receipt", m.key)).out;
        const failures = [
          r.out.includes("EXIT=0") ? null : `provision exited non-zero${outputTail(r.out)}`,
          ...expectOk.map((step) => receiptHasOk(receipt, step)),
          ...(await deepVerify(t, m.key, "linux")),
        ].filter((f): f is string => !!f);
        return { id, vm, tier: "auto", pass: failures.length === 0, failures };
      }
      return {
        id,
        vm,
        tier: "auto",
        pass: false,
        failures: [],
        skipped: `lost the SSH link to the VM on both attempts, so the result is unknown${lost}`,
      };
    },
  };
}

const base = {
  ssh: { enabled: true, port: 22, authorizedKeys: [] },
  createSnapshot: false,
  decky: { enabled: false, plugins: [] },
  proton: { ge: false, protonUpQt: false, protontricks: false },
};
export const deckCases: (Case & { config: any })[] = [
  deckCase(
    "deck:minimal",
    { ...base, createSnapshot: false, flatpakApps: ["flatseal"] },
    ["flathub ready", "flatpak apps done", "ssh ready"],
  ),
  deckCase(
    "deck:flatpak-apps",
    { ...base, flatpakApps: ["flatseal", "vlc", "discord"] },
    ["flatpak apps done"],
  ),
  deckCase(
    "deck:default-browser",
    { ...base, flatpakApps: ["chrome"], defaultBrowser: "chrome" },
    ["default browser: Chrome"],
  ),
  deckCase("deck:tailscale", { ...base, tailscale: true }, ["Trayscale installed"]),
  deckCase(
    "deck:sunshine",
    { ...base, sunshine: { enabled: true, user: "nerdz", pass: "x" } },
    ["Sunshine credentials set"],
  ),
  deckCase("deck:vnc", { ...base, vnc: true }, ["flatpak apps done"]),
  deckCase(
    "deck:static-ip",
    // The VM has only one wired NIC (no Wi-Fi), and the provisioner skips an
    // iface it can't find — so pin Ethernet to the VM's own address (the ti
    // values below; adapt swaps in the backend's). These are the values the VM
    // already has, so applying them never drops the ssh link.
    {
      ...base,
      staticIp: { iface: "ethernet", ip: "172.30.90.13", prefix: 24, gateway: "172.30.90.1", dns: "1.1.1.1" },
    },
    ["static IP"],
    240_000,
    (c, m) => ({ ...c, staticIp: { iface: "ethernet", ...m.net } }),
  ),
  deckCase("deck:stickdeck", { ...base, stickdeck: true }, ["StickDeck installed"]),
  deckCase(
    "deck:pw-flatpak",
    { ...base, passwordManagers: { managers: ["bitwarden"], method: "flatpak" } },
    ["flatpak apps done"],
  ),
  deckCase(
    "deck:pw-distrobox",
    { ...base, passwordManagers: { managers: ["bitwarden"], method: "distrobox" } },
    ["ssh ready"],
    900_000,
  ),
  deckCase(
    "deck:everything-on",
    {
      ...base,
      hostname: "ti-bazzite",
      flatpakApps: ["flatseal", "vlc"],
      tailscale: true,
      sunshine: { enabled: true, user: "nerdz", pass: "x" },
      vnc: true,
      stickdeck: true,
      waydroid: true,
      passwordManagers: { managers: ["bitwarden"], method: "distrobox" },
    },
    ["flatpak apps done", "ssh ready", "Trayscale installed"],
    900_000,
  ),
];
