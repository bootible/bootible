// QEMU backend: every case boots a throwaway qcow2 overlay of a baked image
// (test/matrix/bake/), so it starts from the same clean disk. The guest sits on
// the tap network test/matrix/qemu/net-up.sh makes, not QEMU's user network:
// the user network drops broadcasts, and the discovery case needs the guest's
// beacon to reach this host the way it reaches the app on a real LAN.
import { execFile } from "node:child_process";
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Backend, Machine } from "./backend.mts";
import type { Target } from "./config.mts";
import { runRemote, waitForSsh } from "./remote.mts";

const pexec = promisify(execFile);

/** A baked image the backend can boot, and the account the bake set up in it. */
export interface QemuVm {
  user: string;
  /** The bake's test password. The harness uses it to turn on passwordless
   *  sudo as the ti images have, because the provision script can't answer a
   *  sudo prompt over a non-interactive ssh. The one case that keeps the sudo
   *  question (deck:asks, in a terminal) answers with it. */
  password: string;
}

/** Baked images by target id in test/matrix/os-versions.yaml. */
export const QEMU_VMS: Record<string, QemuVm> = {
  // test/matrix/bake/steamos/setup.sh
  "steamos-stable": { user: "deck", password: "bootible-test" },
  // test/matrix/bake/bazzite/bake.sh
  "bazzite-deck": { user: "deck", password: "bootible-test" },
};

/** Must match test/matrix/qemu/net-up.sh. */
export const QEMU_NET = {
  tap: "bootible-tap0",
  hostIp: "10.77.0.1",
  guestIp: "10.77.0.10",
  prefix: 24,
  mac: "52:54:00:b0:07:10",
} as const;

const OVMF_PAIRS: [string, string][] = [
  ["/usr/share/OVMF/OVMF_CODE_4M.fd", "/usr/share/OVMF/OVMF_VARS_4M.fd"],
  ["/usr/share/OVMF/OVMF_CODE.fd", "/usr/share/OVMF/OVMF_VARS.fd"],
  ["/usr/share/edk2/x64/OVMF_CODE.4m.fd", "/usr/share/edk2/x64/OVMF_VARS.4m.fd"],
  ["/usr/share/edk2/ovmf/OVMF_CODE.fd", "/usr/share/edk2/ovmf/OVMF_VARS.fd"],
];

/** The first OVMF code/vars pair present on this host. */
export function findOvmf(exists: (p: string) => boolean = existsSync): { code: string; vars: string } | null {
  const pair = OVMF_PAIRS.find(([code, vars]) => exists(code) && exists(vars));
  return pair ? { code: pair[0], vars: pair[1] } : null;
}

export interface QemuRun {
  overlay: string;
  code: string;
  vars: string;
  serial: string;
  pidfile: string;
  cpus: number;
  mem: string;
}

/** The qemu-system-x86_64 argv for one case's VM. The NVMe serial matches the
 *  bake's, so the installed OS finds its disk where it was installed. */
export function qemuArgs(r: QemuRun): string[] {
  return [
    "-enable-kvm", "-machine", "q35", "-cpu", "host",
    "-smp", String(r.cpus), "-m", r.mem,
    "-drive", `if=pflash,format=raw,readonly=on,file=${r.code}`,
    "-drive", `if=pflash,format=raw,file=${r.vars}`,
    "-drive", `file=${r.overlay},if=none,id=nvme0,format=qcow2`,
    "-device", "nvme,drive=nvme0,serial=bootible0",
    "-netdev", `tap,id=n0,ifname=${QEMU_NET.tap},script=no,downscript=no`,
    "-device", `virtio-net-pci,netdev=n0,mac=${QEMU_NET.mac}`,
    "-display", "none",
    "-serial", `file:${r.serial}`,
    "-daemonize", "-pidfile", r.pidfile,
  ];
}

/** Remote command that gives `user` passwordless sudo. The password arrives on
 *  stdin, never on the command line. */
export function sudoersCommand(user: string): string {
  const file = "/etc/sudoers.d/zz-harness-nopasswd";
  return `sudo -S -p '' sh -c 'echo "${user} ALL=(ALL) NOPASSWD: ALL" > ${file} && chmod 0440 ${file}' && sudo -n true && echo __sudo_ok__`;
}

interface QemuEnv {
  images: string;
  key: string;
  work: string;
  cpus: number;
  mem: string;
}

/** Settings come from the environment, so CI needs no config file:
 *  BOOTIBLE_QEMU_IMAGES  folder holding `<target>.qcow2` (required)
 *  BOOTIBLE_QEMU_KEY     private key the bake authorised (required)
 *  BOOTIBLE_QEMU_WORK    where overlays go (default: a folder in tmp)
 *  BOOTIBLE_QEMU_CPUS / BOOTIBLE_QEMU_MEM  guest size (default 4 / 6G) */
