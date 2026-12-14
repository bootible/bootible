import type { Target } from "./config.mts";
import { loadConfig } from "./config.mts";
import { TI_PUBKEY } from "./generate.mts";
import { waitForSsh } from "./remote.mts";
import { pristine } from "./ti.mts";

/** A VM brought to its pristine state, and how to reach it. */
export interface Machine {
  /** Name the report shows, e.g. `bazzite` or `steamos-stable`. */
  vm: string;
  target: Target;
  /** Private key the harness signs in with. */
  key: string;
  /** Public half of `key`. Every Linux case authorises it, or bootible's
   *  authorized_keys rewrite locks the harness out (the withTiKey rule). */
  pubkey: string;
  /** The guest's network, for cases that pin a static address to the VM's own. */
  net: { ip: string; prefix: number; gateway: string; dns: string };
  /** The account's password, when the backend knows it (the QEMU bakes set one).
   *  A case that answers the sudo question needs it. */
  password?: string;
}

export interface PristineOptions {
  /** Leave sudo asking for the password, as on a real Deck. By default the
   *  backend makes sudo passwordless, because a script run over a plain ssh
   *  can't answer the question. The ti images are passwordless whatever this says. */
  sudoAsks?: boolean;
}

/** Where a VM case runs: Hyper-V through `ti`, or a QEMU overlay of a baked image. */
export interface Backend {
  name: "ti" | "qemu";
  /** The OS a VM name stands for, or null when this backend has no such VM. */
  osOf(vm: string): "linux" | "windows" | null;
  /** Bring `vm` to a clean state and wait until it answers SSH. */
  pristine(vm: string, opts?: PristineOptions): Promise<Machine>;
  /** Stop whatever the backend started. */
  close(): Promise<void>;
}

/** What run.mts hands each case. */
export interface RunContext {
  backend: Backend;
  /** The VM to run on. Linux cases run on any Linux VM the backend has. */
  vm: string;
}

/** Throw a clear error when a VM case runs without a backend (unit tests call
 *  only the pure cases). */
export function needContext(ctx: RunContext | undefined, id: string): RunContext {
  if (!ctx?.backend) throw new Error(`${id} needs a VM backend; run it through test/e2e/run.mts`);
  return ctx;
}

/** The ti golden images on Gavin's Hyper-V host. */
export function tiBackend(): Backend {
  const cfg = loadConfig();
  return {
    name: "ti",
    osOf: (vm) => cfg.targets[vm]?.os ?? null,
    async pristine(vm) {
      const target = cfg.targets[vm];
      if (!target) throw new Error(`ti has no VM named ${vm} in e2e.config.json`);
      await pristine(cfg.tiModule, vm);
      await waitForSsh(target, cfg.keyPath);
      return {
        vm,
        target,
        key: cfg.keyPath,
        pubkey: TI_PUBKEY,
        // ti-net: every guest sits on 172.30.90.0/24 behind the host at .1.
        net: { ip: target.ip, prefix: 24, gateway: "172.30.90.1", dns: "1.1.1.1" },
      };
    },
    async close() {},
  };
}