export function qemuEnv(env: NodeJS.ProcessEnv = process.env): QemuEnv {
  const images = env.BOOTIBLE_QEMU_IMAGES;
  const key = env.BOOTIBLE_QEMU_KEY;
  if (!images) throw new Error("qemu backend: set BOOTIBLE_QEMU_IMAGES to the folder holding <target>.qcow2");
  if (!key) throw new Error("qemu backend: set BOOTIBLE_QEMU_KEY to the private key the bake authorised");
  return {
    images,
    key,
    work: env.BOOTIBLE_QEMU_WORK ?? join(tmpdir(), "bootible-qemu"),
    cpus: Number(env.BOOTIBLE_QEMU_CPUS ?? 4),
    mem: env.BOOTIBLE_QEMU_MEM ?? "6G",
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function publicKey(key: string): Promise<string> {
  if (existsSync(`${key}.pub`)) return readFileSync(`${key}.pub`, "utf8").trim();
  const { stdout } = await pexec("ssh-keygen", ["-y", "-f", key]);
  return stdout.trim();
}

export function qemuBackend(env: NodeJS.ProcessEnv = process.env): Backend {
  const cfg = qemuEnv(env);
  const pidfile = join(cfg.work, "qemu.pid");

  async function stop(): Promise<void> {
    if (!existsSync(pidfile)) return;
    const pid = Number(readFileSync(pidfile, "utf8").trim());
    rmSync(pidfile, { force: true });
    if (!pid || !alive(pid)) return;
    process.kill(pid, "SIGTERM");
    for (let i = 0; i < 50 && alive(pid); i++) await sleep(200);
    if (alive(pid)) process.kill(pid, "SIGKILL");
  }

  function preflight(vm: string): { image: string; ovmf: { code: string; vars: string } } {
    try {
      accessSync("/dev/kvm", constants.R_OK | constants.W_OK);
    } catch {
      throw new Error("qemu backend: /dev/kvm is missing or not writable on this host, so the VM can't run");
    }
    if (!existsSync(`/sys/class/net/${QEMU_NET.tap}`)) {
      throw new Error(`qemu backend: no ${QEMU_NET.tap} network; run test/matrix/qemu/net-up.sh first`);
    }
    const ovmf = findOvmf();
    if (!ovmf) throw new Error("qemu backend: no OVMF firmware found (install the ovmf package)");
    const image = join(cfg.images, `${vm}.qcow2`);
    if (!existsSync(image)) throw new Error(`qemu backend: no baked image at ${image}`);
    return { image, ovmf };
  }

  return {
    name: "qemu",
    osOf: (vm) => (QEMU_VMS[vm] ? "linux" : null),
    async pristine(vm, opts = {}): Promise<Machine> {
      const def = QEMU_VMS[vm];
      if (!def) throw new Error(`qemu backend: no baked image for ${vm} (known: ${Object.keys(QEMU_VMS).join(", ")})`);
      const { image, ovmf } = preflight(vm);
      await stop();
      mkdirSync(cfg.work, { recursive: true });
      const overlay = join(cfg.work, "overlay.qcow2");
      const vars = join(cfg.work, "vars.fd");
      const knownHosts = join(cfg.work, "known_hosts");
      for (const f of [overlay, vars, knownHosts]) rmSync(f, { force: true });
      await pexec("qemu-img", ["create", "-q", "-f", "qcow2", "-F", "qcow2", "-b", image, overlay]);
      copyFileSync(ovmf.vars, vars);
      await pexec("qemu-system-x86_64", qemuArgs({
        overlay,
        code: ovmf.code,
        vars,
        serial: join(cfg.work, "serial.log"),
        pidfile,
        cpus: cfg.cpus,
        mem: cfg.mem,
      }));

      const target: Target = {
        ip: QEMU_NET.guestIp,
        user: def.user,
        os: "linux",
        sshOpts: ["-o", `UserKnownHostsFile=${knownHosts}`],
      };
      await waitForSsh(target, cfg.key, 60, 5000);
      if (!opts.sudoAsks) {
        const sudo = await runRemote(target, sudoersCommand(def.user), `${def.password}\n`, cfg.key, 30_000);
        if (!sudo.out.includes("__sudo_ok__")) {
          throw new Error(`qemu backend: couldn't turn on passwordless sudo for ${def.user}: ${sudo.out.trim().slice(0, 200)}`);
        }
      }
      return {
        vm,
        target,
        key: cfg.key,
        pubkey: await publicKey(cfg.key),
        net: { ip: QEMU_NET.guestIp, prefix: QEMU_NET.prefix, gateway: QEMU_NET.hostIp, dns: QEMU_NET.hostIp },
        password: def.password,
      };
    },
    close: stop,
  };
}
